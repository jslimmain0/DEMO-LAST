package com.flowlink.mcp

import com.fasterxml.jackson.databind.JsonNode

/** MCP에는 저장 모델을 복제하지 않는다. 호스트가 실제 그래프에서 실행 순서와 화면을 만든다. */
internal object McpPages {
    const val HINT = "기존 흐름을 페이지로 만들 때 flow_get(view=page)로 입력 단계를 확인하고 flow_update(id,page)로 필요한 항목만 수정하세요. 예시는 flowlink_guide(topic=page)에 있습니다."
    val GUIDE = """
        결제 워크플로를 페이지로 만들기
        1. flow_get {"id":"워크플로 ID","view":"page"} → currentVersion, inputs, resultSources, appSchemes, results 확인. 입력은 연결 순서이며 분기에 따라 일부만 표시됩니다.
        2. flow_update {"id":"워크플로 ID","expectedVersion":3,"dryRun":true,"page":{"title":"결제 승인","submit":"승인 요청","inputs":[{"nodeId":"order","fields":[{"key":"amount","type":"number","label":"결제 금액","min":1,"integer":true,"required":true},{"key":"method","type":"radio","label":"결제 수단","options":[{"label":"카드","value":"01"},{"label":"계좌","value":"02"}]},{"key":"benefits","type":"multiselect","label":"혜택","required":false,"options":[{"label":"쿠폰","value":"C"},{"label":"포인트","value":"P"}]}]}],"appSchemes":[{"nodeId":"pay","responseKey":"data.appUrl"}],"results":[{"node":"pay","key":"approvalNo","label":"승인 번호"}]}}
        3. 실제 노드 ID와 조회한 버전을 사용하세요. 검토 후 dryRun을 빼면 한 번에 저장됩니다. 새 흐름은 flow_upsert에 graph와 page를 함께 전달합니다. page={}는 기존 입력 노드를 그대로 사용하며 page={"remove":true}는 페이지 설정만 해제합니다.
        4. flow_run(view=page)으로 시작하고 pendingInput이 있을 때만 사용자에게 묻습니다. execution_resume {"id":"실행 ID","view":"page","nodeId":"order","values":{"amount":12000,"method":"01","benefits":["C","P"]}}. 선택은 문자열 코드, 복수 선택은 코드 배열입니다. 예시 값을 대신 제출하지 마세요. 실행 버전에 지정한 결과는 execution_get(view=page)에서 확인하세요.
        앱 스킴은 HTTP 실행기 요청에만 적용합니다. 최초 기본값은 Android이며 userAgent로 직접 지정하거나 null로 초기화합니다. enabled=false로 해당 요청의 설정만 해제합니다. 앱 주소 QR은 실행 화면에서 확인합니다. 앱 승인이나 폼 제출을 대신 완료 처리하지 마세요.
        입력은 nodeId와 key로 수정하며 나머지는 보존합니다. options와 results는 지정하면 목록 전체를 교체합니다. 이전 응답은 해당 노드 출력으로 연결하고 새 @input 키는 만들지 마세요.
    """.trimIndent()

    fun needsAuthoring(graph: JsonNode): Boolean = graph.path("nodes").any {
        it.hasNonNull("workScreen") || it.hasNonNull("appScheme") || usesEnhancedInputs(it)
    }

    private fun usesEnhancedInputs(node: JsonNode): Boolean = node.path("waitFields").any { field ->
        field.path("type").asText() in setOf("select", "radio", "multiselect", "date", "textarea") ||
            listOf("required", "min", "max", "integer").any(field::hasNonNull)
    }

    /** 단일 노드 실행은 그 노드만, 전체 실행은 시작점에 연결된 경로만 확인한다. */
    fun runNodes(graph: JsonNode, onlyNodeId: String?): List<JsonNode> {
        val nodes = graph.path("nodes").toList()
        if (onlyNodeId != null) {
            val selected = nodes.singleOrNull { it.path("id").asText() == onlyNodeId }
            require(onlyNodeId.isNotBlank() && selected != null) { "실행할 노드를 찾지 못했습니다. flow_get으로 nodeId를 확인하세요." }
            return listOf(selected)
        }
        val start = nodes.singleOrNull { it.path("type").asText() == "start" } ?: return nodes
        val outgoing = graph.path("edges").groupBy { it.path("from").asText() }
        val active = mutableSetOf<String>()
        val pending = ArrayDeque<String>().apply { add(start.path("id").asText()) }
        while (pending.isNotEmpty()) {
            val id = pending.removeFirst()
            if (active.add(id)) outgoing[id].orEmpty().forEach { pending.add(it.path("to").asText()) }
        }
        return nodes.filter { it.path("id").asText() in active }
    }

    /** 실행기가 새 설정을 알지 못하면 같은 표시 버전이라도 해당 요청을 보내지 않는다. */
    fun requiredForRun(nodes: List<JsonNode>, owner: String): Map<String, Set<String>> {
        val required = mutableMapOf<String, MutableSet<String>>()
        fun add(host: String, feature: String) { required.getOrPut(host) { mutableSetOf() }.add(feature) }
        for (node in nodes) {
            if (usesEnhancedInputs(node)) add(owner, "inputChoices")
            if (node.hasNonNull("appScheme")) {
                add(owner, "appScheme")
                val agent = node.path("executionAgent").asText(owner)
                require(agent in setOf("local", "server")) { "앱 스킴 요청의 실행 위치를 확인하세요." }
                add(agent, "appScheme")
            }
        }
        return required
    }
}

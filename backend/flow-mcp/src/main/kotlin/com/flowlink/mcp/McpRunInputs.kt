package com.flowlink.mcp

import com.fasterxml.jackson.databind.JsonNode

/** MCP 저장 시 새 실행 전 입력을 막는다. 기존 흐름의 조회·실행에는 적용하지 않는다. */
internal object McpRunInputs {
    const val GUIDE = "flow_upsert는 실행 전에 묻는 @input 키를 새로 추가할 수 없습니다. 기존 키는 보존하세요. 결제 승인번호처럼 앞 단계에서 받은 값은 해당 노드의 출력에 연결하세요. 환경 설정은 @env, 비밀은 @secret을 사용하고, 출처가 불분명하면 확인하세요. 임의의 입력 창·사용자 입력 노드·빈 값·테스트 값으로 대체하지 마세요."

    // flow-mcp는 실행기와 독립적인 REST 어댑터다. {{ key@input }}과 구형 구조화 바인딩을 함께 처리한다.
    private val token = Regex("""\{\{\s*([\w.\[\]가-힣-]+)\s*@input\s*}}""")
    private val annotations = setOf("start", "end", "note", "group")
    private val displayFields = setOf("name", "noteText", "outputs", "workScreen", "waitFields", "switchPorts")

    fun pageKeys(page: JsonNode): Set<String> = page.path("inputs").flatMap { step ->
        token.findAll(step.path("message").asText("")).map { it.groupValues[1] }
    }.toSet()

    private fun screenKeys(graph: JsonNode) = graph.path("nodes")
        .filter { it.path("type").asText() == "start" }
        .flatMap { it.path("workScreen").path("fields") }
        .mapNotNull { it.path("key").textValue()?.trim() }.toSet()

    fun checkPageFields(graph: JsonNode, previous: JsonNode?) {
        val added = screenKeys(graph) - (previous?.let(::screenKeys) ?: emptySet())
        checkSave(added, previous)
    }

    fun keys(graph: JsonNode): Set<String> {
        val keys = linkedSetOf<String>()
        fun read(value: JsonNode) {
            when {
                value.isTextual -> token.findAll(value.textValue()).forEach { keys.add(it.groupValues[1]) }
                value.isObject -> {
                    if (value.path("sourceId").asText() == "input" && value.path("scope").asText() != "req")
                        value.path("key").textValue()?.trim()?.takeIf { it.isNotEmpty() }?.let(keys::add)
                    value.elements().forEachRemaining(::read)
                }
                value.isArray -> value.forEach(::read)
            }
        }
        for (node in graph.path("nodes")) {
            if (node.path("type").asText() in annotations) continue
            node.fields().forEachRemaining { (key, value) -> if (key !in displayFields) read(value) }
        }
        return keys
    }

    fun checkSave(incoming: Set<String>, previous: JsonNode?) {
        if (incoming.isEmpty()) return
        val added = incoming - (previous?.let(::keys) ?: emptySet())
        require(added.isEmpty()) {
            "새 실행 입력을 확인하세요 (${added.take(5).joinToString { it.take(80) }}). $GUIDE"
        }
    }
}

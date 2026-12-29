package com.flowlink.definition

import com.fasterxml.jackson.databind.JsonNode

internal data class FlowRoute(val requestAgents: List<String>, val inputStepCount: Int, val hasTask: Boolean)

/** 목록에 경로별 설정만 요약한다. 분기는 모두 포함하고, 초안과 주석은 경로에서 뺀다.
 * 그래프를 이미 읽은 시점에 한 번만 계산하며 노드의 주소, 입력값, 환경값은 반환하지 않는다. */
internal fun flowRoute(graph: JsonNode, localRuntime: Boolean): FlowRoute {
    val nodes = graph.path("nodes")
        .filter { it.path("type").asText() != "note" && it.path("type").asText() != "group" && it.path("id").isTextual }
        .associateBy { it.path("id").asText() }
    val outgoing = graph.path("edges").groupBy({ it.path("from").asText() }, { it.path("to").asText() })
    val pending = ArrayDeque(nodes.keys.filter { nodes[it]?.path("type")?.asText() == "start" })
    val reached = mutableSetOf<String>()
    val agents = mutableSetOf<String>()
    var inputs = 0
    var hasTask = false
    while (pending.isNotEmpty()) {
        val id = pending.removeFirst()
        if (!reached.add(id)) continue
        val node = nodes[id] ?: continue
        val type = node.path("type").asText()
        if (type != "start" && type != "end" && type.isNotBlank()) hasTask = true
        when (type) {
            "http", "tcp" -> {
                val agent = node.path("executionAgent").asText("")
                agents += when {
                    type == "http" && node.path("reqMode").asText() == "client" -> "browser"
                    agent == "local" || agent == "server" -> agent
                    localRuntime -> "local"
                    else -> "server"
                }
            }
            "input" -> inputs++
            // GraphNode.effectiveType의 이전 입력 형식. 실제 콜백 및 폼 대기는 제외한다.
            "wait" -> if (node.path("formAction").asText("").isBlank() &&
                !node.hasNonNull("waitTimeoutSec") && !node.hasNonNull("callbackRespType") &&
                !node.hasNonNull("callbackRespBody") && node.path("waitFields").size() > 0) inputs++
        }
        outgoing[id]?.let { pending.addAll(it) }
    }
    return FlowRoute(listOf("local", "server", "browser").filter { it in agents }, inputs, hasTask)
}

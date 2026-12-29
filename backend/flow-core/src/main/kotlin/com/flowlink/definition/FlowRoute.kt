package com.flowlink.definition

import com.fasterxml.jackson.databind.JsonNode
import com.flowlink.definition.dto.InputStepRange

internal data class FlowRoute(
    val requestAgents: List<String>, val inputStepCount: Int, val hasTask: Boolean,
    val inputStepRange: InputStepRange? = null
)

/** 목록에 경로별 설정만 요약한다. 분기는 모두 포함하고, 초안과 주석은 경로에서 뺀다.
 * 그래프를 이미 읽은 시점에 한 번만 계산하며 노드의 주소, 입력값, 환경값은 반환하지 않는다. */
internal fun flowRoute(graph: JsonNode, localRuntime: Boolean, onReachable: (JsonNode) -> Unit = {}): FlowRoute {
    val nodes = graph.path("nodes")
        .filter { it.path("type").asText() != "note" && it.path("type").asText() != "group" && it.path("id").isTextual }
        .associateBy { it.path("id").asText() }
    val outgoing = graph.path("edges").groupBy { it.path("from").asText() }
    val starts = nodes.keys.filter { nodes[it]?.path("type")?.asText() == "start" }
    val pending = ArrayDeque(starts)
    val reached = mutableSetOf<String>()
    val agents = mutableSetOf<String>()
    val inputs = mutableSetOf<String>()
    var hasTask = false
    while (pending.isNotEmpty()) {
        val id = pending.removeFirst()
        if (!reached.add(id)) continue
        val node = nodes[id] ?: continue
        onReachable(node)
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
            "input" -> inputs.add(id)
            // GraphNode.effectiveType의 이전 입력 형식. 실제 콜백 및 폼 대기는 제외한다.
            "wait" -> if (node.path("formAction").asText("").isBlank() &&
                !node.hasNonNull("waitTimeoutSec") && !node.hasNonNull("callbackRespType") &&
                !node.hasNonNull("callbackRespBody") && node.path("waitFields").size() > 0) inputs.add(id)
        }
        outgoing[id]?.forEach { pending.addLast(it.path("to").asText()) }
    }
    val range = if (starts.size == 1 && inputs.isNotEmpty()) inputRange(starts.single(), nodes, outgoing, inputs) else null
    return FlowRoute(listOf("local", "server", "browser").filter { it in agents }, inputs.size, hasTask, range)
}

/**
 * 분기 양쪽을 합산하면 인증이 필요 없는 결제도 인증 단계까지 표시된다.
 * 끝에서부터 경로별 최솟값과 최댓값을 계산한다. 합류한 경로는 한 번만 방문한다.
 * 병렬 실행, 순환, 손상된 연결은 임의의 횟수를 보여 주지 않는다.
 */
private fun inputRange(start: String, nodes: Map<String, JsonNode>, outgoing: Map<String, List<JsonNode>>,
                       inputs: Set<String>): InputStepRange? {
    val remaining = ArrayDeque<String>().apply { add(start) }
    val targets = mutableMapOf<String, List<String?>>()
    val resolved = mutableMapOf<String, InputStepRange>()
    val complete = InputStepRange(0, 0)
    while (remaining.isNotEmpty()) {
        val id = remaining.last()
        val next = targets[id]
        if (next == null) {
            val node = nodes[id] ?: return null
            val edges = outgoing[id].orEmpty()
            val routes = when (node.path("type").asText()) {
                "if" -> {
                    val ports = listOf("true", "false")
                    if (edges.any { it.path("fromPort").asText() !in ports }) return null
                    ports
                }
                "switch" -> listOf(node.path("switchActive").asText("").ifBlank { "1" })
                else -> listOf(null)
            }
            targets[id] = routes.map { port ->
                val matching = edges.filter { port == null || it.path("fromPort").asText() == port }
                    .map { it.path("to").asText() }.distinct()
                if (matching.size > 1) return null
                matching.singleOrNull()
            }
            continue
        }
        val child = next.firstOrNull { it != null && it !in resolved }
        if (child != null) {
            if (child in targets) return null
            remaining.addLast(child)
            continue
        }
        val count = if (id in inputs) 1 else 0
        val bounds = next.map { resolved[it] ?: complete }
        resolved[id] = InputStepRange(count + bounds.minOf { it.min }, count + bounds.maxOf { it.max })
        remaining.removeLast()
    }
    return resolved[start]
}

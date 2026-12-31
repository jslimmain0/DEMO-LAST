package com.flowlink.execution

import com.flowlink.common.json.JsonService
import com.flowlink.core.domain.ExecutionStatus
import com.flowlink.core.domain.FlowVersion
import com.flowlink.core.domain.NodeExecutionStatus
import com.flowlink.core.graph.NodeType
import com.flowlink.definition.PageOutputs
import com.flowlink.execution.dto.ExecutionDetail

/** 실행한 버전이 공개한 결과만 반환한다. 요청 전문, 원본 응답, 에이전트 작업 패킷은 포함하지 않는다. */
internal fun executionPage(detail: ExecutionDetail, version: FlowVersion, json: JsonService): Map<String, Any?> {
    val raw = json.readTree(version.graphJson)
    val nodes = json.parseGraph(version.graphJson).nodesOrEmpty().associateBy { it.id }
    val start = raw.path("nodes").firstOrNull { it.path("type").asText() == "start" }
    val screen = start?.get("workScreen")?.takeIf { it.isObject }
    val completed = detail.nodes.associateBy { it.nodeId }
    val results = if (detail.status != ExecutionStatus.SUCCEEDED) emptyList()
    else screen?.path("results")?.toList().orEmpty().mapNotNull { result ->
        val id = result.path("node").asText()
        val node = nodes[id] ?: return@mapNotNull null
        val key = result.path("key").asText()
        if (!PageOutputs.allowed(node, key)) return@mapNotNull null
        val output = completed[id]?.takeIf { it.ok }?.output
        val value = PageOutputs.value(output, key)
        mapOf("node" to id, "key" to key, "label" to result.path("label").asText(key), "value" to value)
    }
    val handoffs = nodes.values.filter { node ->
        node.effectiveType() == NodeType.HTTP && node.appScheme != null && completed[node.id]?.ok == true
    }.map { it.id }
    val action = when {
        detail.pendingAgent?.status == "UNKNOWN" -> "UNKNOWN"
        detail.pendingInput != null -> "INPUT"
        detail.pendingForm != null -> "FORM"
        detail.pendingClient != null -> "CLIENT"
        detail.pendingWait != null -> "WAIT"
        detail.pendingAgent != null -> "AGENT"
        else -> null
    }
    return mapOf(
        "id" to detail.id, "flowId" to detail.flowId, "flowVersionId" to detail.flowVersionId,
        "versionNo" to version.versionNo, "title" to (screen?.path("title")?.asText(version.name) ?: version.name),
        "configured" to (screen != null), "status" to detail.status, "waitingFor" to action,
        "pendingInput" to detail.pendingInput, "waitDeadline" to detail.waitDeadline,
        "appSchemeNodes" to handoffs, "results" to results,
        "failedNodes" to detail.nodes.filter { it.status == NodeExecutionStatus.FAILED }.map { it.nodeId }
    )
}

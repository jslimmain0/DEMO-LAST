package com.flowlink.agent

import com.fasterxml.jackson.annotation.JsonInclude
import com.fasterxml.jackson.annotation.JsonIgnore
import com.flowlink.core.graph.GraphNode
import com.flowlink.execution.engine.NodeResult
import java.util.UUID

data class CentralResourceIdentity(val serverUrl: String, val login: String? = null)

data class AgentRunOptions(
    val executionId: UUID, val deviceId: String, val ownerAgent: String,
    val username: String, val workspaceId: String?, val envName: String?,
    val serverUrl: String? = null, val login: String? = null,
    val dependencyHashes: Map<String, Map<String, String>> = emptyMap(),
    val agentEnvironments: Map<String, String> = emptyMap(),
    @get:JsonInclude(JsonInclude.Include.NON_NULL) val resourceWorkspaceId: String? = null,
    @get:JsonInclude(JsonInclude.Include.NON_NULL) val envSource: String? = null,
)

/** 바인딩에 필요한 값만 전달한다. 환경과 시크릿은 목적지에서 해석한다. */
data class AgentNodeRequest(
    val taskId: UUID, val executionId: UUID, val node: GraphNode,
    val values: Map<String, Any?> = emptyMap(), val seeds: Map<String, Any?> = emptyMap(),
    val workspaceId: String? = null, val envName: String? = null,
    val crossBoundary: Boolean = true,
    val allowedOutputs: List<String> = emptyList(), val allowedRequestKeys: List<String> = emptyList(),
    val dependencyHashes: Map<String, String> = emptyMap(),
    @get:JsonInclude(JsonInclude.Include.NON_NULL) val resourceWorkspaceId: String? = null,
    @get:JsonInclude(JsonInclude.Include.NON_NULL) val resourceIdentity: CentralResourceIdentity? = null,
    @get:JsonInclude(JsonInclude.Include.NON_NULL) val envSource: String? = null,
)

data class AgentNodeResult(
    val result: NodeResult, val durationMs: Long,
    // 실행기 내부에서만 사용한다. 위임·원격 결과와 함께 직렬화하지 않는다.
    @get:JsonIgnore val responseHints: ResponseHints? = null,
)
data class PendingAgent(
    val taskId: UUID, val nodeId: String, val nodeName: String?, val agent: String,
    val status: String = "PENDING", val error: String? = null, val deviceId: String? = null,
    val diagnostics: Map<String, Any?>? = null,
)
data class AgentTaskView(
    val taskId: UUID, val executionId: UUID, val nodeId: String, val agent: String,
    val status: String, val deviceId: String, val error: String? = null,
    val request: AgentNodeRequest? = null, val claimToken: String? = null,
    val result: NodeResult? = null, val durationMs: Long = 0,
)
data class AgentRuntimeCapabilities(val schemaVersions: List<Int> = emptyList(), val features: Map<String, String> = emptyMap()) {
    companion object {
        // 누락된 구형 claim의 기본값은 계속 미확인이다. 현재 실행기가 보낼 때만 명시한다.
        fun current() = AgentRuntimeCapabilities(
            com.flowlink.protocol.ProtocolCapabilities.schemaVersions,
            com.flowlink.protocol.ProtocolCapabilities.features + ("appScheme" to "supported")
        )
    }
}
data class AgentClaim(val deviceId: String, val runtimeCapabilities: AgentRuntimeCapabilities? = null)
data class AgentLease(val deviceId: String, val claimToken: String)
data class AgentCompletion(val deviceId: String, val claimToken: String, val result: NodeResult, val durationMs: Long = 0)
data class AgentUnknown(val deviceId: String, val claimToken: String, val error: String)
data class AgentDelegation(val deviceId: String, val request: AgentNodeRequest)
data class AgentRunStarted(val executionId: UUID, val tenant: String, val serverUrl: String? = null, val login: String? = null)
data class AgentTaskCompleted(val taskId: UUID, val executionId: UUID, val tenant: String)

package com.flowlink.agent

import com.flowlink.common.error.BadRequestException
import com.flowlink.environment.EnvironmentService
import com.flowlink.mock.MockServerService
import com.flowlink.protocol.ProtocolService
import com.flowlink.secret.SecretService
import com.flowlink.workspace.WorkspaceService
import org.springframework.stereotype.Component
import java.util.UUID

/** 개인 호스트는 H2, 공용 호스트는 서버 저장소의 자원만 공급한다. */
@Component
class ManagedAgentResources(
    private val workspace: WorkspaceService,
    private val environments: EnvironmentService,
    private val secretService: SecretService,
    private val mocks: MockServerService,
    private val protocols: ProtocolService,
    private val central: org.springframework.beans.factory.ObjectProvider<com.flowlink.common.host.LocalServerResources>,
    private val json: com.flowlink.common.json.JsonService,
) : AgentResources {
    override val localRuntime: Boolean get() = workspace.localRuntime
    override fun workspaceScope(reference: String?): UUID? {
        val scope = workspace.resolveId(if (localRuntime) null else reference ?: "public")
        if (!workspace.supportsWorkspace(scope)) throw BadRequestException("목적지 워크스페이스가 실행 에이전트와 다릅니다.")
        return scope
    }
    override fun environmentExists(name: String?, scope: UUID?) = environments.exists(name, scope)
    override fun environment(name: String?, scope: UUID?) = environments.requireVars(name, scope)
    override fun secrets(name: String?, scope: UUID?) = secretService.activeSecrets(name, scope)
    override fun mockTarget(reference: String, scope: UUID?) = mocks.resolveAgentTarget(reference, scope).let {
        AgentMockTarget(it.baseUrl, it.tcpHost, it.tcpPort)
    }
    override fun protocolFingerprint(reference: String, scope: UUID?) = protocols.fingerprint(reference, scope)
    override fun centralEnvironment(name: String?, identity: CentralResourceIdentity) = central.getObject().environment(name, identity)
    override fun centralSecrets(name: String?, keys: Set<String>, identity: CentralResourceIdentity) = central.getObject().secrets(name, keys, identity)
    override fun centralProtocolFingerprint(reference: String, identity: CentralResourceIdentity) = central.getObject().protocolFingerprint(reference, identity)
    override fun centralProtocolSecretKeys(reference: String, identity: CentralResourceIdentity): Set<String> {
        val keys = linkedSetOf<String>()
        fun visit(value: com.fasterxml.jackson.databind.JsonNode) {
            if (value.isTextual) {
                val matcher = com.flowlink.execution.engine.TokenResolver.tokenPattern().matcher(value.asText())
                while (matcher.find()) if (matcher.group(3) == "secret") keys.add(matcher.group(1))
            } else if (value.isContainerNode) value.elements().forEachRemaining(::visit)
        }
        visit(json.mapper().valueToTree(central.getObject().protocolSpec(reference, identity)))
        return keys
    }
}

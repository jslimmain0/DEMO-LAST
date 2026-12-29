package com.flowlink.desktop

import com.fasterxml.jackson.databind.ObjectMapper
import com.flowlink.agent.CentralResourceIdentity
import com.flowlink.common.error.BadRequestException
import com.flowlink.common.error.ForbiddenException
import com.flowlink.common.host.LocalServerResources
import org.springframework.http.HttpStatus
import org.springframework.web.server.ResponseStatusException
import org.springframework.context.annotation.Profile
import org.springframework.stereotype.Component
import java.time.Duration

@Component
@Profile("desktop")
class DesktopCentralResources(private val connection: DesktopConnection, private val mapper: ObjectMapper,
    private val protocols: DesktopProtocolClient, private val transforms: DesktopTransformClient) : LocalServerResources {
    private fun values(name: String?, variables: Boolean, keys: Set<String>, identity: CentralResourceIdentity): Map<String, String> {
        val body = mapper.createObjectNode().apply {
            put("environment", name)
            put("variables", variables)
            set<com.fasterxml.jackson.databind.JsonNode>("secretNames", mapper.valueToTree(keys))
        }
        val label = if (variables) "서버 환경" else "서버 시크릿"
        val invalid = "서버에서 ${label} 정보를 읽지 못했습니다. 연결을 확인하세요."
        val data = try {
            connection.authenticatedJson("POST", "/api/v1/agent/resources", body,
                identity.serverUrl, identity.login, timeout = Duration.ofSeconds(30))
        } catch (e: DesktopRemoteException) {
            // 원격 본문에는 변수 또는 시크릿이 포함될 수 있어 상태별 안내만 전달한다.
            throw when (e.status) {
                400, 404 -> BadRequestException(if (variables) "선택한 서버 환경을 확인할 수 없습니다. 환경을 다시 선택하세요." else "선택한 서버 시크릿을 확인할 수 없습니다.")
                401 -> BadRequestException("서버에 다시 로그인하세요.")
                403 -> ForbiddenException("${label} 조회 권한이 없습니다.")
                else -> ResponseStatusException(HttpStatus.BAD_GATEWAY, invalid)
            }
        } catch (_: com.fasterxml.jackson.core.JsonProcessingException) {
            throw ResponseStatusException(HttpStatus.BAD_GATEWAY, invalid)
        }
        val result = data.path(if (variables) "vars" else "secrets")
        if (!result.isObject || result.any { !it.isTextual }) throw ResponseStatusException(HttpStatus.BAD_GATEWAY, invalid)
        return result.fields().asSequence().associate { it.key to it.value.textValue() }
    }

    override fun environment(name: String?, identity: CentralResourceIdentity) = values(name, true, emptySet(), identity)

    override fun secrets(name: String?, keys: Set<String>, identity: CentralResourceIdentity) =
        if (keys.isEmpty()) emptyMap() else values(name, false, keys, identity)

    override fun protocolSpec(reference: String, identity: CentralResourceIdentity) = protocols.protocolSpec(reference, identity)
    override fun protocolSnapshot(reference: String, identity: CentralResourceIdentity) = protocols.protocolSnapshot(reference, identity)
    override fun protocolFingerprint(reference: String, identity: CentralResourceIdentity) = protocols.protocolFingerprint(reference, identity)
    override fun codecs(identity: CentralResourceIdentity) = protocols.codecs(identity)
    override fun codec(request: com.flowlink.common.host.CentralCodecRequest, identity: CentralResourceIdentity) = protocols.codec(request, identity)
    override fun transforms(identity: CentralResourceIdentity) = transforms.transforms(identity)
    override fun transform(request: com.flowlink.common.host.CentralTransformRequest, identity: CentralResourceIdentity) = transforms.transform(request, identity)
}

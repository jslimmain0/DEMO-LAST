package com.flowlink.core.graph

import com.fasterxml.jackson.annotation.JsonIgnoreProperties

/**
 * 워크플로 그래프의 노드. 프로토타입의 노드 객체와 1:1 대응하며, 실행 엔진이 읽는 타입드 뷰다.
 * (저장의 원본은 FlowVersion.graphJson 원시 JSON이므로, 알 수 없는 필드는 무시해도 라운드트립에 안전)
 *
 * <p>type: start | end | set | http | if | wait
 */
@JsonIgnoreProperties(ignoreUnknown = true)
data class GraphNode(
    val id: String?,
    val name: String?,
    val type: String?,
    val cat: String?,

    // --- http ---
    val method: String?,
    val baseUrl: String?,
    val baseUrlBound: Binding?,
    val path: String?,
    val bodyType: String?,        // json | urlencoded | form | raw | xml
    val respType: String?,        // json | xml | urlencoded | form | query | text | binary
    val rawBody: String?,
    val jsonRaw: Boolean?,
    val paramsRaw: Boolean?,      // 쿼리 파라미터 [필드↔Raw] — true 면 rawParams(a=1&b=2) 사용
    val rawParams: String?,
    val headersRaw: Boolean?,     // 헤더 [필드↔Raw] — true 면 rawHeaders(Key: Value 줄바꿈) 사용
    val rawHeaders: String?,
    val reqMode: String?,         // server | client
    val charset: String?,         // 요청 인코딩·응답 디코딩 문자셋(UTF-8 기본 · EUC-KR/MS949/US-ASCII). server 모드에 적용
    val fields: NodeFields?,
    val outputs: List<NodeOutput>?,

    // --- set ---
    val vars: List<NodeVar>?,

    // --- if ---
    val condition: String?,

    // --- switch(경로 스위치 — 선로 전환기) ---
    val switchActive: String?,    // 젖혀둔 트랙(엣지 fromPort). 트랙 목록/라벨은 프론트 전용(raw 라운드트립)

    // --- form(폼 전송·팝업) ---
    val formAction: String?,      // 팝업으로 열어 form 을 제출할 URL
    val formMethod: String?,      // POST | GET

    // --- wait(콜백/노티 수신 대기) ---
    val waitTimeoutSec: Int?,     // 콜백 대기 타임아웃(초, 기본 120)
    val callbackRespType: String?,    // 콜백에 줄 응답 형식: text | html | json
    val callbackRespBody: String?,    // 콜백에 줄 응답 본문(relay 에 사전 등록)

    // --- input(사용자 입력 대기 — 모달 input box) ---
    val waitMsg: String?,             // 모달 안내 메시지
    val waitFields: List<WaitField>?, // 입력 필드 정의(key/label/type)

    // --- transform ---
    val transformId: String?,
    val config: Map<String, String>?,

    // --- tcp (고정길이 전문 — 프로토콜 참조) ---
    val tcpHost: String?,
    val tcpPort: Int?,
    val tcpTimeoutMs: Int?,
    val protocolId: String?,            // 프로토콜(flowlink_protocol) id
    val tcpMessage: String?,            // 송신 전문 키("0210")
    val tcpValues: Map<String, String>?, // 필드 값(토큰 허용). length/거래코드는 자동
    val tcpResponseMessage: String?,    // 피커용 응답 전문 키 — 실행은 수신 discriminator 가 결정

    // --- canvas 위치(실행과 무관) ---
    val x: Double?,
    val y: Double?,
    // HTTP/TCP의 실행 위치. 계산 노드는 저장 공간의 컨텍스트를 사용한다.
    val executionAgent: String? = null,
    val agentEnvironment: String? = null,
    val agentWorkspaceId: String? = null,
    val agentMock: String? = null,
    val agentOutputs: List<String>? = null,
    val tcpPortEnvKey: String? = null,
    @get:com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    val appScheme: AppScheme? = null,
) {
    fun nodeType(): NodeType = NodeType.from(type)

    /**
     * 실행이 보는 실질 타입 — type=wait 로 저장되던 시기의 그래프 하위호환.
     * formAction 이 있으면 폼 전송(FORM), 콜백 설정 없이 waitFields 만 있으면 구 입력 대기(INPUT).
     * (신규 노드는 form/input/wait 타입을 직접 갖는다)
     */
    fun effectiveType(): NodeType {
        val t = nodeType()
        if (t == NodeType.WAIT) {
            if (formAction != null && !formAction.isBlank()) {
                return NodeType.FORM
            }
            if (waitTimeoutSec == null && callbackRespType == null && callbackRespBody == null
                && waitFields != null && !waitFields.isEmpty()
            ) {
                return NodeType.INPUT
            }
        }
        return t
    }

    fun usesWorkflowContext(): Boolean = effectiveType() in setOf(NodeType.SET, NodeType.IF, NodeType.ASSERT, NodeType.SWITCH)

    /** 저장 JSON은 유지하고 과거 계산 노드의 목적지 설정만 실행 시 무시한다. */
    fun runtimeNode(): GraphNode = if (usesWorkflowContext()) copy(
        executionAgent = null, agentEnvironment = null, agentWorkspaceId = null, agentMock = null, agentOutputs = null,
    ) else this

    fun fieldsOrEmpty(): NodeFields =
        fields ?: NodeFields(emptyList(), emptyList(), emptyList())
}

/** 앱 주소·결과·입력 안내에서 시크릿 자체와 상위·하위 경로를 모두 제외한다. */
fun GraphNode.isSecretOutput(key: String): Boolean {
    fun parts(path: String) = path.trim().split('.', '[', ']').filter { it.isNotEmpty() }
    val candidate = parts(key)
    fun overlaps(other: String): Boolean {
        val secret = parts(other)
        // 배열 맨 앞의 인덱스를 생략하는 응답 매핑도 같은 경로로 취급한다.
        val a = if (key.startsWith('[') && !other.startsWith('[')) candidate.drop(1) else candidate
        val b = if (other.startsWith('[') && !key.startsWith('[')) secret.drop(1) else secret
        return a.zip(b).all { (left, right) -> left == right }
    }
    return outputs.orEmpty().any { it.type == "secret" && it.key?.let(::overlaps) == true } ||
        vars.orEmpty().any { it.secret && it.key?.let(::overlaps) == true }
}

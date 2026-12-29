package com.flowlink.execution.engine

import com.flowlink.core.graph.Binding
import com.flowlink.core.graph.GraphNode
import com.flowlink.core.graph.NodeField
import com.flowlink.core.graph.NodeType

private fun GraphNode.hasHttpBody() = when (method?.uppercase() ?: "GET") {
    "GET", "HEAD" -> false
    else -> true
}

private fun GraphNode.rawHttpBody() = when (bodyType ?: "json") {
    "json", "form", "urlencoded" -> jsonRaw == true
    else -> true
}

/** req: 스코프에도 실제 요청에 쓰인 필드만 노출한다. 편집기에는 비활성 탭의 초안이 남아 있다. */
internal fun GraphNode.httpRequestFields(): List<NodeField> = buildList {
    val fields = fieldsOrEmpty()
    if (paramsRaw != true) addAll(fields.paramsOrEmpty())
    if (headersRaw != true) addAll(fields.headersOrEmpty())
    if (hasHttpBody() && !rawHttpBody()) addAll(fields.bodyOrEmpty())
}

/** 표시 이름, 출력 선언, 비활성 입력에서 실행 환경·상위 노드 값을 수집하지 않는다. */
internal fun GraphNode.forEachExecutionReference(
    unscopedBindingsOnly: Boolean = false,
    accept: (String, String?, Boolean) -> Unit,
) {
    fun read(text: String?, bound: Binding? = null, active: Boolean = true) {
        if (bound != null) {
            if (unscopedBindingsOnly && !bound.scope.isNullOrEmpty()) return
            if (bound.key != null && bound.sourceId != null) accept(bound.key, bound.sourceId, bound.isRequestScope())
            return
        }
        if (text == null || !text.contains("{{")) return
        val matcher = TokenResolver.tokenPattern().matcher(text)
        while (matcher.find()) {
            val source = matcher.group(3)
            val request = matcher.group(2) != null
            // 명시적인 시크릿과 잘못된 req:env 참조는 이전 명세의 원문에서도 엄격히 검사한다.
            if (active || source == "secret" || request && source == "env") {
                accept(matcher.group(1), source, request)
            }
        }
    }
    fun readFields(rows: List<NodeField>) {
        for (field in rows) if (!field.key.isNullOrBlank()) read(field.value, field.bound)
    }
    when (effectiveType()) {
        NodeType.HTTP -> {
            if (agentMock.isNullOrBlank() || reqMode == "client") read(baseUrl, baseUrlBound)
            read(path)
            read(rawHeaders, active = headersRaw == true)
            read(rawParams, active = paramsRaw == true)
            read(rawBody, active = hasHttpBody() && rawHttpBody())
            readFields(httpRequestFields())
        }
        NodeType.TCP -> {
            if (agentMock.isNullOrBlank()) read(tcpHost)
            tcpValues.orEmpty().values.forEach { read(it) }
        }
        NodeType.SET -> for (v in vars.orEmpty()) if (!v.key.isNullOrBlank()) read(v.value, v.bound)
        NodeType.IF, NodeType.ASSERT -> read(condition)
        NodeType.TRANSFORM -> {
            readFields(fieldsOrEmpty().bodyOrEmpty())
            config.orEmpty().values.forEach { read(it) }
        }
        NodeType.FORM -> {
            read(formAction)
            if (jsonRaw == true) read(rawBody) else readFields(fieldsOrEmpty().bodyOrEmpty())
        }
        NodeType.INPUT -> read(waitMsg)
        else -> Unit
    }
}

private val inputKey = Regex("""[\p{L}\p{N}_.-]{1,100}""")
private val reservedInputKeys = setOf("__proto__", "constructor", "prototype")

/** 시작 화면이 없는 이전 흐름에서 페이지 입력으로 쓸 수 있는 참조만 고른다. */
fun GraphNode.startInputKeys(): Set<String> = buildSet {
    forEachExecutionReference(unscopedBindingsOnly = true) { key, source, request ->
        if (source == "input" && !request && key !in reservedInputKeys && inputKey.matches(key)) add(key)
    }
}

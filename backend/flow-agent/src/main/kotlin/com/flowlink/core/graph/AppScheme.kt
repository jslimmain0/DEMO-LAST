package com.flowlink.core.graph

import com.fasterxml.jackson.annotation.JsonIgnoreProperties

/** 모바일 앱으로 넘길 응답을 요청하는 HTTP 노드만 사용한다. 브라우저 UA나 공용 API 헤더는 변경하지 않는다. */
@JsonIgnoreProperties(ignoreUnknown = true)
data class AppScheme(
    val userAgent: String? = null,
    val responseKey: String? = null,
) {
    fun requestUserAgent(): String {
        val value = userAgent ?: ANDROID
        require(value.length in 1..512 && value.isNotBlank() && value.all { it in ' '..'~' } && "{{" !in value) {
            "앱 스킴 User-Agent는 줄바꿈 없이 영문, 숫자, 기호로 1~512자까지 입력하세요."
        }
        return value.trim()
    }

    /** 응답 경로를 에이전트의 결과 허용 목록에 추가하기 전에 검사한다. */
    fun validateFor(node: GraphNode): String {
        require(node.effectiveType() == NodeType.HTTP) { "앱 스킴은 HTTP 노드에서만 사용할 수 있습니다." }
        require(!"client".equals(node.reqMode, ignoreCase = true)) {
            "앱 스킴 요청은 내 PC 또는 서버 실행기를 선택하세요. 브라우저에서는 User-Agent를 지정할 수 없습니다."
        }
        if (responseKey != null) {
            require(responseKey.length in 1..256 && path.matches(responseKey) &&
                parts(responseKey).none { it in reserved }) { "앱 주소를 받을 응답 경로를 확인하세요." }
            require(!isSecret(node, responseKey)) { "시크릿을 QR에 표시할 수 없습니다." }
            require(node.agentOutputs?.contains(responseKey) != false) { "실행기가 반환할 수 있는 응답 경로를 선택하세요." }
        }
        return requestUserAgent()
    }

    fun isSecret(node: GraphNode, key: String): Boolean {
        val candidate = parts(key)
        fun overlaps(other: String): Boolean {
            val secret = parts(other)
            // 배열 맨 앞의 인덱스를 생략하는 응답 매핑도 같은 경로로 취급한다.
            val a = if (key.startsWith('[') && !other.startsWith('[')) candidate.drop(1) else candidate
            val b = if (other.startsWith('[') && !key.startsWith('[')) secret.drop(1) else secret
            return a.zip(b).all { (left, right) -> left == right }
        }
        return node.outputs.orEmpty().any { it.type == "secret" && it.key?.let(::overlaps) == true } ||
            node.vars.orEmpty().any { it.secret && it.key?.let(::overlaps) == true }
    }

    companion object {
        private val path = Regex("""(?:[\p{L}\p{N}_-]+|\[\d+])(?:\.[\p{L}\p{N}_-]+|\[\d+])*""")
        private val reserved = setOf("__proto__", "prototype", "constructor")
        private fun parts(path: String) = path.trim().split('.', '[', ']').filter { it.isNotEmpty() }
        const val ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
        private val format = Regex("""([a-zA-Z][a-zA-Z0-9+.-]{0,63})://[^\s<>"'\\]+""")
        private val blocked = setOf("http", "https", "javascript", "vbscript", "file", "data", "blob", "about", "ftp",
            "ws", "wss", "content", "chrome", "chrome-extension", "market", "tel", "sms", "mailto", "shell", "ms-settings")

        /** 앱 주소를 서버가 추적하거나 열지 않는다. 3xx Location이 앱 주소인 경우에만 성공으로 처리한다. */
        fun isAppUri(value: String): Boolean {
            if (value.length !in 5..4096 || value.any { it.isISOControl() || it.isWhitespace() || it.category == CharCategory.FORMAT } ||
                "{{" in value || "***" in value || "•••" in value || value.contains("[redacted]", ignoreCase = true)) return false
            val scheme = format.matchEntire(value)?.groupValues?.get(1)?.lowercase() ?: return false
            if (scheme in blocked) return false
            if (scheme != "intent") return true
            val parts = value.split("#Intent;")
            if (parts.size != 2 || !value.endsWith(";end")) return false
            val field = parts[1].split(';').singleOrNull { it.startsWith("scheme=", ignoreCase = true) } ?: return false
            val target = field.substringAfter('=').lowercase()
            return target.matches(Regex("[a-z][a-z0-9+.-]{0,63}")) && target != "intent" && target !in blocked
        }
    }
}

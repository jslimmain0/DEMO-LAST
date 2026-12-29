package com.flowlink.agent

import com.flowlink.execution.engine.SecretMasker

/**
 * 편집기에 제안할 응답 경로와 타입만 수집한다. 값·샘플은 보관하지 않으며 실행 출력과 분리한다.
 * TokenResolver.dig와 같이 최상위 실키를 우선하고, 중첩 실키가 경로와 구별되지 않으면 생략한다.
 */
data class ResponseHints(val fields: Map<String, String>, val limited: Boolean) {
    companion object {
        private val keyPattern = Regex("""[\w.\[\]가-힣-]+""")
        private const val MAX_FIELDS = 256
        private const val MAX_DEPTH = 10
        private const val MAX_PATH = 256

        internal fun collect(value: Any, masks: List<String>): ResponseHints {
            val fields = linkedMapOf<String, String>()
            val root = value as? Map<*, *>
            var limited = false
            var remaining = MAX_FIELDS * 2

            fun visit(source: Any?, prefix: String, depth: Int) {
                if (source !is Map<*, *> && source !is List<*>) return
                if (depth >= MAX_DEPTH) { limited = true; return }
                fun add(key: String, item: Any?): Boolean {
                    if (depth == 0 && key == "httpStatus") return true
                    if (--remaining < 0 || fields.size >= MAX_FIELDS) { limited = true; return false }
                    val array = source is List<*>
                    if (key.length > MAX_PATH || !keyPattern.matches(key) ||
                        (!array && depth > 0 && key.any { it in ".[]" })) {
                        limited = true
                        return true
                    }
                    val path = if (depth == 0 || array) prefix + key else "$prefix.$key"
                    if (path.length > MAX_PATH || SecretMasker.mask(path, masks) != path) {
                        limited = true
                        return true
                    }
                    if (depth == 0 || root?.containsKey(path) != true) {
                        fields[path] = when (item) {
                            is List<*> -> "array"
                            is Map<*, *> -> "object"
                            is Number -> "number"
                            is Boolean -> "boolean"
                            else -> "string"
                        }
                    }
                    if (depth == 0 && !array && key.any { it in ".[]" } && (item is Map<*, *> || item is List<*>)) {
                        limited = true
                    } else visit(item, path, depth + 1)
                    return true
                }
                when (source) {
                    is Map<*, *> -> for ((key, item) in source) {
                        if (key is String && !add(key, item)) break
                    }
                    is List<*> -> for ((index, item) in source.withIndex()) {
                        if (!add("[$index]", item)) break
                    }
                }
            }
            visit(value, "", 0)
            return ResponseHints(fields, limited)
        }
    }
}

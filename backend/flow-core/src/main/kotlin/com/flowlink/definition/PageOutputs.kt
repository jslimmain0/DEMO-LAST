package com.flowlink.definition

import com.fasterxml.jackson.databind.JsonNode
import com.flowlink.core.graph.isSecretOutput
import com.flowlink.core.graph.GraphNode
import com.flowlink.core.graph.NodeType

/** 페이지 편집 후보와 완료 화면에 같은 응답 경로·시크릿 규칙을 사용한다. */
internal object PageOutputs {
    private val pathPattern = Regex("""(?:[\p{L}\p{N}_-]+|\[\d+])(?:\.[\p{L}\p{N}_-]+|\[\d+])*""")
    private val reserved = setOf("__proto__", "constructor", "prototype")
    private val excluded = setOf(NodeType.START, NodeType.END, NodeType.NOTE, NodeType.GROUP)

    fun validKey(key: String): Boolean = key.length <= 256 && pathPattern.matches(key) &&
        key.split('.', '[', ']').none { it in reserved } && key.substringBefore('.').substringBefore('[') != "_tcpTransport"

    private fun allowList(node: GraphNode): List<String>? =
        if (node.nodeType() in setOf(NodeType.TCP, NodeType.TRANSFORM) ||
            node.nodeType() == NodeType.HTTP && !node.reqMode.equals("client", true)) node.agentOutputs else null

    fun allowed(node: GraphNode, key: String): Boolean =
        node.nodeType() !in excluded && validKey(key) && !node.isSecretOutput(key) && allowList(node)?.contains(key) != false

    fun candidates(node: GraphNode): List<String> {
        val keys = allowList(node) ?: (node.outputs.orEmpty().mapNotNull { it.key } +
            node.vars.orEmpty().mapNotNull { it.key } + node.waitFields.orEmpty().mapNotNull { it.key })
        return keys.distinct().filter { allowed(node, it) }
    }

    /** 브라우저와 같이 평탄화된 키를 우선하고, 배열의 첫 원소는 [0] 생략도 허용한다. */
    fun value(output: JsonNode?, path: String): JsonNode? {
        if (output == null || !validKey(path)) return null
        var current = if (output.isArray && !path.startsWith('[')) output.path(0) else output
        current.get(path)?.let { return it }
        for (part in path.split('.', '[', ']').filter { it.isNotEmpty() }) {
            current = if (current.isArray) current.get(part.toIntOrNull() ?: return null) ?: return null
                else current.get(part) ?: return null
        }
        return current.takeUnless { it.isMissingNode }
    }
}

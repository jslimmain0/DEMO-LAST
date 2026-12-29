package com.flowlink.mcp

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test

// 순수 JSON 검증. MCP 연결·도구 호출이나 REST 요청은 하지 않는다.
class McpRunInputsTest {
    private val mapper = jacksonObjectMapper()
    private fun graph(text: String) = mapper.readTree("""{"nodes":[$text],"edges":[]}""")

    @Test fun newInputsAreRejectedBeforePersistence() {
        val draft = graph("""{"type":"http","path":"/pay/{{ orderId@input }}","fields":{"body":[{"value":"{{ 금액@input }}"}]}},
            {"type":"if","condition":"{{금액@input}} > 0"},
            {"type":"set","vars":[{"bound":{"sourceId":"input","key":"channel"}}]}""")
        val keys = McpRunInputs.keys(draft)
        assertEquals(setOf("orderId", "금액", "channel"), keys)
        val error = assertThrows(IllegalArgumentException::class.java) { McpRunInputs.checkSave(keys, null) }
        assertTrue(error.message.orEmpty().contains("orderId"))
    }

    @Test fun existingDependenciesCanBeRetainedOrRemoved() {
        val original = graph("""{"type":"set","vars":[{"value":"{{ amount@input }}"}]}""")
        val snapshot = original.toString()
        McpRunInputs.checkSave(setOf("amount"), original)
        McpRunInputs.checkSave(emptySet(), original)
        assertThrows(IllegalArgumentException::class.java) { McpRunInputs.checkSave(setOf("amount", "orderId"), original) }
        assertEquals(snapshot, original.toString())
    }

    @Test fun ignoresDocsAndOtherValueSources() {
        val draft = graph("""{"type":"note","noteText":"{{ example@input }}"},
            {"type":"start","workScreen":{"title":"{{ example@input }}"}},
            {"type":"input","waitFields":[{"key":"otp","label":"인증 번호"}]},
            {"type":"http","name":"설명 {{ example@input }}","baseUrl":"{{ base@env }}","rawHeaders":"Authorization: {{ card@secret }}",
            "path":"/{{ approval.code@approve }}/{{ amount@inputs }}"},
            {"type":"set","vars":[{"value":"support@input.test"}]}""")
        assertTrue(McpRunInputs.keys(draft).isEmpty())
    }
}

package com.flowlink.mcp

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test

class McpInputAnswersTest {
    private val mapper = jacksonObjectMapper()
    private val pending = mapper.readTree("""{"nodeId":"order","fields":[
        {"key":"amount","type":"number","integer":true,"min":1,"max":50000},
        {"key":"method","type":"radio","options":[{"label":"카드","value":"01"},{"label":"은행","value":"02"}]},
        {"key":"benefits","type":"multiselect","required":false,"options":[{"label":"쿠폰","value":"C"},{"label":"적립","value":"P"}]},
        {"key":"available","type":"boolean"},{"key":"date","type":"date"},{"key":"extra","type":"json"}
    ]}""")
    private fun check(raw: String) = McpInputAnswers.checked(pending, mapper.readTree(raw))

    @Test fun preservesCodesConvertsOnlyMatchingLabelsAndDoesNotInventOptionalAnswers() {
        val values = check("""{"amount":50000,"method":"카드","benefits":["적립","C"],"available":false,"extra":{"qty":1}}""")
        assertEquals("01", values.path("method").asText())
        assertEquals(listOf("P", "C"), values.path("benefits").map { it.asText() })
        assertTrue(values.path("available").isBoolean)
        assertEquals(1, values.at("/extra/qty").asInt())
        assertEquals(mapper.readTree("""{"method":"02","amount":1}"""), check("""{"method":"02","amount":1}"""))
    }

    @Test fun staleOrMistypedValuesAreRejectedWithoutEchoingTheirContent() {
        val cases = listOf(
            """{"amount":1}""", """{"amount":0,"method":"01"}""", """{"amount":1.2,"method":"01"}""",
            """{"amount":50001,"method":"01"}""", """{"amount":"1","method":"01"}""",
            """{"amount":1,"method":1}""", """{"amount":1,"method":"sensitive-text"}""",
            """{"amount":1,"method":"01","date":"2026-02-29"}""",
            """{"amount":1,"method":"02","available":"true"}""",
            """{"amount":1,"method":"01","benefits":"C"}""",
            """{"amount":1,"method":"01","benefits":["C","쿠폰"]}""",
            """{"amount":1,"method":"01","benefits":[]}""",
            """{"amount":1,"method":"01","benefits":["sensitive-text"]}""",
            """{"amount":1,"method":"01","previous":"sensitive-text"}"""
        )
        cases.forEach { input ->
            val ex = assertThrows(IllegalArgumentException::class.java, { check(input) }, input)
            assertFalse(ex.message.orEmpty().contains("sensitive-text"))
        }
    }

    @Test fun ambiguousLabelsAndNonUniqueCodesCannotChooseForUsers() {
        val step = mapper.readTree("""{"fields":[{"key":"payment","type":"select","options":[
            {"label":"동일","value":"A"},{"label":"동일","value":"B"}]}]}""")
        assertThrows(IllegalArgumentException::class.java) {
            McpInputAnswers.checked(step, mapper.readTree("""{"payment":"동일"}"""))
        }
        val value = McpInputAnswers.checked(step, mapper.readTree("""{"payment":"B"}"""))
        assertEquals("B", value["payment"].asText())
    }
}

package com.flowlink.execution.engine

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.flowlink.common.json.JsonService
import com.flowlink.core.graph.GraphNode
import com.flowlink.execution.config.ExecutionProperties
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import org.springframework.web.client.RestClient

class NodeReferencesTest {
    private val mapper = jacksonObjectMapper()
    private val json = JsonService(mapper)
    private val tokens = TokenResolver(json)
    private val http = HttpNodeExecutor(RestClient.create(), tokens, json, ExecutionProperties(null))
    private val ctx = ExecutionContext().apply { putOutput("env", mapOf("base" to "http://example.test", "id" to "PAY-1048")) }

    private fun node(data: String) = mapper.readValue(data, GraphNode::class.java)

    @Test fun `GET and HEAD skip inactive bodies and descriptive text without weakening POST`() {
        val get = node("""{"type":"http","name":"조회 {{name@env}}","baseUrl":"{{base@env}}",
             "method":"GET","path":"/payments/{{id@env}}","bodyType":"raw","rawBody":"{{amount@env}}",
             "outputs":[{"key":"{{display@env}}"}]}""")
        for (method in listOf("GET", "head", null)) {
            val request = http.build(get.copy(method = method), ctx)
            assertEquals("http://example.test/payments/PAY-1048", request.url)
            assertNull(request.body)
        }
        val err = assertThrows(IllegalArgumentException::class.java) { http.build(get.copy(method = "POST"), ctx) }
        assertTrue(err.message.orEmpty().contains("amount@env"))
        assertThrows(IllegalArgumentException::class.java) { http.build(get.copy(path = "/{{missing@env}}"), ctx) }
    }

    @Test fun `active raw mode and bindings replace hidden field values`() {
        val request = node("""{"type":"http","method":"POST","baseUrl":"{{unused@env}}",
          "baseUrlBound":{"key":"base","sourceId":"env","nodeName":"{{label@env}}"},
          "paramsRaw":true,"rawParams":"order={{id@env}}","headersRaw":false,"rawHeaders":"X: {{unused@env}}",
          "jsonRaw":false,"rawBody":"{{unused@env}}","fields":{
            "params":[{"key":"hidden","value":"{{param@env}}"}],
            "body":[{"key":"id","bound":{"key":"id","sourceId":"env"},"value":"{{shadowed@env}}"}],
            "headers":[{"key":"X-ID","value":"{{id@env}}"}]}}""")
        val built = http.build(request, ctx)
        assertEquals("http://example.test?order=PAY-1048", built.url)
        assertEquals("PAY-1048", built.headers["X-ID"])
        assertEquals("PAY-1048", mapper.readTree(built.body)["id"].asText())
        assertEquals(setOf("id", "X-ID"), built.reqValues.keys)
        for (bad in listOf(request.copy(headersRaw = true), request.copy(paramsRaw = false),
            request.copy(jsonRaw = true), request.copy(baseUrlBound = null))) {
            assertThrows(IllegalArgumentException::class.java) { http.build(bad, ctx) }
        }
    }

    @Test fun `JSON body preserves numeric and boolean types from explicit input tokens`() {
        val request = node("""{"type":"http","method":"POST","baseUrl":"https://example.test/payments",
          "bodyType":"json","fields":{"body":[
            {"key":"amount","type":"number","value":"{{ value@paymentInput }}"},
            {"key":"receipt","type":"boolean","value":"{{ receipt@paymentInput }}"}
          ]}}""")
        val expected = mapper.readTree("""{"amount":32000,"receipt":false}""")
        for (input in listOf(mapOf("value" to 32000, "receipt" to false), mapOf("value" to "32000", "receipt" to "false"))) {
            ctx.putOutput("paymentInput", input)
            ctx.putOutput("other", mapOf("value" to 1, "receipt" to true))
            val built = http.build(request, ctx)
            assertEquals("application/json", built.headers["Content-Type"])
            assertEquals(expected, mapper.readTree(built.body))
        }
    }

    @Test fun `SET and transform skip labels but still require live environment keys`() {
        val set = node("""{"type":"set","name":"{{title@env}}","vars":[{"key":"id","value":"{{id@env}}"}]}""")
        val transform = node("""{"type":"transform","name":"{{name@env}}","config":{"order":"{{id@env}}"}}""")
        for (step in listOf(set, transform)) {
            tokens.requireResourceReferences(step, ctx)
            assertThrows(IllegalArgumentException::class.java) { tokens.requireResourceReferences(step, ExecutionContext()) }
        }
    }
}

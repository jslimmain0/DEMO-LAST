package com.flowlink.execution.engine

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.flowlink.common.json.JsonService
import com.flowlink.core.graph.AppScheme
import com.flowlink.core.graph.GraphNode
import com.flowlink.core.graph.NodeOutput
import com.flowlink.execution.config.ExecutionProperties
import com.flowlink.execution.config.HttpClientConfig
import com.sun.net.httpserver.HttpServer
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.net.InetSocketAddress

class AppSchemeTest {
    private val mapper = jacksonObjectMapper()
    private val json = JsonService(mapper)
    private val props = ExecutionProperties(null)
    private val executor = HttpNodeExecutor(HttpClientConfig().nodeRestClient(props), TokenResolver(json), json, props)
    private val node = mapper.readValue(
        """{"type":"http","id":"pay","appScheme":{},"fields":{"headers":[{"key":"uSeR-aGeNt","value":"saved"}]}}""",
        GraphNode::class.java
    )

    @Test fun `real requests replace header exactly once in both header modes and restore original when disabled`() {
        val received = mutableListOf<List<String>>()
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/pay") { exchange ->
            received.add(exchange.requestHeaders["User-Agent"].orEmpty())
            exchange.responseHeaders.add("Location", "flowlinkpay://approve?id=123")
            exchange.sendResponseHeaders(302, -1)
            exchange.close()
        }
        server.start()
        try {
            val at = node.copy(baseUrl = "http://127.0.0.1:${server.address.port}/pay")
            val custom = at.copy(headersRaw = true, rawHeaders = "user-agent: old\nUser-agent: another", appScheme = AppScheme("CustomMobile/2.0"))
            for (n in listOf(at, custom)) {
                val result = executor.execute(n, ExecutionContext())
                assertTrue(result.ok, result.responseText)
                assertEquals(302, result.httpStatus)
                assertEquals("flowlinkpay://approve?id=123", (result.value as Map<*, *>)["appScheme"])
            }
            assertEquals(listOf(listOf(AppScheme.ANDROID), listOf("CustomMobile/2.0")), received)
            assertEquals("saved", executor.build(at.copy(appScheme = null), ExecutionContext()).headers["uSeR-aGeNt"])
        } finally { server.stop(0) }
    }

    @Test fun `ordinary redirects are never followed in app mode and never reported as app success`() {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        var requests = 0
        server.createContext("/") { exchange ->
            requests++
            exchange.responseHeaders.add("Location", "/another")
            exchange.sendResponseHeaders(302, -1)
            exchange.close()
        }
        server.start()
        try {
            val result = executor.execute(node.copy(baseUrl = "http://127.0.0.1:${server.address.port}/"), ExecutionContext())
            assertFalse(result.ok)
            assertEquals(302, result.httpStatus)
            assertEquals(1, requests)
        } finally { server.stop(0) }
    }

    @Test fun `invalid header and browser mode rejected before any request`() {
        for (invalid in listOf("", " ", "x\nX-Next: yes", "enter\r", "가", "{{secret}}", "a".repeat(513))) {
            assertThrows(IllegalArgumentException::class.java) { executor.build(node.copy(appScheme = AppScheme(invalid)), ExecutionContext()) }
        }
        assertThrows(IllegalArgumentException::class.java) { executor.build(node.copy(reqMode = "client"), ExecutionContext()) }
        assertTrue(AppScheme.ANDROID.contains("Android") && AppScheme.ANDROID.contains("Mobile"))
    }

    @Test fun responseKeysMustRespectSecretBranchesAndAgentAllowLists() {
        val guarded = node.copy(outputs = listOf(NodeOutput("data.token", "secret")))
        for (key in listOf("", "data", "data.token", "data.token.child", "[0].data.token", "a..b", "a.__proto__.x", "a[", "a".repeat(257))) {
            assertThrows(IllegalArgumentException::class.java, { AppScheme(responseKey = key).validateFor(guarded) }, key)
        }
        for (key in listOf("data.next", "data[0].next", "[0].appUrl", "결과.주소")) {
            assertEquals(AppScheme.ANDROID, AppScheme(responseKey = key).validateFor(guarded))
        }
        assertThrows(IllegalArgumentException::class.java) {
            AppScheme(responseKey = "next").validateFor(node.copy(agentOutputs = listOf("status")))
        }
        assertThrows(IllegalArgumentException::class.java) {
            AppScheme().validateFor(node.copy(type = "tcp"))
        }
    }

    @Test fun `only custom schemes and explicit app intents are accepted`() {
        assertTrue(AppScheme.isAppUri("bankpay://payment?ref=demo-1"))
        assertTrue(AppScheme.isAppUri("intent://pay#Intent;scheme=bankpay;package=test.bank;end"))
        for (bad in listOf("https://example.test", "JAVASCRIPT://foo", "file:///etc/a", "intent://pay", "intent://pay#Intent;scheme=javascript;end", "bank://a\rX", "app://***", "bank://[REDACTED]", "intent://x;scheme=app;#Intent;end", "intent://pay#Intent;scheme=bank;scheme=javascript;end", "app://•••")) {
            assertFalse(AppScheme.isAppUri(bad), bad)
        }
    }
}

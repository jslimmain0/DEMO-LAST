package com.flowlink.mcp

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.node.ObjectNode
import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import org.mockito.Answers
import org.mockito.Mockito.mock

/** REST 경로와 전달 값만 검사한다. 실제 로그인, MCP 전송, IDE 설정은 없다. */
class McpPageRoutingTest {
    private val mapper = jacksonObjectMapper()
    private val team = McpInvocation("http://127.0.0.1", null, "server", "team")
    private val pc = team.copy(target = "local", workspaceId = "pc")
    private fun tree(raw: String) = mapper.readTree(raw)
    private fun obj(raw: String) = tree(raw) as ObjectNode
    private data class Request(val ctx: McpInvocation, val method: String, val path: String, val body: JsonNode?, val pc: Boolean)
    private val requests = mutableListOf<Request>()
    private var graph = tree("""{"nodes":[{"id":"s","type":"start"},{"id":"ask","type":"input"},{"id":"e","type":"end"}],"edges":[]}""")
    private var oldPc = false
    private var pageError = false
    private val rest = mock(McpRestClient::class.java) { call ->
        if (call.method.name != "api") Answers.RETURNS_DEFAULTS.answer(call) else {
            val r = Request(call.getArgument(0), call.getArgument(1), call.getArgument(2), call.getArgument(3), call.getArgument(5))
            requests += r
            when (r.path) {
                "/auth/config" -> tree("""{"enabled":false}""")
                "/runtime/capabilities" -> if (oldPc && r.ctx.target == "local")
                    tree("""{"installedVersion":"0.3.21","features":{}}""")
                else tree("""{"installedVersion":"0.3.21","features":{"workflowPage":"supported","mockFolders":"supported","appScheme":"supported","inputChoices":"supported"}}""")
                "/flows/existing" -> obj("""{"id":"existing","currentVersion":4}""").apply { set<JsonNode>("graph",graph) }
                "/flows/existing/page" -> tree("""{"flowId":"existing","page":{"title":"결제"}}""")
                "/flows/author" -> tree("""{"flowId":"existing","page":{"title":"결제"},"currentVersion":4}""")
                "/flows/existing/runs","/executions/exec/resume" -> tree("""{"id":"exec","status":"SUCCEEDED","nodes":[{"requestText":"raw-private"}]}""")
                "/executions/exec" -> tree("""{"id":"exec","status":"WAITING","pendingInput":{"nodeId":"ask","fields":[
                    {"key":"options","type":"multiselect","options":[{"label":"카드","value":"01"},{"label":"계좌","value":"02"}]}]}}""")
                "/executions/exec/page" -> if (pageError) throw McpApiException(404, "version unavailable")
                    else tree("""{"id":"exec","status":"SUCCEEDED","results":[{"label":"주문 번호","value":"demo"}]}""")
                "/folders" -> tree("""[{"id":"a","name":"결제"},{"id":"b","name":"승인","parentId":"a"},{"id":"c","name":"결제","parentId":"b"}]""")
                "/mock-servers" -> tree("""[{"id":"m1","slug":"pay-app","folderId":"a"},{"id":"m2","slug":"pay-auth","folderId":"b"}]""")
                "/mock-servers/m1" -> tree("""{"id":"m1","slug":"pay-app","folderId":"a","spec":{"name":"test"}}""")
                "/mock-servers/fleet" -> tree("""{"servers":[{"workspaceId":"team","folderId":"b","id":"m2"},
                    {"workspaceId":"other","folderId":"b","id":"other"},{"workspaceId":"team","folderId":"a","id":"m1"},
                    {"workspaceId":"team","folderId":null,"id":"root"}]}""")
                "/workspaces" -> tree("""[{"kind":"TEAM","id":"team","name":"승인 팀"}]""")
                "/mock-servers/validate" -> tree("""{"valid":true}""")
                "/folders/mock-servers" -> mapper.nullNode()
                else -> error("Unexpected REST path ${r.path}")
            }
        }
    }
    private val tools = McpTools(mapper, rest)
    private fun route(name: String, raw: String, session: McpInvocation = team): JsonNode =
        mapper.valueToTree(tools.invoke(name, obj(raw), session))
    private fun writes() = requests.filter { it.method != "GET" }

    @Test fun readPageAndPatchDoNotDownloadOrReplaceTheWholeGraph() {
        assertEquals("결제", route("flow_get", """{"id":"existing","view":"page"}""").at("/page/title").asText())
        route("flow_update", """{"id":"existing","expectedVersion":4,"dryRun":true,"page":{"title":"결제"}}""")
        assertEquals(listOf("/flows/existing/page", "/flows/author"), requests.map { it.path })
        val payload = writes().single().body!!
        assertTrue(payload["dryRun"].asBoolean())
        assertFalse(payload.has("graph"))
        assertEquals("team", payload.path("workspaceId").asText())
        assertEquals(4, payload.path("expectedVersion").asInt())
        requests.clear()
        assertThrows(IllegalArgumentException::class.java) {
            route("flow_update", """{"id":"existing","dryRun":true,"name":"not-saved"}""")
        }
        assertTrue(writes().isEmpty())
    }

    @Test fun newPreRunInputsCannotBeSmuggledThroughPageChanges() {
        assertThrows(IllegalArgumentException::class.java) {
            route("flow_update", """{"id":"existing","page":{"inputs":[{"nodeId":"ask","message":"{{ value@input }}"}]}}""")
        }
        assertThrows(IllegalArgumentException::class.java) {
            route("flow_upsert", """{"name":"결제","graph":{"nodes":[{"id":"s","type":"start","workScreen":{"fields":[{"key":"unexpected"}]}}],"edges":[]}}""")
        }
        assertTrue(writes().isEmpty())
    }

    @Test fun fullGraphPreviewAndApplyUseOneWriteAndKeepTheFetchedRevision() {
        route("flow_upsert", """{"name":"결제","page":{},"dryRun":true,"graph":$graph}""")
        val draft = writes().single()
        assertEquals("/flows/author",draft.path)
        assertEquals("public",draft.body!!.at("/graph/resourceWorkspaceId").asText())
        assertFalse(draft.body.has("id"))
        requests.clear()
        route("flow_upsert", """{"id":"existing","graph":$graph,"page":{"title":"결제"}}""")
        assertEquals(4, writes().single().body!!.path("expectedVersion").asInt())
        assertFalse(writes().single().body!!.path("graph").has("resourceWorkspaceId"))
    }

    @Test fun legacyPcIsCheckedByFeatureAndNeverReceivesAnUnsupportedWriteOrRun() {
        oldPc = true
        val status = route("flowlink_status", "{}")
        assertEquals("unknown", status.at("/capabilities/local/features/appScheme").asText())
        assertEquals("supported", status.at("/capabilities/server/features/appScheme").asText())
        graph = tree("""{"nodes":[{"id":"pay","type":"http","executionAgent":"local","appScheme":{}}]}""")
        assertThrows(IllegalArgumentException::class.java) { route("flow_run", """{"id":"existing"}""") }
        assertThrows(IllegalArgumentException::class.java) { route("flow_update", """{"id":"existing","page":{}}""",pc) }
        assertThrows(IllegalArgumentException::class.java) { route("mock_upsert", """{"slug":"pay-app","folder":"승인"}""",pc) }
        graph = tree("""{"nodes":[{"type":"input","waitFields":[{"key":"test","type":"multiselect"}]}]}""")
        assertThrows(IllegalArgumentException::class.java) { route("flow_run", """{"id":"existing"}""",pc) }
        assertTrue(writes().isEmpty())
        graph = tree("""{"nodes":[{"type":"http","executionAgent":"local"}]}""")
        route("flow_run", """{"id":"existing"}""",pc)
        assertEquals(4, writes().single().body!!.path("versionNo").asInt())
    }

    @Test fun invalidOrStaleRepliesDoNotConsumeTheWaitingStep() {
        for (raw in listOf("""{"id":"exec","nodeId":"old","values":{"options":["01"]}}""",
            """{"id":"exec","values":{"options":"01"}}""", """{"id":"exec","values":{"options":["03"]}}"""))
            assertThrows(IllegalArgumentException::class.java) { route("execution_resume",raw) }
        assertTrue(writes().isEmpty())
        val result=route("execution_resume", """{"id":"exec","nodeId":"ask","view":"page","values":{"options":["카드","02"]}}""")
        assertEquals(tree("""["01","02"]"""), writes().single().body!!.at("/formValues/options"))
        assertEquals("demo",result.at("/execution/results/0/value").asText())
        assertFalse(result.toString().contains("raw-private"))
    }

    @Test fun failedProjectionAfterStartKeepsTheExecutionIdWithoutSendingAgain() {
        pageError = true
        val result=route("flow_run", """{"id":"existing","view":"page"}""")
        assertEquals("exec", result.path("executionId").asText())
        assertEquals(1, writes().size)
        assertFalse(result.toString().contains("raw-private"))
    }

    @Test fun pageInputAloneCanRunOnServerWhileInteractiveBrowserOrLocalRequestsStillUseThePc() {
        graph = tree("""{"nodes":[{"id":"s","type":"start"},{"id":"ask","type":"input"},{"id":"e","type":"end"},
            {"id":"draft","type":"http","executionAgent":"local","appScheme":{}}],
            "edges":[{"from":"s","to":"ask"},{"from":"ask","to":"e"}]}""")
        route("flow_run", """{"id":"existing","view":"page"}""")
        assertFalse(writes().single().pc)
        assertTrue(requests.none { it.ctx.target == "local" })
        assertEquals(listOf("draft"), McpPages.runNodes(graph, "draft").map { it["id"].asText() })
        assertThrows(IllegalArgumentException::class.java) { McpPages.runNodes(graph, "missing") }
        for (node in listOf("""{"type":"form"}""", """{"type":"http","reqMode":"client"}""",
            """{"type":"http","executionAgent":"local","appScheme":{}}""")) {
            requests.clear()
            graph = tree("""{"nodes":[{"type":"input"},$node]}""")
            route("flow_run", """{"id":"existing","view":"page"}""")
            assertTrue(writes().single().pc)
        }
    }

    @Test fun nestedFolderFiltersAreScopedAndNeverTreatAmbiguousNamesAsTheRoot() {
        val result = route("mock_list", """{"workspace":"team","folder":"/결제","recursive":true}""")
        assertEquals(listOf("결제/승인","결제"), result["mocks"].map { it["folderPath"].asText() })
        assertTrue(requests.all { it.ctx.target=="server" })
        assertEquals("root",route("mock_list", """{"workspace":"team","folder":"/"}""").at("/mocks/0/id").asText())
        assertThrows(IllegalArgumentException::class.java) { route("mock_list", """{"workspace":"team","folder":"결제"}""") }
        assertEquals("결제",route("mock_get", """{"slug":"pay-app"}""").path("folderPath").asText())
    }

    @Test fun folderMoveHasNoVersionWriteAndMissingOrRepeatedSlugsCancelTheWholeOperation() {
        for (extra in listOf("missing","pay-app")) assertThrows(IllegalArgumentException::class.java) {
            route("mock_upsert", """{"folder":"/","slugs":["pay-app","$extra"]}""")
        }
        route("mock_upsert", """{"folder":"/","slugs":["pay-app","pay-auth"],"dryRun":true}""")
        route("mock_upsert", """{"folder":"a","slug":"pay-app"}""")
        assertTrue(writes().isEmpty())
        val result = route("mock_upsert", """{"folder":"/","slugs":["pay-app","pay-auth"]}""")
        assertEquals(2,result.path("moved").asInt())
        val move=writes().single()
        assertEquals("PUT",move.method)
        assertEquals("/folders/mock-servers",move.path)
        assertEquals(tree("""{"ids":["m1","m2"],"folderId":null}"""),move.body)
    }

    @Test fun specPreviewDistinguishesRootFromPreservedOrNamedDestination() {
        for (ref in listOf("", ""","folder":"/" """, ""","folder":"결제/승인" """)) {
            requests.clear()
            route("mock_upsert", """{"slug":"pay-app","type":"HTTP","name":"결제","spec":{},"dryRun":true$ref}""")
            val write=writes().single()
            assertEquals("/mock-servers/validate",write.path)
            assertEquals("b".takeIf { ref.contains("승인") },write.body!!.path("folderId").textValue())
            assertEquals(ref.contains("\"/\""),write.body.path("clearFolder").asBoolean())
        }
    }
}

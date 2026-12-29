package com.flowlink.execution.engine

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.flowlink.common.json.JsonService
import com.flowlink.core.domain.ExecutionStatus
import com.flowlink.core.graph.FlowGraph
import com.flowlink.execution.config.ExecutionProperties
import com.flowlink.protocol.ProtocolResources
import com.flowlink.transform.TransformRegistry
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertDoesNotThrow
import org.junit.jupiter.api.Test
import org.mockito.Mockito
import org.springframework.web.client.RestClient

/**
 * RunState 스냅샷 → JSON 라운드트립 → rehydrate 후에도 재개가 이어지는지 검증
 * (suspension DB 영속 = 서버 재시작 생존의 코어 규약).
 */
class RunStateSnapshotTest {

    // FlowGraph(코틀린 data class) 파싱에 KotlinModule 필요 — 프로덕션 Spring mapper 와 동일 조건
    private val json = JsonService(jacksonObjectMapper())
    private val tokens = TokenResolver(json)
    private val props = ExecutionProperties(null)
    private val executor = FlowExecutor(
        tokens, ExpressionEvaluator(tokens),
        HttpNodeExecutor(RestClient.create(), tokens, json, props),
        json, TransformRegistry(com.flowlink.plugin.PluginsProperties("build/tmp/no-plugins", false)), TcpNodeExecutor(tokens, Mockito.mock(ProtocolResources::class.java))
    )
    private val mapper = jacksonObjectMapper()

    private val graphJson = """
        {"nodes":[
          {"id":"s1","name":"시작","type":"start"},
          {"id":"v1","name":"변수","type":"set","vars":[{"key":"greeting","value":"안녕"},{"key":"amount","value":"1500"}]},
          {"id":"w1","name":"대기","type":"wait","waitTimeoutSec":120},
          {"id":"e1","name":"끝","type":"end"}
        ],"edges":[{"from":"s1","to":"v1"},{"from":"v1","to":"w1"},{"from":"w1","to":"e1"}]}
    """.trimIndent()

    private fun noopRecorder() = NodeRecorder { _, _, _, _, _ -> }

    @Test fun `calculations ignore legacy destinations and use the workflow context in both runtimes`() {
        val graph = json.parseGraph("""{"nodes":[
          {"id":"s","type":"start"},
          {"id":"v","type":"set","executionAgent":"local","agentEnvironment":"missing","agentWorkspaceId":"other-team","agentMock":"missing-mock","agentOutputs":[],"vars":[{"key":"marker","value":"{{MARKER@env}}"},{"key":"amount","value":"{{amount@input}}"},{"key":"credential","value":"{{TOKEN@secret}}","secret":true}]},
          {"id":"if","type":"if","executionAgent":"local","agentEnvironment":"missing","condition":"{{amount@v}} == 17"},
          {"id":"ok","type":"assert","executionAgent":"local","agentMock":"missing-mock","condition":"{{amount@v}} == 17"},
          {"id":"bad","type":"assert","condition":"false"},
          {"id":"end","type":"end"}
        ],"edges":[{"from":"s","to":"v"},{"from":"v","to":"if"},{"from":"if","fromPort":"true","to":"ok"},{"from":"if","fromPort":"false","to":"bad"},{"from":"ok","to":"end"},{"from":"bad","to":"end"}]}""")
        for (owner in listOf("local", "server")) {
            val ctx = ExecutionContext().apply {
                workspaceId = java.util.UUID.randomUUID()
                putOutput("env", mapOf("MARKER" to owner))
                putSeed("input", mapOf("amount" to 17))
                putSeed("secret", mapOf("TOKEN" to "owner-credential"))
            }
            val state = executor.newRun(graph, ctx)
            state.configureAgentRun(com.flowlink.agent.AgentRunOptions(java.util.UUID.randomUUID(), "pc", owner, "dev", ctx.workspaceId.toString(), "workflow-env"))
            val visited = mutableListOf<String>()
            val outcome = executor.execute(state, NodeRecorder { node, _, _, status, _ ->
                if (status == com.flowlink.core.domain.NodeExecutionStatus.SUCCEEDED) visited.add(node.id!!)
                if (node.usesWorkflowContext()) {
                    assertNull(node.executionAgent); assertNull(node.agentEnvironment); assertNull(node.agentMock)
                }
            })
            assertEquals(ExecutionStatus.SUCCEEDED, outcome.status)
            assertNull(outcome.pendingAgent)
            assertEquals(owner, (ctx.raw("v") as Map<*, *>)["marker"])
            assertEquals("owner-credential", (ctx.raw("v") as Map<*, *>)["credential"])
            assertTrue(visited.containsAll(listOf("v", "if", "ok")))
            assertTrue(!visited.contains("bad"))
        }
        assertEquals("missing", graph.nodesOrEmpty().first { it.id == "v" }.agentEnvironment)
    }

    @Test
    fun snapshotJsonRoundTripThenResume() {
        val graph = json.mapper().readValue(graphJson, FlowGraph::class.java)
        val ctx = ExecutionContext().apply { resourceIdentity = com.flowlink.agent.CentralResourceIdentity("https://central.example", "alice") }
        ctx.putSeed("w1", mapOf("url" to "http://cb.example/relay/x/cb/w1"))
        val st = executor.newRun(graph, ctx, "http://cb.example", "run-1")

        val outcome = executor.execute(st, noopRecorder())
        assertEquals(ExecutionStatus.WAITING, outcome.status)
        assertNotNull(outcome.pendingWait)
        assertEquals("w1", outcome.pendingWait!!.nodeId)

        // 스냅샷 → JSON → 복원 (DB 왕복 재현)
        val snap = executor.snapshot(st)
        val roundTripped: RunStateSnapshot = mapper.readValue(mapper.writeValueAsString(snap), RunStateSnapshot::class.java)
        assertEquals(snap.activeIds.toSet(), roundTripped.activeIds.toSet())
        assertEquals(snap.index, roundTripped.index)
        assertEquals(snap.pendingNodeId, roundTripped.pendingNodeId)
        // 삽입 순서 보존 — bare 토큰 nearest-upstream 의미론
        assertEquals(snap.ctxValues.keys.toList(), roundTripped.ctxValues.keys.toList())

        val st2 = executor.rehydrate(graph, roundTripped)
        assertEquals(ctx.resourceIdentity, st2.context().resourceIdentity)
        // 복원된 ctx 에서 상류 출력/시드 조회 가능
        @Suppress("UNCHECKED_CAST")
        val setOut = st2.context().raw("v1") as Map<String, Any?>
        assertEquals("안녕", setOut["greeting"])
        @Suppress("UNCHECKED_CAST")
        val seed = st2.context().raw("w1") as Map<String, Any?>
        assertEquals("http://cb.example/relay/x/cb/w1", seed["url"])

        // 복원 상태에서 콜백 재개 → 완주
        val resumed = executor.resume(
            st2,
            FlowExecutor.ResumeInput(null, null, null, null,
                FlowExecutor.ResumeInput.Callback("POST", "http://cb.example/relay/x/cb/w1", mapOf(), """{"code":"0000"}"""),
                null),
            10, noopRecorder()
        )
        assertEquals(ExecutionStatus.SUCCEEDED, resumed.status)
        @Suppress("UNCHECKED_CAST")
        val waitOut = st2.context().raw("w1") as Map<String, Any?>
        assertEquals("0000", waitOut["code"])
        assertTrue(waitOut.containsKey("url"))
    }

    @Test fun choiceInputsKeepCodesAndRejectInvalidResumeValues() {
        val graph = mapper.readValue("""
            {"nodes":[{"id":"s","type":"start"},{"id":"i","type":"input","waitFields":[
              {"key":"method","type":"select","options":[{"label":"카드","value":"01","selected":true},{"label":"계좌","value":"02"}]},
              {"key":"stage","type":"radio","options":[{"label":"승인"}]},
              {"key":"extra","type":"multiselect","options":[{"label":"포인트","value":"P"},{"label":"쿠폰","value":"C"}]},
              {"key":"otp","type":"string"},
              {"key":"receipt","type":"select","options":[{"label":"발급","value":"Y"}],"required":false}
            ]},{"id":"e","type":"end"}],"edges":[{"from":"s","to":"i"},{"from":"i","to":"e"}]}
        """, FlowGraph::class.java)
        val correct = mapOf("method" to "01", "stage" to "승인", "extra" to listOf("P", "C"), "otp" to "007")
        val withReceipt = correct + ("receipt" to "Y")
        for (answer in listOf(correct, withReceipt, correct + ("receipt" to "INVALID"), correct - "stage",
            correct + ("method" to "카드"), correct + ("stage" to ""),
            correct + ("extra" to "C"), correct + ("extra" to emptyList<String>()),
            correct + ("extra" to listOf("C", "C")), correct + ("extra" to listOf("C", "OTHER")))) {
            val st = executor.newRun(graph, ExecutionContext())
            val waiting = executor.execute(st, noopRecorder())
            val restored = mapper.readValue(mapper.writeValueAsString(waiting.pendingInput), FlowExecutor.PendingInput::class.java)
            val fields = restored.fields
            assertEquals("01", fields[0].options!!.first().value)
            assertTrue(fields[0].options!!.first().selected)
            assertEquals("승인", fields[1].options!!.single().value)
            assertNull(fields[3].options)
            assertEquals(false, fields[4].required)
            val resume = executor.resume(st, FlowExecutor.ResumeInput(null, null, null, null, null, answer), 0, noopRecorder())
            if (answer == correct || answer == withReceipt) {
                assertEquals(ExecutionStatus.SUCCEEDED, resume.status)
                assertEquals(answer, st.context().raw("i"))
            } else assertEquals(ExecutionStatus.FAILED, resume.status)
        }
    }

    @Test fun stepValidationSurvivesSnapshotsAndAppliesOnResume() {
        val graph = mapper.readValue("""
            {"nodes":[{"id":"s","type":"start"},{"id":"amount","type":"input","waitFields":[
              {"key":"won","type":"number","min":1,"max":50000,"integer":true},
              {"key":"memo","type":"string","required":true},
              {"key":"point","type":"number","required":false,"min":0},
              {"key":"legacy","type":"string"}
            ]},{"id":"e","type":"end"}],"edges":[{"from":"s","to":"amount"},{"from":"amount","to":"e"}]}
        """, FlowGraph::class.java)
        val low = mapOf("won" to 1, "memo" to "결제")
        val high = low + mapOf("won" to 50000, "point" to 0)
        for (answer in listOf(low, high, low - "won", low + ("won" to "1"), low + ("won" to 0),
            low + ("won" to 1.5), high + ("won" to 50001), high + ("point" to -1), low - "memo", low + ("memo" to "  "))) {
            val st = executor.newRun(graph, ExecutionContext())
            val waiting = executor.execute(st, noopRecorder())
            val restored = mapper.readValue(mapper.writeValueAsString(waiting.pendingInput), FlowExecutor.PendingInput::class.java)
            assertEquals(1.toBigDecimal(), restored.fields.first().min)
            assertEquals(50000.toBigDecimal(), restored.fields.first().max)
            assertEquals(true, restored.fields.first().integer)
            val outcome = executor.resume(st, FlowExecutor.ResumeInput(null, null, null, null, null, answer), 0, noopRecorder())
            assertEquals(if (answer == low || answer == high) ExecutionStatus.SUCCEEDED else ExecutionStatus.FAILED, outcome.status)
        }
    }

    @Test fun impossibleAmountRangeFailsBeforeAnInputIsRequested() {
        val graph = mapper.readValue("""{"nodes":[{"id":"s","type":"start"},{"id":"i","type":"input",
            "waitFields":[{"key":"amount","type":"number","min":0.1,"max":0.9,"integer":true}]}],
            "edges":[{"from":"s","to":"i"}]}""", FlowGraph::class.java)
        val outcome = executor.execute(executor.newRun(graph, ExecutionContext()), noopRecorder())
        assertEquals(ExecutionStatus.FAILED, outcome.status)
        assertNull(outcome.pendingInput)
    }

    @Test fun invalidChoicesNeverLeaveTheUserWaiting() {
        for (options in listOf("[]", """[{"label":"카드","value":"A"},{"label":"계좌","value":" A "}]""",
            """[{"label":"A","selected":true},{"label":"B","selected":true}]""")) {
            val graph = mapper.readValue("""{"nodes":[{"id":"s","type":"start"},{"id":"i","type":"input",
                "waitFields":[{"key":"method","type":"select","options":$options}]}],
                "edges":[{"from":"s","to":"i"}]}""", FlowGraph::class.java)
            val outcome = executor.execute(executor.newRun(graph, ExecutionContext()), noopRecorder())
            assertEquals(ExecutionStatus.FAILED, outcome.status)
            assertNull(outcome.pendingInput)
        }
    }

    @Test fun ownerCollaborationReferencesFailBeforePopupOrPrompt() {
        for (definition in listOf(
            """{"id":"n","type":"form","formAction":"http://example.test/{{MISSING@env}}"}""",
            """{"id":"n","type":"input","waitMsg":"{{MISSING@env}}"}""")) {
            val graph = mapper.readValue("""{"nodes":[{"id":"s","type":"start"},$definition],"edges":[{"from":"s","to":"n"}]}""", FlowGraph::class.java)
            val outcome = executor.execute(executor.newRun(graph, ExecutionContext(), "http://cb.example", "run"), noopRecorder())
            assertEquals(ExecutionStatus.FAILED, outcome.status)
            assertNull(outcome.pendingForm)
            assertNull(outcome.pendingInput)
        }
    }
    @Test fun inactiveFormRawAndLiteralWaitReplyDoNotRequireResources() {
        val form = mapper.readValue("""{"nodes":[{"id":"s","type":"start"},{"id":"n","type":"form","formAction":"http://example.test/pay","jsonRaw":false,"rawBody":"{{MISSING@env}}","fields":{"body":[]}}],"edges":[{"from":"s","to":"n"}]}""", FlowGraph::class.java)
        val pending = executor.execute(executor.newRun(form, ExecutionContext(), "http://cb.example", "run"), noopRecorder())
        assertNotNull(pending.pendingForm)
        val wait = mapper.readValue("""{"id":"w","type":"wait","callbackRespBody":"{{MISSING@env}}"}""", com.flowlink.core.graph.GraphNode::class.java)
        assertDoesNotThrow { tokens.requireResourceReferences(wait, ExecutionContext()) }
    }
}

package com.flowlink.execution

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.flowlink.common.json.JsonService
import com.flowlink.core.domain.ExecutionStatus
import com.flowlink.core.domain.FlowVersion
import com.flowlink.core.domain.NodeExecutionStatus
import com.flowlink.core.domain.TriggerType
import com.flowlink.definition.PageOutputs
import com.flowlink.execution.dto.ExecutionDetail
import com.flowlink.execution.dto.NodeExecutionView
import com.flowlink.execution.dto.PendingInputRequest
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.time.Instant
import java.util.UUID

class ExecutionPageTest {
    private val mapper = jacksonObjectMapper()
    private val version = FlowVersion.create(UUID.randomUUID(), 3, "승인", """{
        "nodes":[{"id":"s","type":"start","workScreen":{"title":"이전 결제 화면","fields":[],"results":[
          {"label":"주문 번호","node":"pay","key":"data.orderId"},
          {"label":"금액","node":"pay","key":"amount"},
          {"label":"인증","node":"pay","key":"auth"},
          {"label":"기타","node":"pay","key":"extra"},
          {"label":"비공개","node":"pay","key":"[0].auth.token"}
        ]}},{"id":"pay","type":"http","appScheme":{},"agentOutputs":["data.orderId","amount","auth","[0].auth.token"],
          "outputs":[{"key":"auth.token","type":"secret"}]},{"id":"e","type":"end"}],
        "edges":[{"from":"s","to":"pay"},{"from":"pay","to":"e"}]
    }""",null,null)
    private val step = NodeExecutionView(UUID.randomUUID(),"pay","결제","http",1,NodeExecutionStatus.SUCCEEDED,200,10,true,
        "PRIVATE request", "PRIVATE response", mapper.readTree("""[{"data":{"orderId":"DEMO-1048"},"amount":32000,
         "auth":{"token":"PRIVATE"},"extra":"PRIVATE","appScheme":"flowlinkpay://PRIVATE"}]"""))
    private val detail = ExecutionDetail(UUID.randomUUID(),version.flowId,version.id,ExecutionStatus.SUCCEEDED,TriggerType.MANUAL,
        null, Instant.now(), null, null, listOf(step), null, null, null, null)
    private fun summary(ex: ExecutionDetail) = mapper.valueToTree<JsonNode>(executionPage(ex,version,JsonService(mapper)))

    @Test fun onlyRequestedAllowedResultsAreReturnedInSavedOrder() {
        val page = summary(detail)
        assertEquals(3,page["versionNo"].asInt())
        assertEquals("이전 결제 화면",page["title"].asText())
        assertEquals(listOf("주문 번호","금액"),page["results"].map { it.path("label").asText() })
        assertEquals("DEMO-1048",page.at("/results/0/value").asText())
        assertEquals(32000,page.at("/results/1/value").asInt())
        assertFalse(page.toString().contains("PRIVATE"))
        assertFalse(page.has("nodes"))
    }

    @Test fun waitingAndFailuresNeverReportSuccessResults() {
        val waiting = summary(detail.copy(status=ExecutionStatus.WAITING,
            pendingInput=PendingInputRequest("verify","인증","앱을 확인하세요",emptyList())))
        assertEquals("INPUT",waiting["waitingFor"].asText())
        assertEquals("verify",waiting.at("/pendingInput/nodeId").asText())
        assertEquals("pay",waiting.at("/appSchemeNodes/0").asText())
        assertTrue(waiting["results"].isEmpty)
        assertFalse(waiting.toString().contains("PRIVATE"))
        val failed = summary(detail.copy(status=ExecutionStatus.FAILED, nodes=listOf(step.copy(status=NodeExecutionStatus.FAILED,ok=false))))
        assertTrue(failed["results"].isEmpty)
        assertEquals("pay",failed.at("/failedNodes/0").asText())
    }

    @Test fun flatKeysWinOverNestedKeysAndArrayIndexesAreBounded() {
        val data=mapper.readTree("""[{"a.b":1,"a":{"b":2}},{"a":[0,3]}]""")
        assertEquals(1,PageOutputs.value(data,"a.b")!!.asInt())
        assertEquals(3,PageOutputs.value(data,"[1].a[1]")!!.asInt())
        assertNull(PageOutputs.value(data,"[999999999999999999999].a"))
        assertNull(PageOutputs.value(data,"[1].constructor"))
        assertNull(PageOutputs.value(data,"_tcpTransport.ack"))
    }
}

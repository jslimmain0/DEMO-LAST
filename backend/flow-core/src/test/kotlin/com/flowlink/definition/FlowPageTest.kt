package com.flowlink.definition

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.node.ObjectNode
import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.flowlink.common.error.BadRequestException
import com.flowlink.common.json.JsonService
import com.flowlink.core.graph.GraphValidator
import com.flowlink.definition.dto.InputStepRange
import com.flowlink.execution.config.ExecutionProperties
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test

class FlowPageTest {
    private val mapper = jacksonObjectMapper()
    private val pages = FlowPage(JsonService(mapper), GraphValidator(ExecutionProperties(null)))
    private val source = mapper.readTree("""{
      "layoutDirection":"TB","resourceWorkspaceId":"public","metadata":{"source":"original"},
      "nodes":[
        {"id":"s","type":"start","x":120,"y":10},
        {"id":"last","type":"input","name":"승인","waitFields":[{"key":"otp","type":"string"}]},
        {"id":"draft","type":"input","waitFields":[{"key":"unused","type":"string"}]},
        {"id":"pay","type":"http","name":"결제","rawHeaders":"PRIVATE-HEADER","executionAgent":"local",
          "outputs":[{"key":"approvalNo","type":"string"},{"key":"auth.token","type":"secret"}]},
        {"id":"order","type":"input","name":"주문","waitFields":[
          {"id":"field-id","key":"amount","type":"number","label":"금액","extra":true},
          {"key":"memo","type":"string","label":"메모"}]},
        {"id":"end","type":"end"}
      ],"edges":[{"from":"s","to":"order"},{"from":"order","to":"pay"},
        {"from":"pay","to":"last"},{"from":"last","to":"end"}]
    }""")
    private fun prepare(patch: String?, graph: JsonNode = source) =
        pages.prepare(graph, "결제 요청", patch?.let(mapper::readTree), false)

    @Test fun existingNodesSupplyStepsInExecutionOrderWithoutAddingPrompts() {
        val original = source.toString()
        val plan = prepare("{}")
        val preview = mapper.valueToTree<JsonNode>(plan.preview)
        assertEquals(listOf("order", "last"), preview.path("inputs").map { it.path("nodeId").asText() })
        assertEquals(InputStepRange(2,2), plan.preview["inputStepRange"])
        assertTrue(preview.path("fields").isEmpty)
        assertTrue(preview.path("configured").asBoolean())
        assertFalse(preview.toString().contains("PRIVATE-HEADER"))
        assertEquals("결제 요청", plan.graph.at("/nodes/0/workScreen/title").asText())
        assertEquals(plan.graph, prepare("{}", plan.graph).graph)
        assertEquals(listOf("order", "pay", "last"), preview["resultSources"].map { it["nodeId"].asText() })
        val pay = preview["resultSources"][1]
        assertEquals(listOf("approvalNo"), pay["keys"].map { it.asText() })
        assertTrue(pay["supportsAppScheme"].asBoolean())
        assertEquals(original, source.toString())
        assertEquals(source, prepare("""{"remove":true}""", plan.graph).graph)
        assertEquals(false, prepare(null).preview["configured"])
    }

    @Test fun conditionalNameIsShownOnlyUntilThePathsRejoin() {
        val graph = mapper.readTree("""{"nodes":[
          {"id":"s","type":"start"},{"id":"f","type":"if","name":"추가 인증"},
          {"id":"auth","type":"input"},{"id":"receipt","type":"input"},{"id":"e","type":"end"}],
          "edges":[{"from":"s","to":"f"},{"from":"f","to":"auth","fromPort":"true"},
          {"from":"f","to":"receipt","fromPort":"false"},{"from":"auth","to":"receipt"},{"from":"receipt","to":"e"}]}""")
        val preview = mapper.valueToTree<JsonNode>(prepare("{}", graph).preview)
        assertEquals("추가 인증 · 참", preview.at("/inputs/0/branch").asText())
        assertTrue(preview.at("/inputs/1/branch").isNull)
        assertEquals(1,preview.at("/inputStepRange/min").asInt())
        assertEquals(2,preview.at("/inputStepRange/max").asInt())
    }

    @Test fun pageEditsOnlyTouchAddressedFieldsAndDoNotReorderOrRelayout() {
        val plan = prepare("""{"title":"결제","submit":"승인","inputs":[{"nodeId":"order","message":"수단을 선택하세요",
          "fields":[{"key":"amount","integer":true,"min":1,"required":true},
          {"key":"method","label":"결제 수단","type":"radio","options":[{"label":"카드","value":"01","selected":true},{"label":"계좌","value":"02"}]},
          {"key":"benefits","type":"multiselect","options":[{"label":"쿠폰","selected":true},{"label":"포인트","selected":true}]}]}],
          "results":[{"label":"승인 번호","node":"pay","key":"approvalNo"}],
          "appSchemes":[{"nodeId":"pay","responseKey":"appUrl"}]}""")
        val fields = plan.graph.at("/nodes/4/waitFields")
        assertEquals("field-id", fields.at("/0/id").asText())
        assertTrue(fields.at("/0/extra").asBoolean())
        assertEquals("금액", fields.at("/0/label").asText())
        assertEquals(source.at("/nodes/4/waitFields/1"), fields[1])
        assertEquals("01", fields.at("/2/options/0/value").asText())
        assertEquals("Android", mapper.valueToTree<JsonNode>(plan.preview).at("/appSchemes/0/userAgent").asText())
        assertEquals(source.path("metadata"), plan.graph.path("metadata"))
        assertEquals(source.at("/nodes/0/x"), plan.graph.at("/nodes/0/x"))
        assertEquals(source.path("edges"), plan.graph.path("edges"))
        val override = prepare("""{"appSchemes":[{"nodeId":"pay","userAgent":"Payment/1.0"}]}""", plan.graph)
        assertEquals("Payment/1.0", override.graph.at("/nodes/3/appScheme/userAgent").asText())
        assertEquals("appUrl", override.graph.at("/nodes/3/appScheme/responseKey").asText())
        assertEquals(plan.graph, prepare("""{"appSchemes":[{"nodeId":"pay","userAgent":null}]}""", override.graph).graph)
        val disabled = prepare("""{"appSchemes":[{"nodeId":"pay","enabled":false}]}""", override.graph)
        assertFalse(disabled.graph.at("/nodes/3").has("appScheme"))
        assertEquals(1, disabled.graph.at("/nodes/0/workScreen/results").size())
    }

    @Test fun malformedEditsAndSensitiveResultsAreRejectedBeforeSaving() {
        for (edit in listOf(
            """{"inputs":[{"nodeId":"draft"}]}""",
            """{"inputs":[{"nodeId":"pay"}]}""",
            """{"inputs":[{"nodeId":"order","fields":[{"key":"amount","min":1.1,"max":1.8,"integer":true}]}]}""",
            """{"inputs":[{"nodeId":"order","fields":[{"key":"memo","type":"select","options":[]}]}]}""",
            """{"inputs":[{"nodeId":"order","fields":[{"key":"memo","type":"radio","options":[{"label":"A","value":"01"},{"label":"B","value":"01"}]}]}]}""",
            """{"inputs":[{"nodeId":"order","fields":[{"key":"memo","type":"select","options":[{"label":"A","selected":true},{"label":"B","selected":true}]}]}]}""",
            """{"inputs":[{"nodeId":"order","fields":[{"key":"memo","options":[]}]}]}""",
            """{"appSchemes":[{"nodeId":"pay","responseKey":"auth"}]}""",
            """{"appSchemes":[{"nodeId":"pay","userAgent":"Agent\nheader"}]}""",
            """{"appSchemes":[{"nodeId":"order"}]}""",
            """{"results":[{"node":"pay","key":"auth.token.value","label":"승인"}]}""",
            """{"results":[{"node":"pay","key":"[0].auth","label":"승인"}]}""",
            """{"results":[{"node":"pay","key":"a.constructor","label":"승인"}]}""",
            """{"remove":true,"title":"금액"}""",
            """{"remove":"true"}""",
            """{"appSchemes":[{"nodeId":"pay","userAgent":123}]}""",
            """{"fields":[]}"""
        )) assertThrows(BadRequestException::class.java, { prepare(edit) }, edit)
        assertFalse(source.at("/nodes/0").has("workScreen"))
    }

    @Test fun browserAndDisallowedAgentOutputCannotBecomeSchemeOrPageResults() {
        val graph = source.deepCopy<ObjectNode>()
        val pay = graph.at("/nodes/3") as ObjectNode
        pay.put("reqMode", "client")
        assertThrows(BadRequestException::class.java) { prepare("""{"appSchemes":[{"nodeId":"pay"}]}""", graph) }
        pay.remove("reqMode")
        pay.putArray("agentOutputs").add("allowed")
        assertThrows(BadRequestException::class.java) { prepare("""{"appSchemes":[{"nodeId":"pay","responseKey":"appUrl"}]}""", graph) }
        assertThrows(BadRequestException::class.java) { prepare("""{"results":[{"node":"pay","key":"appUrl","label":"결제"}]}""", graph) }
    }

    @Test fun preservesOnlyExistingLegacyKeysInReachableNodes() {
        val graph = source.deepCopy<ObjectNode>()
        (graph.at("/nodes/3") as ObjectNode).put("path", "/pay/{{ orderId@input }}/{{ amount@order }}")
        (graph.at("/nodes/2") as ObjectNode).put("waitMsg", "{{ draftKey@input }}")
        assertEquals(listOf("orderId"), prepare("{}",graph).graph.at("/nodes/0/workScreen/fields").map { it["key"].asText() })
    }
}

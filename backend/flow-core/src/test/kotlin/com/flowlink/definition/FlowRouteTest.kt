package com.flowlink.definition

import com.fasterxml.jackson.databind.ObjectMapper
import com.fasterxml.jackson.databind.node.ObjectNode
import com.flowlink.definition.dto.InputStepRange
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

class FlowRouteTest {
    private val mapper = ObjectMapper()

    @Test fun `conditional verification with a shared final input counts only the branch taken`() {
        val graph = mapper.readTree("""{
          "nodes":[{"id":"s","type":"start"},{"id":"amount","type":"input"},{"id":"f","type":"if"},
            {"id":"verify","type":"input"},{"id":"receipt","type":"input"}],
          "edges":[{"from":"s","to":"amount"},{"from":"amount","to":"f"},
            {"from":"f","fromPort":"true","to":"verify"},{"from":"f","fromPort":"false","to":"receipt"},
            {"from":"verify","to":"receipt"}]
        }""")
        val route = flowRoute(graph, true)
        assertEquals(3, route.inputStepCount)
        assertEquals(InputStepRange(2, 3), route.inputStepRange)
    }

    @Test fun `a missing branch can finish with no input and a switch follows its configured track`() {
        val graph = mapper.readTree("""{
          "nodes":[{"id":"s","type":"start"},{"id":"f","type":"if"},{"id":"i","type":"input"}],
          "edges":[{"from":"s","to":"f"},{"from":"f","fromPort":"true","to":"i"}]
        }""")
        assertEquals(InputStepRange(0, 1), flowRoute(graph, true).inputStepRange)
        val branch = graph.path("nodes").path(1) as ObjectNode
        branch.put("type", "switch").put("switchActive", "true")
        assertEquals(InputStepRange(1, 1), flowRoute(graph, true).inputStepRange)
        branch.put("switchActive", "other")
        assertEquals(InputStepRange(0, 0), flowRoute(graph, true).inputStepRange)
    }

    @Test fun `cycles and parallel outputs do not claim a step range`() {
        for ((from, to) in listOf("a" to "s", "s" to "b")) {
            val graph = mapper.readTree("""{
              "nodes":[{"id":"s","type":"start"},{"id":"a","type":"input"},{"id":"b","type":"input"}],
              "edges":[{"from":"s","to":"a"},{"from":"$from","to":"$to"}]
            }""")
            assertEquals(null, flowRoute(graph, true).inputStepRange)
        }
    }

    @Test fun `workspace default follows runtime and ignores environment source`() {
        val graph = mapper.readTree("""{
          "nodes":[{"id":"s","type":"start","workScreen":{"fields":[{},{}]}},
            {"id":"h","type":"http","reqMode":"server","agentEnvironment":"서버 개발"}],
          "edges":[{"from":"s","to":"h"}]
        }""")
        assertEquals(FlowRoute(listOf("local"), 0, true), flowRoute(graph, true))
        assertEquals(FlowRoute(listOf("server"), 0, true), flowRoute(graph, false))
    }

    @Test fun `includes both branches and legacy browser but counts each step only once`() {
        val graph = mapper.readTree("""{
          "nodes":[{"id":"s","type":"start"},{"id":"i","type":"input"},{"id":"f","type":"if"},
            {"id":"t","type":"tcp","executionAgent":"local"},
            {"id":"h","type":"http","executionAgent":"server"},
            {"id":"b","type":"http","reqMode":"client","executionAgent":"server"},
            {"id":"q","type":"wait","waitFields":[{"key":"amount"}]},
            {"id":"w","type":"wait","waitTimeoutSec":5,"waitFields":[{}]},
            {"id":"p","type":"wait","formAction":"a","waitFields":[{}]}],
          "edges":[{"from":"s","to":"i"},{"from":"i","to":"f"},{"from":"f","to":"t"},
            {"from":"f","to":"h"},{"from":"h","to":"b"},{"from":"t","to":"b"},
            {"from":"b","to":"q"},{"from":"q","to":"w"},{"from":"w","to":"p"},{"from":"p","to":"f"}]
        }""")
        assertEquals(FlowRoute(listOf("local", "server", "browser"), 2, true), flowRoute(graph, true))
        assertEquals(flowRoute(graph, true), flowRoute(graph, false))
    }

    @Test fun `ignores annotations detached nodes dangling edges and empty drafts`() {
        val graph = mapper.readTree("""{
          "nodes":[{"id":"s","type":"start"},{"id":"n","type":"note"},{"id":"g","type":"group"},
            {"id":"x","type":"transform","executionAgent":"server"},{"id":"i","type":"input"},
            {"id":"h","type":"http","executionAgent":"server"}],
          "edges":[{"from":"s","to":"n"},{"from":"n","to":"h"},{"from":"s","to":"g"},
            {"from":"g","to":"i"},{"from":"s","to":"missing"},{"from":"missing","to":"i"},{"from":"s","to":"x"}]
        }""")
        assertEquals(FlowRoute(emptyList(), 0, true), flowRoute(graph, true))
        assertEquals(FlowRoute(emptyList(), 0, false), flowRoute(mapper.readTree("""{"nodes":[{"id":"a","type":"http"}]}"""), true))
        val empty = mapper.readTree("""{"nodes":[{"id":"a","type":"start"},{"id":"b","type":"end"}],"edges":[{"from":"a","to":"b"}]}""")
        assertEquals(FlowRoute(emptyList(), 0, false), flowRoute(empty, true))
    }
}

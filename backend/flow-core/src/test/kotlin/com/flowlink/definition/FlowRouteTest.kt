package com.flowlink.definition

import com.fasterxml.jackson.databind.ObjectMapper
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

class FlowRouteTest {
    private val mapper = ObjectMapper()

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

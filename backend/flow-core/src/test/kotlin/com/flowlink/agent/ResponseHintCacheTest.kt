package com.flowlink.agent

import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.time.Duration
import java.util.UUID

class ResponseHintCacheTest {
    @Test fun scopedAndTemporary() {
        var time = 0L
        val cache = ResponseHintCache { time }
        val id = UUID.randomUUID()
        val hints = ResponseHints(mapOf("amount" to "number"), false)
        cache.put("t1", "kim", id, "pay", hints)
        assertNull(cache.get("t2", "kim", id, "pay"))
        assertNull(cache.get("t1", "lee", id, "pay"))
        assertNull(cache.get("t1", "kim", id, "other"))
        assertNull(cache.get("t1", "kim", UUID.randomUUID(), "pay"))
        assertEquals(hints, cache.get("t1", "kim", id, "pay"))
        time = Duration.ofMinutes(15).toNanos()
        assertNull(cache.get("t1", "kim", id, "pay"))
        repeat(129) { cache.put("t1", "kim", id, "n$it", hints) }
        assertNull(cache.get("t1", "kim", id, "n0"))
        assertEquals(hints, cache.get("t1", "kim", id, "n128"))
    }
}

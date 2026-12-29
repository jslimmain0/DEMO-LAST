package com.flowlink.agent

import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test

class ResponseHintsTest {
    @Test fun pathsAndTypesOnly() {
        val hints = ResponseHints.collect(linkedMapOf(
            "approval" to mapOf("code" to "PAY-1048", "count" to 1),
            "items" to listOf(mapOf("amount" to 32000, "승인" to true)),
            "note" to null, "httpStatus" to 200
        ), emptyList())
        assertEquals(mapOf(
            "approval" to "object", "approval.code" to "string", "approval.count" to "number",
            "items" to "array", "items[0]" to "object", "items[0].amount" to "number",
            "items[0].승인" to "boolean", "note" to "string"
        ), hints.fields)
        assertFalse(hints.limited)
        assertEquals(mapOf("[0]" to "object", "[0].amount" to "number"),
            ResponseHints.collect(listOf(mapOf("amount" to 1)), emptyList()).fields)
    }

    @Test fun flatKeysWinAndSecretOrInvalidPathsAreSkipped() {
        val hints = ResponseHints.collect(linkedMapOf(
            "approval" to mapOf("code" to 12, "legacy.name" to true),
            "approval.code" to "0000", "bad@env" to 1,
            "sensitive" to mapOf("value" to "other"), "long".repeat(80) to 2
        ), listOf("sensitive"))
        assertEquals(mapOf("approval" to "object", "approval.code" to "string"), hints.fields)
        assertTrue(hints.limited)
    }

    @Test fun boundedTraversal() {
        val large = ResponseHints.collect((1..1000).associate { "k$it" to it }, emptyList())
        assertTrue(large.limited)
        assertEquals(256, large.fields.size)
        val deep = ResponseHints.collect((1..1000).fold(1 as Any) { v, _ -> listOf(v) }, emptyList())
        assertTrue(deep.limited)
        assertEquals(10, deep.fields.size)
    }
}

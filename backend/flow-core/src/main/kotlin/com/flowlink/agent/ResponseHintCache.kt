package com.flowlink.agent

import java.time.Duration
import java.util.UUID

/** 원본 실행기에서만 사용하는 짧은 수명의 필드 목록. 작업 결과·체크포인트·DB로 보내지 않는다. */
internal class ResponseHintCache(private val now: () -> Long = System::nanoTime) {
    private data class Key(val tenant: String, val username: String, val executionId: UUID, val nodeId: String)
    private data class Entry(val since: Long, val hints: ResponseHints)
    private val lifetime = Duration.ofMinutes(15).toNanos()
    private val entries = linkedMapOf<Key, Entry>()

    @Synchronized
    fun put(tenant: String, username: String, executionId: UUID, nodeId: String, hints: ResponseHints) {
        val time = now()
        entries.entries.removeIf { time - it.value.since >= lifetime }
        entries[Key(tenant, username, executionId, nodeId)] = Entry(time, hints)
        if (entries.size > 128) entries.remove(entries.keys.first())
    }

    @Synchronized
    fun get(tenant: String, username: String, executionId: UUID, nodeId: String): ResponseHints? {
        val key = Key(tenant, username, executionId, nodeId)
        val entry = entries[key] ?: return null
        if (now() - entry.since < lifetime) return entry.hints
        entries.remove(key)
        return null
    }
}

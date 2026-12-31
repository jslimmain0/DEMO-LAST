package com.flowlink.mcp

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.node.ObjectNode

/** 한 위치·워크스페이스의 폴더만 색인한다. 같은 이름의 하위 폴더는 id나 전체 경로가 필요하다. */
internal class McpFolderIndex(raw: Iterable<JsonNode>) {
    private val byId = raw.associateBy { it.path("id").asText() }
    private val children = byId.values.groupBy { it.get("parentId")?.textValue() }
    private val paths = mutableMapOf<String, String>()
    val rows = byId.values.map { (it.deepCopy<JsonNode>() as ObjectNode).put("path", path(it)) }

    private fun path(row: JsonNode): String {
        val chain = mutableListOf<JsonNode>()
        val seen = mutableSetOf<String>()
        var item: JsonNode? = row
        while (item != null) {
            val id = item.path("id").asText()
            if (id in paths) break
            require(seen.add(id)) { "폴더 경로가 순환합니다." }
            chain.add(item)
            item = byId[item.path("parentId").asText()]
        }
        var prefix = item?.let { paths[it.path("id").asText()] }.orEmpty()
        for (entry in chain.asReversed()) {
            prefix = (if (prefix.isEmpty()) "" else "$prefix/") + entry.path("name").asText()
            paths[entry.path("id").asText()] = prefix
        }
        return prefix
    }

    fun resolve(ref: String): ObjectNode? {
        val value = ref.trim()
        require(value.isNotEmpty()) { "폴더 경로나 id를 지정하세요. 루트는 / 입니다." }
        if (value == "/") return null
        rows.firstOrNull { it.path("id").asText() == value }?.let { return it }
        val matches = if ('/' in value) rows.filter { it.path("path").asText() == value.trim('/') }
            else rows.filter { it.path("name").asText() == value }
        require(matches.size == 1) {
            if (matches.isEmpty()) "폴더 없음: $value"
            else "폴더 이름이 겹칩니다. 전체 경로 또는 id를 지정하세요: ${matches.take(5).joinToString { "/" + it.path("path").asText() }}"
        }
        return matches.single()
    }

    fun selection(ref: String, recursive: Boolean): Set<String?> {
        val id = resolve(ref)?.path("id")?.asText()
        val ids = mutableSetOf(id)
        if (!recursive) return ids
        val queue = ArrayDeque<String?>().apply { add(id) }
        while (queue.isNotEmpty()) {
            for (child in children[queue.removeFirst()].orEmpty()) {
                val childId = child.path("id").asText()
                if (ids.add(childId)) queue.add(childId)
            }
        }
        return ids
    }

    fun withPath(row: JsonNode): ObjectNode {
        val copy = row.deepCopy<JsonNode>() as ObjectNode
        val id = copy.get("folderId")?.textValue()
        return copy.put("folderPath", if (id == null) "/" else paths[id])
    }
}

package com.flowlink.execution.engine

import com.flowlink.core.graph.GraphEdge
import com.flowlink.core.graph.GraphNode
import java.util.ArrayDeque

/** 실행과 입력 페이지 미리보기에서 선행 노드와 합류를 같은 순서로 처리한다. */
fun flowNodeOrder(nodes: List<GraphNode>, edges: List<GraphEdge>): List<String> {
    val indeg = HashMap<String, Int>()
    val adj = HashMap<String, MutableList<String>>()
    nodes.forEach { n ->
        indeg[n.id!!] = 0
        adj[n.id!!] = ArrayList()
    }
    for (e in edges) {
        val from = e.from
        val to = e.to
        if (from != null && to != null && adj.containsKey(from) && indeg.containsKey(to)) {
            adj[from]!!.add(to)
            indeg.merge(to, 1) { a, b -> a + b }
        }
    }
    val queue = ArrayDeque<String>()
    nodes.forEach { n ->
        if (indeg[n.id!!] == 0) {
            queue.add(n.id!!)
        }
    }
    val order = ArrayList<String>()
    val seen = HashSet<String>()
    while (queue.isNotEmpty()) {
        val id = queue.poll()
        if (!seen.add(id)) {
            continue
        }
        order.add(id)
        for (t in adj[id]!!) {
            indeg.merge(t, -1) { a, b -> a + b }
            if (indeg[t]!! <= 0) {
                queue.add(t)
            }
        }
    }
    // 사이클 등으로 남은 노드는 뒤에 덧붙임(프로토타입과 동일)
    nodes.forEach { n ->
        if (!seen.contains(n.id!!)) {
            order.add(n.id!!)
        }
    }
    return order
}

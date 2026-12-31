package com.flowlink.definition

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.node.ArrayNode
import com.fasterxml.jackson.databind.node.JsonNodeFactory
import com.fasterxml.jackson.databind.node.ObjectNode
import com.flowlink.common.error.BadRequestException
import com.flowlink.common.json.JsonService
import com.flowlink.core.graph.*
import com.flowlink.execution.engine.flowNodeOrder
import com.flowlink.execution.engine.startInputKeys

/** 페이지는 별도 정의를 만들지 않고 시작 노드와 실제 입력·요청 노드에 저장한다. */
internal class FlowPage(private val json: JsonService, private val validator: GraphValidator) {
    private val factory = JsonNodeFactory.instance
    private val choices = setOf("select", "radio", "multiselect")
    private val keyPattern = Regex("""[\p{L}\p{N}_.-]{1,100}""")
    private val reserved = setOf("__proto__", "constructor", "prototype")

    data class Plan(val graph: ObjectNode, val preview: Map<String, Any?>)

    fun prepare(source: JsonNode, name: String, patch: JsonNode?, local: Boolean): Plan {
        val graph = source.deepCopy<JsonNode>() as? ObjectNode ?: invalid("워크플로 그래프를 확인하세요.")
        checkPage(graph.path("nodes").isArray && graph.path("edges").isArray, "nodes와 edges 배열이 필요합니다.")
        val nodes = graph.path("nodes").map { it as? ObjectNode ?: invalid("노드 형식을 확인하세요.") }
        val start = nodes.singleOrNull { it.path("type").asText() == "start" }
            ?: invalid("시작 노드 하나가 필요합니다.")
        val reachable = linkedSetOf<String>()
        val route = flowRoute(graph, local) { reachable.add(it.path("id").asText()) }
        val original = json.parseGraph(json.toJson(graph)).nodesOrEmpty().associateBy { it.id }
        if (patch != null) {
            patch.only("title", "description", "submit", "results", "inputs", "appSchemes", "remove")
            checkPage(!patch.has("remove") || patch.path("remove").isBoolean, "페이지 해제 여부는 true 또는 false로 지정하세요.")
            if (patch.path("remove").asBoolean(false)) {
                checkPage(patch.size() == 1, "페이지 해제와 편집은 따로 요청하세요.")
                start.remove("workScreen")
            } else {
                val screen = start.get("workScreen")?.takeUnless { it.isNull }?.let {
                    it as? ObjectNode ?: invalid("저장된 페이지 형식을 확인하세요.")
                } ?: start.putObject("workScreen").apply {
                    put("title", name.trim().take(120))
                    put("submit", "실행")
                    putArray("results")
                    val fields = putArray("fields")
                    // 기존 실행 입력만 보존한다. input 노드의 값은 시작 화면에 중복 등록하지 않는다.
                    reachable.flatMap { original[it]?.startInputKeys().orEmpty() }.distinct().forEach {
                        fields.addObject().put("key", it).put("label", it).put("kind", "text")
                    }
                }
                listOf("title", "description", "submit", "results").forEach { copy(patch, it, screen) }
                val byId = nodes.associateBy { it.path("id").asText() }
                for (change in listOf("inputs", "appSchemes")) {
                    val seen = mutableSetOf<String>()
                    for (item in patch.array(change)) {
                        val id = item.text("nodeId")
                        val node = byId[id] ?: invalid("노드 $id 을 찾지 못했습니다.")
                        checkPage(id in reachable && seen.add(id), "$id 노드의 연결과 중복 지정을 확인하세요.")
                        if (change == "inputs") {
                            checkPage(original[id]?.effectiveType() == NodeType.INPUT, "$id 노드는 입력 단계가 아닙니다.")
                            editInput(node, item)
                        } else {
                            checkPage(original[id]?.effectiveType() == NodeType.HTTP, "$id 노드는 HTTP 요청이 아닙니다.")
                            editScheme(node, item)
                        }
                    }
                }
            }
        }
        // 편집된 원문은 그대로 저장한다. 전송 규칙과 유효성 검사는 실행기와 같은 타입을 사용한다.
        val typed = json.parseGraph(json.toJson(graph))
        validator.validate(typed)
        val active = typed.nodesOrEmpty().filterNot { it.nodeType().isAnnotation() }
        val byId = active.associateBy { it.id }
        val ordered = flowNodeOrder(active, typed.edgesOrEmpty()).filter { it in reachable }.map { byId.getValue(it) }
        val screen = start.get("workScreen")?.takeUnless { it.isNull }
        if (screen != null) validateScreen(screen, byId, reachable)
        val raw = nodes.associateBy { it.path("id").asText() }
        val branches = branchNames(ordered, typed.edgesOrEmpty(), raw)
        val inputs = ordered.filter { it.effectiveType() == NodeType.INPUT }.map { node ->
            val fields = raw.getValue(node.id).array("waitFields")
            validateFields(fields, false, node.name ?: node.id.orEmpty())
            mapOf("nodeId" to node.id, "name" to node.name, "branch" to branches[node.id],
                "message" to node.waitMsg, "fields" to node.waitFields.orEmpty().map(::fieldPreview))
        }
        val schemes = ordered.mapNotNull { node -> node.appScheme?.let { app ->
            mapOf("nodeId" to node.id, "name" to node.name, "responseKey" to app.responseKey,
                "executionAgent" to (node.executionAgent ?: if (local) "local" else "server"),
                "userAgent" to (app.userAgent ?: "Android"))
        } }
        return Plan(graph, mapOf(
            "configured" to (screen != null), "title" to (screen?.path("title")?.asText() ?: name),
            "description" to screen?.get("description"), "submit" to screen?.get("submit"),
            "fields" to (screen?.get("fields") ?: factory.arrayNode()), "results" to (screen?.get("results") ?: factory.arrayNode()),
            "inputs" to inputs, "inputStepRange" to route.inputStepRange, "appSchemes" to schemes,
            "requestAgents" to route.requestAgents,
            "resultSources" to ordered.mapNotNull { node ->
                val keys = PageOutputs.candidates(node)
                val supportsScheme = node.effectiveType() == NodeType.HTTP && !node.reqMode.equals("client", true)
                if (keys.isEmpty() && !supportsScheme) null else mapOf(
                    "nodeId" to node.id, "name" to node.name, "type" to node.type, "keys" to keys,
                    "supportsAppScheme" to supportsScheme
                )
            }
        ))
    }

    private fun branchNames(
        ordered: List<GraphNode>, edges: List<GraphEdge>, raw: Map<String, ObjectNode>
    ): Map<String?, String?> {
        val incoming = edges.groupBy { it.to }
        val branches = mutableMapOf<String?, String?>()
        // 편집기의 inputSteps와 같이 조건을 통과한 경로에만 분기를 표시하고 합류하면 지운다.
        for (node in ordered) {
            val via = incoming[node.id].orEmpty().filter { it.from in branches }.map { edge ->
                val parent = raw.getValue(requireNotNull(edge.from))
                when (parent.path("type").asText()) {
                    "if" -> {
                        val decision = when (edge.fromPort) { "true" -> "참"; "false" -> "거짓"; else -> "분기" }
                        (parent.path("name").asText("").ifBlank { "조건" }) + " · " + decision
                    }
                    "switch" -> parent.path("switchPorts").firstOrNull { it.path("id").asText() == edge.fromPort }
                        ?.path("label")?.asText("")?.takeIf { it.isNotBlank() }
                        ?: parent.path("name").asText("").ifBlank { "분기" }
                    else -> branches[edge.from]
                }
            }
            branches[node.id] = via.distinct().singleOrNull()
        }
        return branches
    }

    /** 편집에 필요한 값만 돌려준다. 새 필드의 임시 id가 미리보기마다 바뀌지 않는다. */
    private fun fieldPreview(field: WaitField): Map<String, Any?> = buildMap {
        put("key", field.key)
        put("label", field.label ?: field.key)
        put("type", field.type ?: "string")
        field.required?.let { put("required", it) }
        field.choices()?.let { put("options", it) }
        if (field.type == "number") {
            field.min?.let { put("min", it) }
            field.max?.let { put("max", it) }
            field.integer?.let { put("integer", it) }
        }
    }

    /** key 단위로 수정해 같은 노드의 다른 항목, 기존 id, 하위 바인딩을 보존한다. */
    private fun editInput(node: ObjectNode, item: JsonNode) {
        item.only("nodeId", "name", "message", "fields")
        if (item.has("name")) node.put("name", item.text("name"))
        if (item.has("message")) {
            checkPage(item.path("message").isTextual, "입력 안내는 문자열로 지정하세요.")
            node.put("waitMsg", item.path("message").asText())
        }
        if (!item.has("fields")) return
        val fields = node.get("waitFields")?.takeUnless { it.isNull }?.let {
            it as? ArrayNode ?: invalid("노드 입력 목록을 확인하세요.")
        } ?: node.putArray("waitFields")
        val keys = mutableSetOf<String>()
        for (edit in item.array("fields")) {
            edit.only("key", "label", "type", "options", "required", "min", "max", "integer")
            val key = edit.text("key")
            checkPage(keys.add(key), "$key 입력을 한 번만 지정하세요.")
            val field = fields.firstOrNull { it.path("key").asText() == key } as? ObjectNode
                ?: fields.addObject().put("id", java.util.UUID.randomUUID().toString()).put("key", key)
                    .put("label", key).put("type", "string")
            edit.fieldNames().forEachRemaining { if (it != "key") copy(edit, it, field) }
            val type = field.path("type").asText("string")
            if (type !in choices) {
                checkPage(!edit.has("options"), "$key 입력의 선택 형식을 지정하세요.")
                field.remove("options")
            }
            if (type != "number") {
                val range = listOf("min", "max", "integer")
                checkPage(range.none(edit::hasNonNull), "$key 입력의 범위는 숫자 형식에서만 지정하세요.")
                field.remove(range)
            }
        }
    }

    private fun editScheme(node: ObjectNode, item: JsonNode) {
        item.only("nodeId", "userAgent", "responseKey", "enabled")
        checkPage(!item.has("enabled") || item.path("enabled").isBoolean, "앱 스킴 사용 여부를 확인하세요.")
        if (!item.path("enabled").asBoolean(true)) {
            checkPage(item.size() == 2, "앱 스킴 해제와 설정은 따로 요청하세요.")
            node.remove("appScheme")
            return
        }
        val scheme = node.get("appScheme") as? ObjectNode ?: node.putObject("appScheme")
        for (key in listOf("userAgent", "responseKey")) {
            checkPage(!item.hasNonNull(key) || item.path(key).isTextual, "$key 설정은 문자열 또는 null로 지정하세요.")
            if (item.path(key).isNull) scheme.remove(key) else copy(item, key, scheme)
        }
    }

    private fun validateScreen(screen: JsonNode, nodes: Map<String?, GraphNode>, reachable: Set<String>) {
        checkPage(screen.text("title").length <= 120 && screen.path("title").asText().length <= 120,
            "페이지 제목을 120자 이내로 입력하세요.")
        for (name in listOf("description", "submit")) {
            checkPage(!screen.hasNonNull(name) || screen.path(name).isTextual, "$name 항목은 문자열이어야 합니다.")
        }
        checkPage(screen.path("fields").isArray && screen.path("fields").size() <= 80, "페이지 입력은 최대 80개입니다.")
        validateFields(screen.path("fields"), true, "페이지")
        val seen = mutableSetOf<Pair<String, String>>()
        for (result in screen.array("results")) {
            val id = result.text("node")
            val key = result.text("key")
            val label = result.text("label")
            val node = nodes[id] ?: invalid("$label 결과의 노드를 찾지 못했습니다.")
            checkPage(id in reachable && node.nodeType() !in setOf(NodeType.START, NodeType.END), "$label 결과에 실행 경로의 노드를 지정하세요.")
            checkPage(key == result.path("key").asText() && PageOutputs.validKey(key), "$label 결과의 경로를 확인하세요.")
            checkPage(seen.add(id to key), "$label 결과의 경로가 중복됩니다.")
            checkPage(PageOutputs.allowed(node, key), "$label 결과는 시크릿이거나 실행기의 허용 목록에 없습니다.")
        }
    }

    private fun validateFields(fields: JsonNode, screen: Boolean, owner: String) {
        val keys = mutableSetOf<String>()
        for (field in fields) {
            val key = field.text("key")
            checkPage(keyPattern.matches(key) && key !in reserved && key == field.path("key").asText() && keys.add(key),
                "$owner 입력 키의 형식과 중복을 확인하세요.")
            if (screen || field.hasNonNull("label")) field.text("label")
            val kind = if (screen) field.text("kind") else field.path("type").asText("string")
            val basic = if (screen) setOf("text", "textarea", "number", "date") else setOf("string", "textarea", "number", "date", "boolean", "json")
            checkPage(kind in basic || kind in choices, "$key 입력 형식을 확인하세요.")
            for (flag in listOf("required", "integer"))
                checkPage(!field.hasNonNull(flag) || field.path(flag).isBoolean, "$key 항목의 $flag 설정을 확인하세요.")
            for (limit in listOf("min", "max"))
                checkPage(!field.hasNonNull(limit) || field.path(limit).isNumber && field.path(limit).asDouble().isFinite(),
                    "$key 입력의 숫자 범위를 확인하세요.")
            val options = if (kind !in choices) null else field.array("options").map { item ->
                if (screen && item.isTextual) WaitField.Option(item.asText())
                else {
                    checkPage((!item.has("value") || item.path("value").isTextual) &&
                        (!item.hasNonNull("selected") || item.path("selected").isBoolean),
                        "$key 선택지는 문자열 코드와 기본 선택 여부를 확인하세요.")
                    WaitField.Option(item.text("label"), item.path("value").asText(""), item.path("selected").asBoolean())
                }
            }
            val checked = WaitField(null, key, null, kind, options, null,
                field.get("min")?.takeIf { it.isNumber }?.decimalValue(),
                field.get("max")?.takeIf { it.isNumber }?.decimalValue(), field.path("integer").asBoolean())
            checkPage(checked.validRange(), "$key 입력의 최솟값과 최댓값을 확인하세요.")
            checked.choices()?.let {
                checkPage(checked.validChoices(it), "$key 선택지의 이름, 중복 코드 또는 기본 선택 개수를 확인하세요.")
            }
        }
    }

    private fun copy(from: JsonNode, key: String, to: ObjectNode) {
        from.get(key)?.let { to.set<JsonNode>(key, it.deepCopy<JsonNode>()) }
    }

    private fun JsonNode.text(key: String): String = get(key)?.textValue()?.trim()?.takeIf(String::isNotEmpty)
        ?: invalid("$key 값을 입력하세요.")

    private fun JsonNode.array(key: String): JsonNode {
        val value = get(key)?.takeUnless { it.isNull } ?: return factory.arrayNode()
        checkPage(value.isArray, "$key 항목은 배열이어야 합니다.")
        return value
    }

    private fun JsonNode.only(vararg allowed: String) {
        checkPage(isObject, "페이지 항목은 JSON 객체여야 합니다.")
        fieldNames().forEachRemaining { checkPage(it in allowed, "지원하지 않는 페이지 속성입니다. $it") }
    }

    private fun checkPage(ok: Boolean, message: String) { if (!ok) invalid(message) }
    private fun invalid(message: String): Nothing = throw BadRequestException(message)
}

package com.flowlink.mcp

import com.fasterxml.jackson.core.type.TypeReference
import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.fasterxml.jackson.databind.node.ObjectNode
import io.modelcontextprotocol.common.McpTransportContext
import io.modelcontextprotocol.json.jackson.JacksonMcpJsonMapper
import io.modelcontextprotocol.json.schema.JsonSchemaValidator
import io.modelcontextprotocol.server.McpStatelessServerFeatures
import io.modelcontextprotocol.spec.McpSchema
import java.time.Duration

/** The REST API remains responsible for authorization, validation and storage. */
class McpTools(private val mapper: ObjectMapper, private val rest: McpRestClient) {
    private val jsonMapper = JacksonMcpJsonMapper(mapper)
    private val validator = JsonSchemaValidator.getDefault()
    private val catalog: List<JsonNode> = javaClass.getResourceAsStream("/flowlink-tools.json")!!.use { mapper.readTree(it).toList() }

    fun specifications(): List<McpStatelessServerFeatures.SyncToolSpecification> = catalog.map { definition ->
        val name = definition.path("name").asText()
        val schema = mapper.convertValue(definition.path("inputSchema"), object : TypeReference<Map<String, Any>>() {})
        val builder = McpSchema.Tool.builder().name(name).title(definition.path("title").asText())
            .description(definition.path("description").asText()).inputSchema(jsonMapper, mapper.writeValueAsString(schema))
        definition.get("annotations")?.let { builder.annotations(mapper.treeToValue(it, McpSchema.ToolAnnotations::class.java)) }
        McpStatelessServerFeatures.SyncToolSpecification(builder.build()) { context, request ->
            try {
                val arguments = request.arguments() ?: emptyMap()
                val validation = validator.validate(schema, arguments)
                require(validation.valid()) { "입력 형식이 올바르지 않습니다: ${validation.errorMessage()}" }
                val args = mapper.valueToTree<ObjectNode>(arguments)
                for (key in listOf("graph", "spec", "bundle", "codec", "protocolSpec")) if (args.path(key).isTextual) {
                    val value = try { mapper.readTree(args.path(key).asText()) } catch (ex: Exception) { throw IllegalArgumentException("$key JSON 파싱 실패: ${ex.message}") }
                    require(value.isObject) { "$key 는 JSON 객체여야 합니다" }
                    args.set<JsonNode>(key, value)
                }
                val initial = context.get("invocation") as McpInvocation
                val scoped = scopeFor(name, args, initial)
                McpSchema.CallToolResult(render(invoke(name, args, scoped)), false)
            } catch (ex: Exception) {
                val hint = when ((ex as? McpApiException)?.status) {
                    401 -> "\n→ Windows FlowLink 앱에서 로그인 상태를 확인하고 MCP 연결 설정을 갱신하세요. IDE에서 다시 로그인할 필요는 없습니다."
                    403 -> "\n→ 이 작업의 권한이나 관리자 승인을 확인하세요. flowlink_status로 상태를 확인할 수 있습니다."
                    else -> ""
                }
                val details = (ex as? McpApiException)?.response?.takeIf { it.has("errors") || it.has("code") }?.let { "\n${render(it)}" }.orEmpty()
                McpSchema.CallToolResult("⚠ ${(ex as? McpApiException)?.let { "HTTP ${it.status}: " } ?: ""}${ex.message ?: "요청 처리 실패"}$details$hint", true)
            }
        }
    }

    internal fun scopeFor(name: String, args: ObjectNode, initial: McpInvocation): McpInvocation {
        val selected = initial.copy(target = args.path("target").asText("server"))
        if (name.startsWith("protocol_") || name.startsWith("plugin_") || name in setOf("secret_list", "transform_preview"))
            return selected.copy(target = "server", workspaceId = "public")
        if (name.startsWith("env_") && selected.target == "server") return selected.copy(workspaceId = "public")
        if (name == "mock_list") return selected.copy(workspaceId = null)
        val unscoped = name in setOf("flowlink_status", "flowlink_update_status", "flowlink_guide", "workspace_list", "http_request")
        return if (!unscoped || args.hasNonNull("workspace")) selected.copy(workspaceId = workspace(selected, args.text("workspace")).path("id").asText()) else selected
    }

    internal fun invoke(name: String, a: ObjectNode, c: McpInvocation): Any? {
        fun api(method: String, path: String, body: Any? = null, query: Map<String, String?> = emptyMap()): JsonNode = rest.api(c, method, path, body?.let { mapper.valueToTree(it) }, query)
        fun get(path: String) = api("GET", path)
        fun id() = enc(a.path("id").asText())
        val pageView = a.path("view").asText() == "page"
        if (pageView && c.target == "local" && name in setOf("flow_get", "execution_get", "flow_run", "execution_resume"))
            requireCapabilities(c, "local", listOf("workflowPage"))
        fun mock() = named(get("/mock-servers"), a.path("slug").asText(), listOf("slug"), "Mock")
        fun mockPath() = "/mock-servers/${mock().path("id").asText()}"
        fun protocol(): JsonNode = named(get("/protocols"), a.text("id") ?: a.text("name") ?: "", listOf("id", "name"), "프로토콜")
        fun script(): JsonNode {
            val ref = a.path("id").asText()
            val hit = named(get("/plugins/scripts"), ref, listOf("id", "pluginId", "name"), "플러그인")
            return get("/plugins/scripts/${hit.path("id").asText()}")
        }
        fun fields(vararg names: String): ObjectNode = mapper.createObjectNode().apply { names.forEach { key -> a.get(key)?.let { set<JsonNode>(key, it) } } }
        fun version(base: String): JsonNode {
            val path = "$base/versions/${a.path("versionNo").asInt()}"
            return when { a.hasNonNull("pinned") -> api("PUT", "$path/pin", fields("pinned")); a.path("restore").asBoolean() -> api("POST", "$path/restore"); else -> get(path) }
        }
        when (name) {
            "flowlink_status" -> {
                val cfg = rest.api(c.copy(target = "server", workspaceId = null), "GET", "/auth/config")
                val mode = cfg.path("mode").asText(if (cfg.path("enabled").asBoolean()) "github" else "none")
                val me = if (mode == "github" && c.authorization != null) rest.api(c.copy(target = "server", workspaceId = null), "GET", "/admin/me") else null
                return mapOf("transport" to "http /mcp (중앙 서버)", "target" to c.target, "auth" to cfg, "account" to me,
                    "capabilities" to mapOf("server" to runtimeCapabilities(c, "server"), "local" to runtimeCapabilities(c, "local")),
                    "안내" to "target은 저장 공간이고 executionAgent는 요청 출발지입니다. 개인 자료는 온라인 Windows 앱에서 해당 요청만 전달합니다. HTTP/TCP는 선택한 에이전트가 실행합니다.")
            }
            "flowlink_update_status" -> return mapOf("release" to rest.api(c.copy(target = "server", workspaceId = null), "GET", "/distribution"),
                "local" to runtimeCapabilities(c, "local"), "안내" to "release는 배포 버전이며 local.installedVersion은 온라인 PC가 직접 보고한 버전입니다. 미연결·unknown을 최신으로 추정하지 않습니다. 설치는 Windows 앱에서 시작하세요.")
            "flowlink_guide" -> {
                val topic = a.path("topic").asText()
                if (topic == "page") return McpPages.GUIDE
                val schemas = rest.api(c.copy(target = "server", workspaceId = null), "GET", "/schemas")
                val selected = if (topic == "all") schemas else schemas.path(if (topic == "nodes") "flow" else topic)
                val layoutGuide = if (topic in setOf("all", "nodes", "flow")) "\n\n${McpGraphLayout.GUIDE}\n\n${McpPages.GUIDE}" else ""
                return render(selected) + layoutGuide + "\n\nMCP는 중앙 서버에만 있습니다. ${McpConfiguration.RESOURCE_GUIDE} ${McpConfiguration.TCP_GUIDE} ${McpConfiguration.AUTHORING_GUIDE} pendingAgent UNKNOWN은 재실행하지 말고 결과를 확인하세요. FORM은 실제 사용자 화면 작업이 필요하며 MCP는 팝업 성공을 가장하지 않습니다."
            }
            "workspace_list" -> return get("/workspaces")
            "workspace_get" -> return mapOf("workspace" to workspace(c, c.workspaceId), "folders" to folders(c), "flows" to get("/flows"), "mocks" to get("/mock-servers"))
            "workspace_export" -> return get("/workspaces/${enc(c.workspaceId!!)}/export")
            "workspace_import" -> return api("POST", "/workspaces/${enc(c.workspaceId!!)}/import", a.path("bundle"))
            "folder_list" -> return folders(c)
            "folder_create" -> return api("POST", "/folders", mapOf("name" to a.path("name").asText(), "parentId" to folder(c, a.text("parent"))?.path("id")?.asText(), "workspaceId" to c.workspaceId))
            "folder_update" -> {
                val f = folder(c, a.path("folder").asText()) ?: error("루트 폴더는 변경할 수 없습니다")
                val path = "/folders/${f.path("id").asText()}"
                if (a.hasNonNull("name")) api("PATCH", path, fields("name"))
                if (a.hasNonNull("parent")) api("PUT", "$path/parent", mapOf("parentId" to folder(c, a.text("parent"))?.path("id")?.asText()))
                return folders(c)
            }
            "folder_delete" -> { val f = folder(c, a.path("folder").asText()) ?: error("루트 폴더는 삭제할 수 없습니다"); api("DELETE", "/folders/${f.path("id").asText()}"); return "삭제됨" }
            "protocol_list" -> return get("/protocols")
            "protocol_get" -> return get("/protocols/${protocol().path("id").asText()}")
            "protocol_upsert" -> {
                val checked = api("POST", "/protocols/validate", fields("spec"))
                if (!checked.path("valid").asBoolean()) throw McpApiException(400, "프로토콜 검증 실패", checked)
                if (a.path("dryRun").asBoolean()) return checked
                val matches = get("/protocols").filter { it.path("name").asText() == a.path("name").asText() }
                require(matches.size <= 1) { "프로토콜 이름이 겹칩니다" }
                return if (matches.isEmpty()) api("POST", "/protocols", fields("name", "spec")) else api("PUT", "/protocols/${matches.first().path("id").asText()}", fields("spec"))
            }
            "protocol_preview" -> {
                require(listOf("spec", "protocolId", "name").count { a.hasNonNull(it) } <= 1) { "spec/protocolId/name 중 하나만 선택하세요" }
                val spec = if (a.hasNonNull("spec")) a.path("spec") else {
                    val p = named(get("/protocols"), a.text("protocolId") ?: a.text("name") ?: "", listOf("id", "name"), "프로토콜")
                    get("/protocols/${p.path("id").asText()}").path("spec")
                }
                return api("POST", "/protocols/preview", fields("key", "values", "environment", "direction", "frameDirection", "action", "phase", "transactionKey", "requestFields", "responseFields", "bytesB64").apply { set<JsonNode>("spec", spec); if (!has("values")) set<JsonNode>("values", mapper.createObjectNode()) })
            }
            "protocol_delete" -> { api("DELETE", "/protocols/${protocol().path("id").asText()}"); return "삭제됨" }
            "mock_list" -> return mockList(c, a)
            "mock_get" -> {
                val detail = get(mockPath())
                return when {
                    detail.hasNonNull("folderId") -> folderIndex(c).withPath(detail)
                    detail.has("folderId") || c.target == "server" -> McpFolderIndex(emptyList()).withPath(detail)
                    else -> detail
                }
            }
            "mock_upsert" -> {
                if (!a.has("spec")) return moveMocks(c, a)
                require(!a.has("slugs")) { "여러 Mock을 이동할 때는 slugs와 folder만 지정하세요." }
                val hasFolder = a.hasNonNull("folder")
                if (hasFolder && c.target == "local") requireCapabilities(c, "local", listOf("mockFolders"))
                val destination = if (hasFolder) folder(c, a.text("folder")) else null
                val matches = get("/mock-servers").filter { it.path("slug").asText() == a.path("slug").asText() }
                require(matches.size <= 1) { "Mock slug가 겹칩니다. workspace를 지정하세요" }
                val previous = matches.singleOrNull()?.let { get("/mock-servers/${it.path("id").asText()}").path("spec") }
                val spec = a.path("spec").deepCopy<JsonNode>() as? ObjectNode ?: error("spec은 JSON 객체여야 합니다")
                for (key in listOf("resourceWorkspaceId", "envSource")) if (!spec.has(key) && previous?.has(key) == true) spec.set<JsonNode>(key, previous.path(key))
                if (previous == null || spec.hasNonNull("envSource")) {
                    if (!spec.has("resourceWorkspaceId")) spec.put("resourceWorkspaceId", "public")
                    if (spec.path("resourceWorkspaceId").asText() == "public" && !spec.hasNonNull("envSource")) spec.put("envSource", c.target)
                }
                spec.text("envSource")?.let { require(it in setOf("local", "server") && (c.target == "local" || it == "server")) { "서버 Mock은 서버 환경만 사용할 수 있습니다. PC Mock은 local/server를 선택하세요" } }
                require(!spec.hasNonNull("resourceIdentity")) { "resourceIdentity는 서버 소유 metadata입니다" }
                val body = fields("name", "slug", "type", "enabled").apply {
                    set<JsonNode>("spec", spec)
                    put("workspaceId", c.workspaceId)
                    if (destination != null) put("folderId", destination.text("id"))
                    else if (hasFolder) put("clearFolder", true)
                }
                val checked = api("POST", "/mock-servers/validate", body)
                if (!checked.path("valid").asBoolean()) throw McpApiException(400, "Mock 검증 실패", checked)
                val result = if (a.path("dryRun").asBoolean()) checked else api("POST", "/mock-servers/upsert", body)
                return if (hasFolder) (result.deepCopy<JsonNode>() as ObjectNode).put("folderPath", destination?.text("path") ?: "/") else result
            }
            "mock_preview" -> return api("POST", "/mock-servers/preview", fields("slug", "spec", "type", "protocolSpec", "environment", "request").apply { put("workspaceId", c.workspaceId) })
            "mock_send" -> {
                val detail = get(mockPath())
                val protocolId = detail.path("spec").path("tcp").path("protocolId").asText()
                var v2 = a.hasNonNull("transactionKey")
                if (protocolId.isNotBlank()) {
                    val p = rest.api(c.copy(target = "server", workspaceId = "public"), "GET", "/protocols")
                        .firstOrNull { it.path("id").asText() == protocolId || it.path("name").asText() == protocolId }
                    v2 = v2 || p?.path("schemaVersion")?.asInt() == 2
                    requireCapabilities(c, c.target, p?.path("requiredCapabilities")?.map { it.asText() }.orEmpty().ifEmpty { if (v2) listOf("transactionFraming") else emptyList() })
                }
                val trialId = java.util.UUID.randomUUID().toString()
                return try { api("POST", "/mock-servers/${detail.path("id").asText()}/tcp-send", fields("key", "values", "transactionKey").apply { put("executionId", trialId) }) }
                catch (ex: McpApiException) { if (ex.status in 400..499 || !v2) throw ex else throw IllegalStateException("전송 결과가 불명확합니다. execution_get(id=$trialId)로 조회하고 자동 재전송하지 마세요.", ex) }
                catch (ex: Exception) { throw IllegalStateException(if (v2) "전송 결과가 불명확합니다. execution_get(id=$trialId)로 조회하고 자동 재전송하지 마세요." else "전송 결과가 불명확합니다. mock_log를 확인하고 자동 재전송하지 마세요.", ex) }
            }
            "mock_tcp_sessions" -> {
                val action = a.path("action").asText("list")
                require(action in setOf("list", "extend")) { "action은 list 또는 extend여야 합니다" }
                if (action == "list") return get("${mockPath()}/tcp-sessions")
                val sessionId = requireNotNull(a.text("sessionId")) { "연장할 sessionId가 필요합니다. 먼저 list로 연결을 조회하세요" }
                require(sessionId.matches(Regex("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))) { "sessionId는 조회 결과의 UUID여야 합니다" }
                val extendMs = if (!a.has("extendMs")) 60000L else {
                    require(a.path("extendMs").isIntegralNumber && a.path("extendMs").canConvertToLong()) { "extendMs는 정수여야 합니다" }
                    a.path("extendMs").asLong()
                }
                require(extendMs in 1000L..3600000L) { "extendMs는 1000~3600000ms여야 합니다" }
                return api("POST", "${mockPath()}/tcp-sessions/$sessionId/extend", mapOf("extendMs" to extendMs))
            }
            "mock_log" -> {
                val m = mock(); val tcp = m.path("kind").asText() == "TCP"
                val logs = get("/mock-servers/${m.path("id").asText()}/${if (tcp) "tcp-log" else "requests"}")
                val rows = if (logs.isArray) logs else logs.path("items")
                return rows.toList().take(a.path("limit").asInt(20)).map { row -> row.deepCopy<JsonNode>().also { if (tcp && !a.path("hex").asBoolean() && it is ObjectNode) it.remove("hex") } }
            }
            "mock_delete" -> { api("DELETE", mockPath()); return "삭제됨: ${a.path("slug").asText()}" }
            "mock_versions" -> return get("${mockPath()}/versions")
            "mock_version" -> return version(mockPath())
            "mock_state" -> return get("${mockPath()}/state")
            "mock_reset" -> { api("POST", "${mockPath()}/reset"); return "초기화됨" }
            "mock_clear_log" -> { val m = mock(); api("DELETE", "/mock-servers/${m.path("id").asText()}/${if (m.path("kind").asText() == "TCP") "tcp-log" else "requests"}"); return "로그 비움" }
            "mock_usages" -> return mapOf("usages" to get("/mock-servers/usages"), "mocks" to get("/mock-servers"))
            "codec_try" -> return api("POST", "${mockPath()}/codec-try", fields("codec", "side", "message", "headers", "contentType", "environment"))
            "flow_list" -> {
                val list = get("/flows")
                val fs = folderIndex(c)
                val selected = a.text("folder")?.let { fs.selection(it, a.path("recursive").asBoolean()) }
                return list.filter { selected == null || it.text("folderId") in selected }.map(fs::withPath)
            }
            "flow_get" -> return get("/flows/${id()}" + if (pageView) "/page" else "")
            "flow_upsert" -> {
                var flowId = a.text("id")
                val graph = McpGraphLayout.forSave(a.path("graph"), flowId == null, a.text("layout")).deepCopy<JsonNode>() as? ObjectNode ?: error("graph는 JSON 객체여야 합니다")
                // 새 워크플로 행을 만들기 전에 확인한다. 이전 버전에 있던 입력은 재작성하지 않는다.
                val author = a.hasNonNull("page") || a.hasNonNull("expectedVersion") || a.has("dryRun") || McpPages.needsAuthoring(graph)
                val inputKeys = McpRunInputs.keys(graph) + McpRunInputs.pageKeys(a.path("page"))
                val detail = if (flowId != null && (author || inputKeys.isNotEmpty() || !graph.has("resourceWorkspaceId")))
                    get("/flows/${enc(flowId)}") else null
                val previous = detail?.path("graph")
                McpRunInputs.checkSave(inputKeys, previous)
                McpRunInputs.checkPageFields(graph, previous)
                if (!graph.has("resourceWorkspaceId")) {
                    if (flowId == null) graph.put("resourceWorkspaceId", "public")
                    else previous?.get("resourceWorkspaceId")?.let { graph.set<JsonNode>("resourceWorkspaceId", it) }
                }
                if (author) return authorFlow(c, a, graph, detail)
                if (flowId == null) {
                    require(!a.text("name").isNullOrBlank()) { "name 또는 id가 필요합니다" }
                    flowId = api("POST", "/flows", mapOf("name" to a.text("name"), "folderId" to folder(c, a.text("folder"))?.text("id"), "workspaceId" to c.workspaceId)).path("id").asText()
                }
                val saved = api("POST", "/flows/${enc(requireNotNull(flowId))}/versions", mapOf("graph" to graph, "note" to (a.text("note") ?: "mcp"), "pinned" to false))
                return mapOf("flowId" to flowId, "version" to saved, "target" to c.target, "workspace" to c.workspaceId)
            }
            "flow_update" -> {
                val path = "/flows/${id()}"
                if (a.hasNonNull("page")) {
                    require(listOf("name", "description", "folder", "graph").none(a::has)) {
                        "페이지 편집과 워크플로 이름·설명·폴더·그래프 변경은 따로 요청하세요."
                    }
                    val incoming = McpRunInputs.pageKeys(a.path("page"))
                    val detail = if (incoming.isEmpty()) null else get(path)
                    McpRunInputs.checkSave(incoming, detail?.path("graph"))
                    return authorFlow(c, a, null, detail)
                }
                require(listOf("dryRun", "expectedVersion", "page", "note").none(a::has)) { "페이지 편집은 page에 변경할 항목을 지정하세요." }
                val detail = get(path)
                if (a.hasNonNull("name") || a.hasNonNull("description")) api("PATCH", path, fields("name", "description"))
                if (a.hasNonNull("folder")) api("PUT", "$path/folder", mapOf("folderId" to folder(c.copy(workspaceId = detail.path("workspaceId").asText("public")), a.text("folder"))?.text("id")))
                return get(path)
            }
            "flow_delete" -> { api("DELETE", "/flows/${id()}"); return "삭제됨" }
            "flow_versions" -> return get("/flows/${id()}/versions")
            "flow_version" -> return version("/flows/${id()}")
            "flow_run", "node_run" -> {
                val flowId = if (name == "node_run") a.path("flowId").asText() else a.path("id").asText()
                val body = fields("input", "envName", "upstream", "envSource")
                if (name == "node_run") body.put("onlyNodeId", a.path("nodeId").asText())
                val started = startRun(c, flowId, body, pageView)
                return waitDone(c, started, a.path("timeoutSec").asInt(120), pageView)
            }
            "execution_get" -> {
                require(!pageView || !a.path("full").asBoolean()) { "페이지 요약과 전체 로그를 따로 조회하세요." }
                return if (pageView) executionPage(c, a.path("id").asText())
                else executionOutput(get("/executions/${id()}"), a.path("full").asBoolean())
            }
            "execution_list" -> return api("GET", "/executions", query = mapOf("flowId" to a.text("flowId"), "status" to a.text("status"), "limit" to a.path("limit").asInt(20).toString()))
            "execution_resume" -> {
                val ex = get("/executions/${id()}")
                fun current(): Any = if (pageView) executionPage(c, a.path("id").asText()) else executionOutput(ex, false)
                val pending = listOf("pendingAgent", "pendingInput", "pendingForm", "pendingClient", "pendingWait").firstNotNullOfOrNull { ex.get(it)?.takeUnless(JsonNode::isNull) }
                    ?: return current()
                require(!a.hasNonNull("nodeId") || a.text("nodeId") == pending.text("nodeId")) {
                    "대기 단계가 바뀌었습니다. execution_get에서 현재 nodeId를 확인하세요."
                }
                require(!a.hasNonNull("values") || ex.hasNonNull("pendingInput") && !a.path("abort").asBoolean()) {
                    "values는 사용자 입력 대기 중에만 제출할 수 있습니다."
                }
                val body = mapper.createObjectNode().put("nodeId", pending.path("nodeId").asText())
                when {
                    a.path("abort").asBoolean() -> { body.put("aborted", true); body.put("error", "MCP에서 중단") }
                    ex.hasNonNull("pendingAgent") || ex.hasNonNull("pendingWait") -> return current()
                    ex.hasNonNull("pendingInput") -> body.set<JsonNode>("formValues", McpInputAnswers.checked(pending, a.get("values")))
                    ex.hasNonNull("pendingForm") -> return current()
                    else -> {
                        val response = httpRequest(c, pending.deepCopy<ObjectNode>().apply { put("executionAgent", "local") })
                        listOf("status", "body", "error").forEach { key -> response.get(key)?.let { body.set<JsonNode>(key, it) } }
                    }
                }
                return waitDone(c, api("POST", "/executions/${id()}/resume", body), a.path("timeoutSec").asInt(120), pageView)
            }
            "execution_rerun" -> {
                val ex = get("/executions/${id()}")
                val graph = runGraph(c, ex.path("flowId").asText(), ex.text("flowVersionId"))
                val localNeeded = c.target == "server" && needsPc(graph, conservativePublic = true)
                val started = rest.api(c, "POST", "/executions/${id()}/rerun", viaPc = c.target == "local" || localNeeded, remoteOnPc = localNeeded)
                return waitDone(c, started, a.path("timeoutSec").asInt(120))
            }
            "suite_run" -> {
                var flowIds = a.path("flowIds").map(JsonNode::asText)
                if (flowIds.isEmpty()) {
                    val selectedFolder = folder(c, a.text("folder")) ?: error("folder 또는 flowIds가 필요합니다")
                    flowIds = get("/flows").filter { it.path("folderId").asText() == selectedFolder.path("id").asText() }.map { it.path("id").asText() }
                }
                require(flowIds.isNotEmpty()) { "실행할 워크플로가 없습니다" }
                val deadline = System.nanoTime() + Duration.ofSeconds(a.path("timeoutSec").asLong(180)).toNanos()
                // Each flow is submitted once; mixed PC/server flows use the same device journal as the UI.
                val started = flowIds.map { flowId -> flowId to runCatching { startRun(c, flowId, fields("input", "envName", "envSource")) } }
                return started.map { (flowId, result) -> result.fold({ waitDone(c, it, ((deadline - System.nanoTime()) / 1_000_000_000).toInt().coerceAtLeast(0)) }, { mapOf("flowId" to flowId, "error" to it.message, "안내" to "접수 결과가 불명확하면 재실행하지 마세요") }) }
            }
            "env_list" -> return get("/environments")
            "env_put" -> return api("PUT", "/environments/${enc(a.path("name").asText())}", fields("vars"))
            "env_rename" -> return api("POST", "/environments/${enc(a.path("name").asText())}/rename", fields("to"))
            "env_delete" -> { api("DELETE", "/environments/${enc(a.path("name").asText())}"); return "삭제됨" }
            "flow_run_input" -> return if (a.hasNonNull("vars")) api("PUT", "/flows/${id()}/run-input", fields("vars")) else get("/flows/${id()}/run-input")
            "secret_list" -> return get("/secrets").map { mapOf("name" to it.path("name").asText(), "environment" to it.path("environment").asText("*")) }
            "plugin_list" -> return mapOf("transforms" to get("/transforms"), "codecs" to get("/codecs"))
            "transform_preview" -> return api("POST", "/transforms/${id()}/preview", fields("inputs", "config", "environment").apply { if (!has("inputs")) set<JsonNode>("inputs", mapper.createObjectNode()); if (!has("config")) set<JsonNode>("config", mapper.createObjectNode()) })
            "plugin_script_list" -> return api("GET", "/plugins/scripts", query = mapOf("status" to a.text("status")))
            "plugin_script_get" -> return script()
            "plugin_script_try" -> return api("POST", "/plugins/scripts/try", fields("source", "inputs", "config", "value", "fn", "direction", "message", "bytesB64", "environment"))
            "plugin_script_upsert" -> return if (a.hasNonNull("id")) api("PUT", "/plugins/scripts/${script().path("id").asText()}", fields("name", "source")) else api("POST", "/plugins/scripts", fields("name", "source"))
            "plugin_script_submit" -> return api("POST", "/plugins/scripts/${script().path("id").asText()}/${if (a.path("action").asText() == "withdraw") "withdraw" else "submit"}")
            "plugin_script_wait" -> {
                var current = script()
                val deadline = System.nanoTime() + Duration.ofSeconds(a.path("timeoutSec").asLong(45)).toNanos()
                while (current.path("status").asText() == "PENDING" && System.nanoTime() < deadline) { Thread.sleep(3000); current = get("/plugins/scripts/${current.path("id").asText()}") }
                return current
            }
            "http_request" -> return httpRequest(c, a)
            else -> error("알 수 없는 도구: $name")
        }
    }

    private fun httpRequest(c: McpInvocation, args: ObjectNode): JsonNode {
        val location = args.path("executionAgent").asText("server")
        require(location in setOf("local", "server")) { "executionAgent는 local 또는 server여야 합니다" }
        val body = mapper.createObjectNode().put("executionAgent", location)
        listOf("method", "url", "headers", "body", "timeoutSec").forEach { key -> args.get(key)?.let { body.set<JsonNode>(key, it) } }
        if (!body.has("method")) body.put("method", "GET")
        if (body.hasNonNull("body") && !body.path("body").isTextual) {
            body.put("body", mapper.writeValueAsString(body.path("body")))
            val headers = body.get("headers") as? ObjectNode ?: mapper.createObjectNode().also { body.set<JsonNode>("headers", it) }
            if (headers.fieldNames().asSequence().none { it.equals("Content-Type", true) }) headers.put("Content-Type", "application/json")
        }
        // Deliberately no direct HTTP to the supplied URL and no bearer injection into target headers.
        return rest.api(c.copy(target = location, workspaceId = if (location == c.target) c.workspaceId else null), "POST", "/agent/http-request", body)
    }

    private fun authorFlow(c: McpInvocation, args: ObjectNode, graph: ObjectNode?, detail: JsonNode?): JsonNode {
        if (c.target == "local") requireCapabilities(c, "local", listOf("workflowPage"))
        val body = mapper.createObjectNode().put("workspaceId", c.workspaceId)
            .put("note", args.text("note") ?: "mcp").put("dryRun", args.path("dryRun").asBoolean())
        if (args.hasNonNull("id")) {
            body.put("id", args.text("id"))
            (args.get("expectedVersion") ?: detail?.get("currentVersion"))?.let { body.set<JsonNode>("expectedVersion", it) }
        } else {
            require(graph != null && !args.text("name").isNullOrBlank()) { "새 워크플로에는 name과 graph가 필요합니다." }
            require(!args.hasNonNull("expectedVersion")) { "expectedVersion은 기존 워크플로에만 사용하세요." }
            body.put("name", args.text("name"))
            folder(c, args.text("folder"))?.let { body.put("folderId", it.text("id")) }
        }
        if (graph != null) body.set<JsonNode>("graph", graph)
        args.get("page")?.let { body.set<JsonNode>("page", it) }
        val result = rest.api(c, "POST", "/flows/author", body)
        return (result.deepCopy<JsonNode>() as ObjectNode).put("target", c.target).put("workspace", c.workspaceId)
    }

    private fun runtimeCapabilities(c: McpInvocation, target: String): JsonNode = try {
        val result = rest.api(c.copy(target = target, workspaceId = null), "GET", "/runtime/capabilities").deepCopy<ObjectNode>()
        val features = result["features"] as? ObjectNode ?: result.putObject("features")
        for (key in pageFeatures) if (!features.hasNonNull(key)) features.put(key, "unknown")
        result
    } catch (e: Exception) {
        mapper.valueToTree(mapOf("available" to false, "installedVersion" to null, "schemaVersions" to emptyList<Int>(),
            "features" to (listOf("transactionFraming", "transactionAck", "ackLengthOnly", "ackMessageTemplates",
                "ackFieldValidation", "binaryIntegers", "mockPreview") + pageFeatures).associateWith { "unknown" },
            "code" to if ((e as? McpApiException)?.status == 503) "LOCAL_AGENT_OFFLINE" else "CAPABILITY_UNKNOWN", "checkedAt" to java.time.Instant.now().toString()))
    }

    private fun requireCapabilities(c: McpInvocation, target: String, required: List<String>) {
        if (required.isEmpty()) return
        val reported = runtimeCapabilities(c, target)
        for (feature in required) {
            val state = reported.path("features").path(feature).asText("unknown")
            require(state == "supported") { "${if (state == "unsupported") "UNSUPPORTED_CAPABILITY" else "CAPABILITY_UNKNOWN"}: $target 실행기의 $feature 지원을 확인하세요. ${if (target == "local") "Windows 앱의 연결과 업데이트를 확인하세요. " else ""}요청은 전송하지 않았습니다." }
        }
    }

    private fun startRun(c: McpInvocation, flowId: String, body: ObjectNode, pageView: Boolean = false): JsonNode {
        val graph = runGraph(c, flowId, run = body)
        val tcpNodes = graph.nodes.filter { it.path("type").asText().equals("tcp", true) }
        if (tcpNodes.isNotEmpty() && graph.publicResources) {
            val protocols = rest.api(c.copy(target = "server", workspaceId = "public"), "GET", "/protocols")
            for (node in tcpNodes) {
                val reference = node.path("protocolId").asText()
                val protocol = protocols.firstOrNull { it.path("id").asText() == reference || it.path("name").asText() == reference }
                requireCapabilities(c, node.path("executionAgent").asText(c.target), protocol?.path("requiredCapabilities")?.map { it.asText() }.orEmpty())
            }
        }
        if (body.hasNonNull("envSource") || graph.publicResources) {
            val source = body.text("envSource") ?: c.target
            require(source in setOf("local", "server")) { "envSource는 local 또는 server여야 합니다" }
            body.put("envSource", source); body.put("resourceWorkspaceId", "public")
            val environment = body.text("envName").orEmpty()
            val vars = if (environment.isBlank()) mapper.createObjectNode() else {
                val selected = if (source == "server") c.copy(target = "server", workspaceId = "public") else {
                    val local = c.copy(target = "local", workspaceId = null)
                    local.copy(workspaceId = workspace(local, null).path("id").asText())
                }
                val list = rest.api(selected, "GET", "/environments")
                val matches = list.filter { it.path("name").asText() == environment }
                require(matches.size == 1 && matches.single().path("vars").isObject) { "선택한 ${if (source == "local") "PC" else "서버 공통"} 환경이 없습니다: $environment" }
                matches.single().path("vars").deepCopy<JsonNode>()
            }
            body.set<JsonNode>("env", vars)
        }
        val pc = c.target == "server" && (body.text("envSource") == "local" || needsPc(graph, pageView = pageView))
        return rest.api(c, "POST", "/flows/${enc(flowId)}/runs", body, viaPc = c.target == "local" || pc, remoteOnPc = pc)
    }

    private data class RunGraph(val nodes: List<JsonNode>, val publicResources: Boolean)

    private fun runGraph(c: McpInvocation, flowId: String, versionId: String? = null, run: ObjectNode? = null): RunGraph {
        val graph = if (versionId != null) {
            val versions = rest.api(c, "GET", "/flows/${enc(flowId)}/versions")
            val version = versions.firstOrNull { it.path("id").asText() == versionId }
                ?: error("원본 실행 버전을 확인하지 못했습니다. 다시 실행하지 않습니다")
            rest.api(c, "GET", "/flows/${enc(flowId)}/versions/${version.path("versionNo").asInt()}")
        } else {
            val detail = rest.api(c, "GET", "/flows/${enc(flowId)}")
            // 검증 중에 수정된 워크플로가 다른 요청을 보내지 않도록 같은 버전을 실행한다.
            detail.get("currentVersion")?.takeIf { it.isIntegralNumber }?.let { run?.put("versionNo", it.asInt()) }
            detail.path("graph")
        }
        val nodes = McpPages.runNodes(graph, run?.text("onlyNodeId"))
        McpPages.requiredForRun(nodes, c.target).forEach { (host, features) ->
            requireCapabilities(c, host, features.toList())
        }
        return RunGraph(nodes, graph.path("resourceWorkspaceId").asText() == "public")
    }

    private fun needsPc(graph: RunGraph, conservativePublic: Boolean = false, pageView: Boolean = false): Boolean {
        if (conservativePublic && graph.publicResources) return true
        return graph.nodes.any {
            val type = it.path("type").asText().lowercase()
            // 페이지 입력은 서버가 대기하고 execution_resume으로 받는다. 브라우저·폼·PC 연결은 계속 PC를 거친다.
            type == "form" || (type == "input" && !pageView) || type in setOf("http", "tcp") &&
                (it.path("executionAgent").asText() == "local" || type == "http" && it.path("reqMode").asText() == "client")
        }
    }

    private fun moveMocks(c: McpInvocation, a: ObjectNode): Any {
        val ref = requireNotNull(a.text("folder")) { "이동할 폴더를 지정하세요. 루트는 / 입니다." }
        require(listOf("name", "type", "enabled").none(a::has)) { "Mock 폴더 이동과 설정 변경은 따로 요청하세요." }
        require(a.hasNonNull("slug") xor a.hasNonNull("slugs")) { "slug 또는 slugs 중 하나를 지정하세요." }
        val slugs = a.text("slug")?.let(::listOf) ?: a.path("slugs").map { it.asText() }
        require(slugs.isNotEmpty() && slugs.none { it.isBlank() } && slugs.size == slugs.distinct().size) {
            "이동할 Mock의 slug를 중복 없이 지정하세요."
        }
        if (c.target == "local") requireCapabilities(c, "local", listOf("mockFolders"))
        val fs = folderIndex(c)
        val dest = fs.resolve(ref)
        val id = dest?.text("id")
        val list = rest.api(c, "GET", "/mock-servers").groupBy { it.text("slug") }
        val selected = slugs.map { slug ->
            requireNotNull(list[slug]?.singleOrNull()) { "현재 공간에서 Mock을 확인하세요: $slug" }
        }
        val changed = selected.filter { it.text("folderId") != id }
        val dryRun = a.path("dryRun").asBoolean()
        if (changed.isNotEmpty() && !dryRun) {
            val body = mapper.createObjectNode().put("folderId", id)
            body.set<JsonNode>("ids", mapper.valueToTree(changed.map { requireNotNull(it.text("id")) }))
            rest.api(c, "PUT", "/folders/mock-servers", body)
        }
        return mapOf("target" to c.target, "workspace" to c.workspaceId, "folderId" to id,
            "folderPath" to (dest?.text("path") ?: "/"), "slugs" to slugs, "dryRun" to dryRun,
            "changed" to changed.map { it.text("slug") }, "moved" to if (dryRun) 0 else changed.size)
    }

    private fun mockList(c: McpInvocation, a: ObjectNode): Any {
        val folder = a.text("folder")
        val selectedWorkspace = a.text("workspace")
        require(folder != null || !a.path("recursive").asBoolean()) { "하위 폴더까지 조회하려면 folder를 지정하세요." }
        val mocks = mutableListOf<JsonNode>()
        val sources = mutableListOf<Map<String, Any?>>()
        for (target in if (folder != null) listOf(c.target) else listOf("server", "local")) {
            try {
                val context = c.copy(target = target, workspaceId = null)
                val reference = if (target == c.target) selectedWorkspace else null
                val id = if (target == "server" && reference.isNullOrBlank()) "public" else workspace(context, reference).path("id").asText()
                val scoped = context.copy(workspaceId = id)
                if (folder != null && target == "local") requireCapabilities(scoped, "local", listOf("mockFolders"))
                val fleet = rest.api(scoped, "GET", "/mock-servers/fleet")
                val rows = fleet.path("servers").filter { it.path("workspaceId").asText("public") == id }
                val fs = if (folder != null || rows.any { it.hasNonNull("folderId") }) folderIndex(scoped) else McpFolderIndex(emptyList())
                val selected = folder?.let { fs.selection(it, a.path("recursive").asBoolean()) }
                mocks += rows.filter { selected == null || it.text("folderId") in selected }.map { row ->
                    val result = if (target == "local" && folder == null && !row.has("folderId")) row.deepCopy<ObjectNode>() else fs.withPath(row)
                    result.put("target", target)
                }
                sources += mapOf("target" to target, "workspaceId" to id, "available" to true)
            } catch (error: Exception) {
                if (folder != null) throw error
                sources += mapOf("target" to target, "available" to false, "httpStatus" to (error as? McpApiException)?.status,
                    "안내" to if (target == "local") "온라인 Windows 앱의 연결·개인 공간을 확인하세요" else "서버 목록을 읽지 못했습니다")
            }
        }
        require(sources.any { it["available"] == true }) { "서버와 PC Mock 목록을 모두 읽지 못했습니다. 연결과 권한을 확인하세요" }
        return mapOf("mocks" to mocks, "sources" to sources)
    }

    private fun executionPage(c: McpInvocation, id: String): Any {
        val page = rest.api(c, "GET", "/executions/${enc(id)}/page")
        val hint = when (page.path("waitingFor").asText()) {
            "UNKNOWN" -> "실행 결과가 불명확합니다. 자동 재실행하지 마세요."
            "INPUT" -> "현재 단계의 값만 확인하고 execution_resume에 nodeId, values, view=page를 보내세요."
            "FORM", "CLIENT" -> "실행 화면에서 실제로 처리하세요."
            "WAIT", "AGENT" -> "처리 중입니다. execution_get(view=page)로 다시 확인하세요."
            else -> when (page.path("status").asText()) {
                "SUCCEEDED" -> "페이지에 지정한 결과는 results에서 확인하세요."
                "FAILED", "CANCELLED" -> "실행이 종료됐습니다. 필요하면 execution_get에서 상세 기록을 확인하세요."
                else -> "진행 상태는 execution_get(view=page)로 확인하세요."
            }
        }
        return mapOf("execution" to page, "안내" to if (page.path("appSchemeNodes").size() > 0 && page.hasNonNull("pendingInput"))
            "앱 연결 QR과 승인 여부를 실행 화면에서 확인하세요. $hint" else hint)
    }

    private fun waitDone(c: McpInvocation, started: JsonNode, seconds: Int, pageView: Boolean = false): Any {
        var ex = started
        val id = ex.path("id").asText()
        val deadline = System.nanoTime() + Duration.ofSeconds(seconds.toLong()).toNanos()
        while (isPending(ex) && System.nanoTime() < deadline) {
            Thread.sleep(500)
            ex = try { rest.api(c, "GET", "/executions/${enc(id)}") }
            catch (error: Exception) { return mapOf("executionId" to id, "안내" to "실행은 계속될 수 있습니다. 재실행하지 말고 execution_get으로 확인하세요", "조회 오류" to error.message) }
        }
        if (!pageView) return executionOutput(ex, false)
        // 실행은 이미 접수됐다. 요약 조회 실패가 재실행이나 원문 로그 노출로 이어지지 않게 한다.
        return try { executionPage(c, id) } catch (e: Exception) {
            mapOf("executionId" to id, "status" to ex.path("status").asText(),
                "안내" to "페이지 요약을 읽지 못했습니다. 재실행하지 말고 execution_get(view=page)로 확인하세요.")
        }
    }

    private fun executionOutput(ex: JsonNode, full: Boolean): Any = mapOf("execution" to (if (full) ex else ex.deepCopy<JsonNode>().apply {
        path("nodes").forEach { row -> if (row is ObjectNode) listOf("request", "response", "requestText", "responseText", "output").forEach { key ->
            row.get(key)?.let { value ->
                val text = if (value.isTextual) value.asText() else mapper.writeValueAsString(value)
                if (text.length > 2000) row.put(key, text.take(2000) + "… (전체 값은 execution_get full=true)")
            }
        } }
    }), "안내" to when {
        ex.path("pendingAgent").path("status").asText() == "UNKNOWN" -> "결과가 불명확합니다. 자동 재실행하지 마세요."
        ex.hasNonNull("pendingForm") -> "Windows 앱 화면에서 실제 폼 제출이 필요합니다."
        ex.hasNonNull("pendingInput") -> "현재 입력 단계의 답을 확인한 뒤 execution_resume에 nodeId와 values를 전달하세요. 선택은 문자열 코드, 복수 선택은 코드 배열입니다. 다음 단계의 값은 미리 보내지 마세요."
        ex.hasNonNull("pendingClient") -> "PC 브라우저 호출 대기입니다. execution_resume은 온라인 PC 에이전트에 호출을 위임합니다."
        isPending(ex) -> "진행 중입니다. execution_get으로 확인하세요."
        else -> "상태와 노드별 요청/응답을 확인하세요."
    }, "full" to full)

    private fun workspace(c: McpInvocation, reference: String?): JsonNode {
        val list = rest.api(c.copy(workspaceId = null), "GET", "/workspaces")
        val ref = reference.orEmpty().trim()
        if (ref.isEmpty() || c.target == "local" && ref in setOf("local", "개인")) return list.firstOrNull { it.path("kind").asText() == if (c.target == "local") "PERSONAL" else "PUBLIC" } ?: error("기본 워크스페이스가 없습니다")
        list.firstOrNull { it.path("id").asText() == ref }?.let { return it }
        return named(list, ref, listOf("name"), "워크스페이스", ignoreCase = true)
    }

    private fun folderIndex(c: McpInvocation) = McpFolderIndex(rest.api(c, "GET", "/folders"))
    private fun folders(c: McpInvocation): List<JsonNode> = folderIndex(c).rows

    private fun folder(c: McpInvocation, ref: String?): JsonNode? {
        if (ref == null || ref == "/") return null
        return folderIndex(c).resolve(ref)
    }

    private fun named(list: JsonNode, ref: String, keys: List<String>, label: String, ignoreCase: Boolean = false): JsonNode {
        val matches = list.filter { item -> keys.any { item.path(it).asText().equals(ref, ignoreCase) } }
        require(ref.isNotBlank() && matches.size == 1) { if (matches.size > 1) "$label 이름이 겹칩니다. id를 지정하세요" else "$label 없음: $ref" }
        return matches.single()
    }

    private fun render(value: Any?): String = if (value is String) value else mapper.writerWithDefaultPrettyPrinter().writeValueAsString(value)
    private fun JsonNode.text(key: String): String? = get(key)?.takeUnless(JsonNode::isNull)?.asText()
    private fun enc(value: String) = McpRestClient.segment(value)

    companion object {
        private val pageFeatures = listOf("workflowPage", "inputChoices", "appScheme", "mockFolders")

        fun isPending(ex: JsonNode): Boolean = ex.path("status").asText() in setOf("RUNNING", "PENDING") || ex.path("status").asText() == "WAITING" && ex.hasNonNull("pendingAgent") && ex.path("pendingAgent").path("status").asText() != "UNKNOWN"
    }
}

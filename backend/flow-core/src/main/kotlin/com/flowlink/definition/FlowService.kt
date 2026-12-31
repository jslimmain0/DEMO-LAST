package com.flowlink.definition

import com.fasterxml.jackson.core.JsonProcessingException
import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.fasterxml.jackson.databind.node.ObjectNode
import com.flowlink.common.error.BadRequestException
import com.flowlink.common.error.NotFoundException
import com.flowlink.common.json.JsonService
import com.flowlink.common.tenant.TenantContext
import com.flowlink.core.domain.Flow
import com.flowlink.core.domain.FlowVersion
import com.flowlink.core.graph.GraphNode
import com.flowlink.core.graph.GraphValidator
import com.flowlink.core.repository.FlowRepository
import com.flowlink.core.repository.FlowVersionRepository
import com.flowlink.definition.dto.AuthorFlowRequest
import com.flowlink.definition.dto.CreateFlowRequest
import com.flowlink.definition.dto.FlowDetail
import com.flowlink.definition.dto.FlowSummary
import com.flowlink.definition.dto.FlowVersionSummary
import com.flowlink.execution.engine.startInputKeys
import org.springframework.security.core.context.SecurityContextHolder
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.util.UUID

/** 워크플로 정의(메타데이터 + 불변 버전) 관리. */
@Service
class FlowService(
    private val flowRepo: FlowRepository,
    private val versionRepo: FlowVersionRepository,
    private val folderRepo: com.flowlink.core.repository.FolderRepository,
    private val json: JsonService,
    private val validator: GraphValidator,
    private val workspace: com.flowlink.workspace.WorkspaceService,
) {
    private val mapper: ObjectMapper = json.mapper()

    // 워크스페이스 롤 게이트 — 읽기(VIEWER+)/쓰기(EDITOR+). 공용(null)은 모두 편집 가능(기존 호환).
    private fun readable(flow: Flow): Flow { workspace.requireRead(workspace.currentUsername(), flow.workspaceId); return flow }
    private fun writable(flow: Flow): Flow { workspace.requireWrite(workspace.currentUsername(), flow.workspaceId); return flow }

    @Transactional(readOnly = true)
    fun list(workspaceIdRaw: String? = null): List<FlowSummary> {
        val wsId = workspace.resolveId(workspaceIdRaw)
        workspace.requireRead(workspace.currentUsername(), wsId)
        val flows = if (wsId == null)
            flowRepo.findByTenantIdAndArchivedFalseAndWorkspaceIdIsNullOrderByUpdatedAtDesc(tenant())
        else
            flowRepo.findByTenantIdAndArchivedFalseAndWorkspaceIdOrderByUpdatedAtDesc(tenant(), wsId)
        if (flows.isEmpty()) return emptyList()
        // 캐시 미스인 flow 만 현재 버전 그래프를 1 쿼리로 일괄 조회 — flow 별 재조회 N+1 제거 + 반복 파싱 제거
        val missing = flows.filter { summaryCache[it.id]?.versionNo != it.currentVersion }.map { it.id }
        val graphByFlow = if (missing.isEmpty()) emptyMap()
        else versionRepo.findCurrentByFlowIds(missing).associateBy { it.flowId }
        return flows.map { summaryOf(it, graphByFlow[it.id]?.graphJson) }
    }

    /**
     * 그래프 요약(노드 수/타입/검색 텍스트) 캐시 — 그래프는 **버전별 불변**이라 (flowId, versionNo) 키로 안전.
     * 목록 요청마다 flow 당 1.7KB JSON 파싱을 반복하던 것이 지배 비용이었음(100개 목록 기준 ~15ms → ~0).
     * 버전이 바뀌면 키 불일치로 자연 무효화(별도 무효화 코드 불필요), 단일 인스턴스 스코프.
     */
    private data class GraphDigest(val versionNo: Int, val count: Int, val types: List<String>, val cats: List<String>, val blob: String?, val title: String?, val fields: Int, val route: FlowRoute?)
    private val summaryCache = java.util.concurrent.ConcurrentHashMap<UUID, GraphDigest>()

    // 명시적인 시작 화면이 없고 입력 참조가 있을 법한 노드만 타입 변환한다.
    private fun mightUseInput(node: JsonNode): Boolean = when {
        node.isTextual -> node.textValue().contains("@input")
        node.isObject && node.path("sourceId").asText() == "input" -> true
        else -> node.any(::mightUseInput)
    }

    // 목록 카드 미리보기 + 내용 검색을 위해 현재 버전 그래프에서 노드 요약을 뽑는다(그래프는 목록 쿼리에서 일괄 전달).
    private fun summaryOf(flow: Flow, graphJson: String? = null): FlowSummary {
        val cached = summaryCache[flow.id]?.takeIf { it.versionNo == flow.currentVersion }
        val digest = cached ?: run {
            val types = ArrayList<String>()
            val cats = ArrayList<String>()
            val text = StringBuilder()
            var count = 0
            var screen: JsonNode? = null
            var route: FlowRoute? = null
            val legacyInputs = mutableSetOf<String>()
            try {
                val graph = if (graphJson != null) json.readTree(graphJson) else currentGraph(flow)
                val nodes = graph.get("nodes")
                if (nodes != null && nodes.isArray) {
                    for (n in nodes) {
                        val t = n.get("type")?.asText() ?: continue
                        if (t == "start") screen = n.get("workScreen")?.takeUnless { it.isNull }
                        if (t == "note" || t == "group") continue
                        count++
                        if (types.size < 12) {
                            types.add(t)
                            cats.add(n.get("cat")?.asText()?.takeIf { it.isNotBlank() } ?: t)
                        }
                        if (text.length < 600) {
                            for (fld in SEARCH_FIELDS) {
                                val v = n.get(fld)?.asText()
                                if (!v.isNullOrBlank()) text.append(v).append(' ')
                            }
                        }
                    }
                    route = flowRoute(graph, workspace.localRuntime) { node ->
                        if (screen == null && mightUseInput(node)) {
                            try {
                                legacyInputs += mapper.treeToValue(node, GraphNode::class.java).startInputKeys()
                            } catch (_: JsonProcessingException) { /* 손상 노드 하나는 집계에서 제외 */ }
                        }
                    }
                }
            } catch (_: Exception) { /* 손상 그래프는 요약 없이 넘어감 */ }
            val d = GraphDigest(flow.currentVersion, count, types, cats, text.toString().trim().lowercase().take(700).ifBlank { null },
                screen?.path("title")?.asText("")?.trim()?.take(120)?.ifEmpty { null },
                screen?.path("fields")?.takeIf { it.isArray }?.size() ?: legacyInputs.size, route)
            summaryCache[flow.id] = d
            if (summaryCache.size > 5000) summaryCache.clear() // 폭주 방지(재계산 저렴)
            d
        }
        return FlowSummary(
            flow.id, flow.name, flow.description, flow.currentVersion, flow.folderId, flow.updatedAt,
            digest.count, digest.types, digest.cats, digest.blob, digest.title, digest.fields,
            digest.route?.requestAgents, digest.route?.inputStepCount, digest.route?.hasTask, digest.route?.inputStepRange
        )
    }

    @Transactional(readOnly = true)
    fun get(id: UUID): FlowDetail = toDetail(loadFlow(id))

    @Transactional(readOnly = true)
    fun page(id: UUID, workspaceId: String): Map<String, Any?> {
        val flow = loadFlow(id)
        if (flow.archived || flow.workspaceId != workspace.resolveId(workspaceId)) throw NotFoundException.of("Flow", id)
        val plan = FlowPage(json, validator).prepare(currentGraph(flow), flow.name, null, workspace.localRuntime)
        return mapOf("flowId" to id, "currentVersion" to flow.currentVersion, "page" to plan.preview)
    }

    /** 미리보기와 저장은 같은 검사를 거친다. 생성·페이지 편집 시 빈 초안이나 중간 버전을 남기지 않는다. */
    @Transactional
    fun author(req: AuthorFlowRequest): Map<String, Any?> {
        val space = workspace.resolveId(req.workspaceId)
        workspace.requireWrite(workspace.currentUsername(), space)
        val flow = req.id?.let { id ->
            val row = if (req.dryRun) loadFlow(id) else flowRepo.locked(id)
            row?.takeIf { it.tenantId == tenant() && !it.archived && it.workspaceId == space }
                ?: throw NotFoundException.of("Flow", id)
        }
        if (req.expectedVersion != null && req.expectedVersion != flow?.currentVersion)
            throw org.springframework.dao.OptimisticLockingFailureException("워크플로 버전이 달라졌습니다.")
        val current = flow?.let { currentGraph(it) }
        val name = flow?.name ?: req.name?.trim()?.takeIf { it.isNotEmpty() }
            ?: throw BadRequestException("새 워크플로 이름이 필요합니다.")
        if (flow == null) requireFolderInWorkspace(req.folderId, space)
        else if (req.folderId != null || req.name != null) throw BadRequestException("이름과 폴더는 별도로 변경하세요.")
        val graph = req.graph ?: current ?: throw BadRequestException("새 워크플로는 graph가 필요합니다.")
        val plan = FlowPage(json, validator).prepare(graph, name, req.page, workspace.localRuntime)
        val changed = current != plan.graph
        var saved = flow
        var version: FlowVersionSummary? = null
        if (changed && !req.dryRun) {
            if (flow == null) {
                saved = createInternal(name, null, json.toJson(plan.graph), req.note, req.folderId, currentUser())
                saved.workspaceId = space
                version = FlowVersionSummary.from(requireNotNull(currentSnapshot(saved)))
            } else {
                // 메타데이터만 이름을 바꾼 흐름에 이전 그래프 이름을 다시 덮어쓰지 않는다.
                if (req.graph == null && plan.graph.has("name")) plan.graph.put("name", name)
                version = saveVersion(flow.id, plan.graph, req.note)
            }
        }
        return mapOf("flowId" to saved?.id, "currentVersion" to saved?.currentVersion, "version" to version,
            "dryRun" to req.dryRun, "changed" to changed, "saved" to (version != null), "page" to plan.preview)
    }

    @Transactional
    fun create(req: CreateFlowRequest): FlowDetail {
        val wsId = workspace.resolveId(req.workspaceId)
        workspace.requireWrite(workspace.currentUsername(), wsId)
        requireFolderInWorkspace(req.folderId, wsId)
        val flow = createInternal(req.name, req.description, emptyGraph(req.name), "초기 버전", req.folderId)
        flow.workspaceId = wsId
        return toDetail(flow)
    }

    @Transactional
    fun moveToFolder(id: UUID, folderId: UUID?) {
        val flow = writable(loadFlow(id))
        requireFolderInWorkspace(folderId, flow.workspaceId)
        flow.folderId = folderId
    }

    /** 폴더-워크스페이스 교차 배치 방지 — 다른 ws 폴더에 넣으면 어느 화면에도 안 보이는 고아 flow 가 된다. */
    private fun requireFolderInWorkspace(folderId: UUID?, wsId: UUID?) {
        if (folderId == null) return
        val folder = folderRepo.findByIdAndTenantId(folderId, tenant())
            .orElseThrow { NotFoundException.of("Folder", folderId) }
        if (folder.workspaceId != wsId) {
            throw com.flowlink.common.error.BadRequestException("다른 워크스페이스의 폴더에는 넣을 수 없습니다.")
        }
    }

    @Transactional
    fun updateMeta(id: UUID, name: String?, description: String?): FlowDetail {
        val flow = writable(loadFlow(id))
        name?.takeIf { it.isNotBlank() }?.let { flow.name = it }
        if (description != null) flow.description = description
        return toDetail(flow)
    }

    @Transactional
    fun archive(id: UUID) {
        writable(loadFlow(id)).archived = true
    }

    @Transactional
    fun saveVersion(id: UUID, graph: JsonNode, note: String?, pinned: Boolean = false): FlowVersionSummary {
        val flow = writable(loadFlow(id))
        val graphJson = json.toJson(graph)
        val parsed = json.parseGraph(graphJson)
        validator.validate(parsed)

        val gname = parsed.name
        val name = if (gname != null && gname.isNotBlank()) gname else flow.name
        val nextNo = flow.currentVersion + 1

        val version = FlowVersion.create(flow.id, nextNo, name, graphJson, note, currentUser())
        if (pinned) version.pinned = true // 📌 보존 버전(커밋) — retention 정리에서 영구 제외
        // 할당식 UUID 엔티티는 save 가 merge 로 동작 → @CreationTimestamp lateinit createdAt 은
        // **반환된 관리 인스턴스**에만 채워진다(원본 version 은 merge 소스라 미초기화). from 이 createdAt
        // 을 읽으므로 반환값(saved)을 써야 한다. createInternal 의 `flow = saveAndFlush(flow)` 와 동일 이유.
        val saved = versionRepo.saveAndFlush(version)

        flow.name = name
        flow.currentVersion = nextNo
        return FlowVersionSummary.from(saved)
    }

    /** 📌 보존 토글 — 커밋처럼 남긴 버전을 자동 정리에서 제외(해제 시 다시 정리 대상). */
    @Transactional
    fun setVersionPinned(id: UUID, versionNo: Int, pinned: Boolean): FlowVersionSummary {
        writable(loadFlow(id))
        val v = versionRepo.findByFlowIdAndVersionNo(id, versionNo)
            .orElseThrow { NotFoundException.of("FlowVersion", versionNo) }
        v.pinned = pinned
        return FlowVersionSummary.from(versionRepo.saveAndFlush(v))
    }

    /** 버전 기록(최신 우선) — 테넌트 소유 확인 후. */
    @Transactional(readOnly = true)
    fun listVersions(id: UUID): List<FlowVersionSummary> {
        loadFlow(id) // 테넌트 소유 확인(없으면 404)
        return versionRepo.findByFlowIdOrderByVersionNoDesc(id).map { FlowVersionSummary.from(it) }
    }

    /** 특정 버전의 그래프 JSON — 미리보기/diff 용. */
    @Transactional(readOnly = true)
    fun getVersionGraph(id: UUID, versionNo: Int): JsonNode {
        loadFlow(id)
        val v = versionRepo.findByFlowIdAndVersionNo(id, versionNo)
            .orElseThrow { NotFoundException.of("FlowVersion", versionNo) }
        return json.readTree(v.graphJson)
    }

    /**
     * 과거 버전을 **새 버전으로 복원**(불변 이력 유지 — 되돌린 것도 새 스냅샷). currentVersion 이 그 그래프로 갱신된다.
     * 되돌리기 자체가 감사 로그에 남아 팀 협업에서 안전하다.
     */
    @Transactional
    fun restoreVersion(id: UUID, versionNo: Int): FlowVersionSummary {
        val flow = writable(loadFlow(id))
        val src = versionRepo.findByFlowIdAndVersionNo(id, versionNo)
            .orElseThrow { NotFoundException.of("FlowVersion", versionNo) }
        val nextNo = flow.currentVersion + 1
        val note = "v$versionNo 복원"
        val restored = FlowVersion.create(flow.id, nextNo, src.name, src.graphJson, note, currentUser())
        val saved = versionRepo.saveAndFlush(restored)
        flow.name = src.name
        flow.currentVersion = nextNo
        return FlowVersionSummary.from(saved)
    }

    @Transactional
    fun importFlow(export: JsonNode): FlowDetail {
        // 가져오기/복제도 현재 워크스페이스로 — payload 의 workspaceId('public'/없음=공용)
        val wsId = workspace.resolveId(export.get("workspaceId")?.asText()?.takeIf { it.isNotBlank() })
        workspace.requireWrite(workspace.currentUsername(), wsId)
        val name = textOr(export, "name", "가져온 플로우")
        val graph: ObjectNode = mapper.createObjectNode()
        graph.put("name", name)
        if (export.path("layoutDirection").asText() == "TB") graph.put("layoutDirection", "TB")
        if (export.path("resourceWorkspaceId").asText() == "public") graph.put("resourceWorkspaceId", "public")
        export.get("palette")?.takeIf { it.isArray }?.let { graph.set<JsonNode>("palette", it) }
        graph.set<JsonNode>("nodes", if (export.has("nodes")) export.get("nodes") else mapper.createArrayNode())
        graph.set<JsonNode>("edges", if (export.has("edges")) export.get("edges") else mapper.createArrayNode())

        // 가져온 그래프를 검증한 뒤 v1 으로 적재
        val parsed = json.parseGraph(json.toJson(graph))
        validator.validate(parsed)

        val flow = createInternal(name, textOr(export, "desc", ""), json.toJson(graph), "가져오기", null)
        flow.workspaceId = wsId
        return toDetail(flow)
    }

    // --- 내부 ---

    private fun createInternal(
        name: String, description: String?, initialGraphJson: String,
        note: String?, folderId: UUID?, createdBy: String? = null
    ): Flow {
        var flow = Flow.create(tenant(), name, description)
        // 할당식 UUID 엔티티는 save()가 merge로 동작하므로, save 이후의 변경이 누락되지 않도록
        // currentVersion 을 저장 전에 확정한다(항상 v1 을 함께 생성). saveAndFlush 로 INSERT 를 즉시
        // 반영해 @CreationTimestamp/@UpdateTimestamp 가 채워진 관리 인스턴스를 반환한다.
        flow.currentVersion = 1
        flow.folderId = folderId
        flow = flowRepo.saveAndFlush(flow)
        val v1 = FlowVersion.create(flow.id, 1, name, initialGraphJson, note, createdBy)
        versionRepo.save(v1)
        return flow
    }

    private fun loadFlow(id: UUID): Flow =
        readable(
            flowRepo.findByIdAndTenantId(id, tenant())
                .orElseThrow { NotFoundException.of("Flow", id) }
        )

    private fun currentSnapshot(flow: Flow): FlowVersion? =
        if (flow.currentVersion <= 0) null else versionRepo.findByFlowIdAndVersionNo(flow.id, flow.currentVersion).orElse(null)

    private fun currentGraph(flow: Flow, snapshot: FlowVersion? = currentSnapshot(flow)): JsonNode =
        json.readTree(snapshot?.graphJson ?: emptyGraph(flow.name))

    private fun toDetail(flow: Flow): FlowDetail {
        val snapshot = currentSnapshot(flow)
        return FlowDetail(
            flow.id, flow.name, flow.description,
            flow.currentVersion, flow.folderId, flow.createdAt, flow.updatedAt, currentGraph(flow, snapshot),
            flow.workspaceId, workspace.roleFor(workspace.currentUsername(), flow.workspaceId), snapshot?.id
        )
    }

    private fun emptyGraph(name: String): String {
        val g: ObjectNode = mapper.createObjectNode()
        g.put("name", name)
        g.set<JsonNode>("nodes", mapper.createArrayNode())
        g.set<JsonNode>("edges", mapper.createArrayNode())
        return json.toJson(g)
    }

    companion object {
        // 노드 내용 검색 대상 필드 — 이름/URL/경로/폼URL/변환/조건
        private val SEARCH_FIELDS = listOf("name", "baseUrl", "path", "formAction", "transformId", "condition")
        private fun textOr(node: JsonNode, field: String, fallback: String): String {
            val v = node.get(field)
            return if (v != null && v.isTextual && !v.asText().isBlank()) v.asText() else fallback
        }

        // 워크플로우(flow/flow_version)는 전역 공유 — 로그인 테넌트가 아니라 공유 테넌트로 저장·조회.
        private fun tenant(): String = TenantContext.SHARED_FLOW_TENANT

        // GitHub 로그인 사용자(자체 JWT)면 name=preferred_username(없으면 sub), dev 모드·게스트는 null — 버전 작성자 기록용.
        private fun currentUser(): String? {
            val auth = SecurityContextHolder.getContext().authentication
            return if (auth is JwtAuthenticationToken) auth.name else null
        }
    }
}

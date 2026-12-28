package com.flowlink.workspace

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.node.ObjectNode
import com.flowlink.common.error.BadRequestException
import com.flowlink.common.tenant.TenantContext
import com.flowlink.core.domain.ExecutionStatus
import com.flowlink.core.graph.NodeType
import com.flowlink.core.repository.ExecutionRepository
import com.flowlink.core.repository.FlowRepository
import com.flowlink.core.repository.FlowTriggerRepository
import com.flowlink.core.repository.FolderRepository
import com.flowlink.core.repository.MockServerRepository
import com.flowlink.folder.FolderService
import com.flowlink.mock.MockServerService
import org.springframework.transaction.annotation.Isolation
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.bind.annotation.*
import java.security.MessageDigest
import java.util.UUID

/** 대상의 전체 저장과 출발지 정리는 별도 트랜잭션이다. 정리 실패 시 복사본을 남긴다. */
@RestController
@RequestMapping("/api/v1/workspaces/{space}/folder-delivery")
class FolderDelivery(
    private val access: WorkspaceService,
    private val transfer: WorkspaceTransferService,
    private val folders: FolderRepository,
    private val flows: FlowRepository,
    private val mocks: MockServerRepository,
    private val mockService: MockServerService,
    private val folderService: FolderService,
    private val triggers: FlowTriggerRepository,
    private val executions: ExecutionRepository,
) {
    private val tenant get() = TenantContext.SHARED_FLOW_TENANT
    private fun fingerprint(data: JsonNode): String = java.util.HexFormat.of().formatHex(
        MessageDigest.getInstance("SHA-256").digest(data.toString().toByteArray())
    )

    data class Package(val data: JsonNode, val revision: String)
    data class Receipt(val id: UUID, val folders: Int, val flows: Int, val mocks: Int, val warnings: List<String>)
    data class Approval(val revision: String, val confirm: Boolean)
    data class Import(val data: JsonNode, val parentId: UUID? = null)

    @GetMapping("/{id}")
    @Transactional(readOnly = true)
    fun prepare(@PathVariable space: String, @PathVariable id: UUID): Package {
        val data = transfer.export(space, id)
        return Package(data, fingerprint(data))
    }

    @PostMapping
    @Transactional
    fun receive(@PathVariable space: String, @RequestBody request: Import): Receipt {
        val ws = access.resolveId(space)
        access.requireWrite(access.currentUsername(), ws)
        val dest = ws?.toString() ?: "public"
        val source = request.data as? ObjectNode ?: invalid()
        val data = source.deepCopy()
        val root = data.path("rootRef").asText()
        val items = data.path("folders")
        val packet = data.path("flows")
        val servers = data.path("mocks")
        if (!items.isArray || items.isEmpty || !packet.isArray || !servers.isArray ||
            items[0].path("ref").asText() != root || root.isBlank()) invalid()
        val refs = mutableSetOf<String>()
        for (folder in items) {
            val ref = folder.path("ref").asText("")
            val parent = folder.path("parentRef").asText(null)
            if (ref.isBlank() || (refs.isEmpty() && parent != null) || (refs.isNotEmpty() && parent !in refs) || !refs.add(ref)) invalid()
        }
        if (request.parentId != null) {
            val target = folders.findByIdAndTenantId(request.parentId, tenant).orElseThrow { BadRequestException("대상 폴더가 없습니다.") }
            if (target.workspaceId != ws) invalid()
        }
        val rename = mutableMapOf<String,String>()
        val notes = mutableListOf<String>()
        for (mock in servers) {
            if (mock.path("kind").asText() !in setOf("HTTP", "TCP", "CUSTOM")) invalid()
            if (mock !is ObjectNode || mock.path("folderRef").asText() !in refs) invalid()
            val before = mock.path("slug").asText()
            if (!before.matches(Regex("[a-z0-9-]{3,40}")) || before in rename) invalid()
            var slug = before
            var i = 1
            while (slug in rename.values || mocks.existsByTenantIdAndWorkspaceKeyAndSlug(tenant, dest, slug)) {
                if (++i > 100) throw BadRequestException("같은 이름의 Mock이 너무 많습니다.")
                val suffix = "-$i"
                slug = before.take(40 - suffix.length) + suffix
            }
            if (slug != before) notes += "Mock 주소 변경 · $before → $slug"
            rename[before] = slug
            mock.put("slug", slug)
        }
        val from = data.path("space").asText()
        val agent = data.path("origin").asText()
        for (flow in packet) {
            if (flow.path("folderRef").asText() !in refs || !flow.path("graph").path("nodes").isArray) invalid()
            for (node in flow.path("graph").path("nodes")) {
                if (node !is ObjectNode || NodeType.from(node.path("type").asText()) == NodeType.UNKNOWN) invalid()
                if (node.path("type").asText().lowercase() !in listOf("http", "tcp")) continue
                if (node.path("baseUrl").asText("").contains("/mock/") || node.path("path").asText("").contains("/mock/"))
                    notes += "직접 입력한 Mock 주소는 대상에서 확인하세요."
                if (node.path("executionAgent").asText(agent) != agent || node.path("agentWorkspaceId").asText(from) != from) continue
                val slug = node.path("agentMock").asText("")
                val replacement = rename[slug]
                if (replacement != null) {
                    // 복사한 Mock은 항상 새 저장 위치에서 찾아 런타임의 호스트와 포트를 사용한다.
                    node.put("agentMock", replacement)
                    node.put("executionAgent", if (access.localRuntime) "local" else "server")
                    node.remove("agentWorkspaceId")
                } else if (slug.isNotEmpty()) {
                    notes += "폴더 밖의 Mock · $slug 연결을 점검하세요."
                }
            }
        }
        val saved = transfer.import(space, data)
        if (saved.folders != items.size() || saved.flows != packet.size() || saved.mocks != servers.size() ||
            saved.warnings.any { !it.startsWith("TCP mock ") }) invalid()
        val folder = saved.folderIds[root] ?: invalid()
        if (request.parentId != null) folderService.move(folder, request.parentId)
        return Receipt(folder,saved.folders,saved.flows,saved.mocks,(notes+saved.warnings).distinct())
    }

    @PostMapping("/{id}/finish")
    @Transactional(isolation = Isolation.SERIALIZABLE)
    fun finish(@PathVariable space: String, @PathVariable id: UUID, @RequestBody approval: Approval): Map<String,Boolean> {
        access.requireWrite(access.currentUsername(), access.resolveId(space))
        if (!approval.confirm) throw BadRequestException("원본 정리를 먼저 확인하세요.")
        val current = transfer.export(space, id)
        if (approval.revision != fingerprint(current)) throw BadRequestException("전송 도중 원본이 변경되어 원본을 유지했습니다.")
        val states = listOf(ExecutionStatus.PENDING,ExecutionStatus.RUNNING,ExecutionStatus.WAITING)
        val sourceIds = current.path("flows").map { UUID.fromString(it.path("sourceId").asText()) }.toSet()
        val sourceMocks = current.path("mocks").map { UUID.fromString(it.path("sourceId").asText()) }
        if (mockService.usedOutsideTransfer(sourceMocks.toSet(), sourceIds))
            throw BadRequestException("다른 워크플로에서 사용하는 Mock이 있어 원본을 유지했습니다.")
        for (flowId in sourceIds) {
            val flow = flows.locked(flowId) ?: invalid()
            if (triggers.existsByFlowIdAndEnabledTrue(flowId) || executions.existsByFlowIdAndStatusIn(flowId,states)) {
                throw BadRequestException("진행 중인 실행이나 자동 실행 설정이 있어 원본을 유지했습니다.")
            }
            flow.archived = true
            flow.folderId = null
        }
        for (mid in sourceMocks) mockService.delete(mid)
        for (row in current.path("folders").toList().asReversed()) folders.deleteById(UUID.fromString(row.path("ref").asText()))
        return mapOf("removed" to true)
    }

    private fun invalid(): Nothing = throw BadRequestException("전체 항목을 저장할 수 없습니다. 대상에는 변경 사항이 적용되지 않았습니다.")
}

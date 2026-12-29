package com.flowlink.folder

import com.flowlink.common.error.BadRequestException
import com.flowlink.common.error.NotFoundException
import com.flowlink.common.tenant.TenantContext
import com.flowlink.core.domain.Folder
import com.flowlink.core.repository.FlowRepository
import com.flowlink.core.repository.FolderRepository
import com.flowlink.folder.FolderDtos.FolderSummary
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.util.UUID

@Service
class FolderService(
    private val folderRepo: FolderRepository,
    private val flowRepo: FlowRepository,
    private val mocks: com.flowlink.core.repository.MockServerRepository,
    private val workspace: com.flowlink.workspace.WorkspaceService,
) {

    @Transactional(readOnly = true)
    fun list(workspaceIdRaw: String? = null): List<FolderSummary> {
        val tenant = tenant()
        val wsId = workspace.resolveId(workspaceIdRaw)
        workspace.requireRead(workspace.currentUsername(), wsId)
        // 목록은 폴더마다 다시 조회하거나 Mock 본문을 가져오지 않고 종류별로 한 번씩 집계한다.
        val counts = flowRepo.countGroupByFolder(tenant).associate { it[0] as UUID to it[1] as Long }
        val mockCounts = mocks.countGroupByFolder(tenant, wsId?.toString() ?: "public")
            .associate { it[0] as UUID to it[1] as Long }
        return folderRepo.findByTenantIdOrderByNameAsc(tenant)
            .filter { it.workspaceId == wsId }
            .map { FolderSummary.from(it, counts[it.id] ?: 0L, mockCounts[it.id] ?: 0L) }
    }

    @Transactional
    fun create(name: String, parentId: UUID?, workspaceIdRaw: String? = null): FolderSummary {
        val wsId = workspace.resolveId(workspaceIdRaw)
        workspace.requireWrite(workspace.currentUsername(), wsId)
        // 상위 폴더는 존재+테넌트 검증(다른 테넌트/삭제된 폴더 아래 생성 방지). null = 루트.
        val parent = parentId?.let { load(it) }
        // 요청 워크스페이스와 상위 폴더의 워크스페이스가 다르면 거부 — 조용한 오배치(팀에 만든 줄 알았는데
        // 공용에 생성 등) 방지. 승계가 아니라 명시적 불일치 거부.
        if (parent != null && parent.workspaceId != wsId) {
            throw BadRequestException("상위 폴더가 다른 워크스페이스에 있습니다.")
        }
        val entity = Folder.create(tenant(), name, parent?.id)
        entity.workspaceId = wsId
        val f = folderRepo.saveAndFlush(entity)
        return FolderSummary.from(f, 0L)
    }

    @Transactional
    fun rename(id: UUID, name: String): FolderSummary {
        val f = load(id)
        f.name = name
        return summary(f)
    }

    /**
     * 폴더 재배치(드래그 이동) — parentId=null 이면 루트로.
     * 사이클 방지: 자기 자신·자기 하위 폴더 아래로는 이동 불가.
     */
    @Transactional
    fun move(id: UUID, parentId: UUID?): FolderSummary {
        val f = load(id)
        if (parentId == null) {
            f.parentId = null
        } else {
            if (parentId == id) {
                throw BadRequestException("폴더를 자기 자신 아래로 옮길 수 없습니다.")
            }
            val byId = folderRepo.findByTenantIdOrderByNameAsc(tenant()).associateBy { it.id }
            val parent = byId[parentId] ?: throw NotFoundException.of("Folder", parentId)
            if (parent.workspaceId != f.workspaceId) {
                throw BadRequestException("다른 워크스페이스의 폴더 아래로는 옮길 수 없습니다.")
            }
            var cur: Folder? = parent
            var guard = 0
            while (cur != null && guard++ < 100) {
                if (cur.id == id) {
                    throw BadRequestException("폴더를 자기 하위 폴더 아래로 옮길 수 없습니다.")
                }
                cur = cur.parentId?.let { byId[it] }
            }
            f.parentId = parent.id
        }
        return summary(f)
    }

    private fun summary(f: Folder): FolderSummary = FolderSummary.from(
        f,
        flowRepo.countByTenantIdAndFolderIdAndArchivedFalse(tenant(), f.id),
        mocks.countByTenantIdAndWorkspaceKeyAndFolderId(tenant(), f.workspaceId?.toString() ?: "public", f.id),
    )

    @Transactional
    fun delete(id: UUID) {
        val f = load(id)
        // 하위 폴더는 한 단계 위로 승격, 안의 워크플로도 상위 폴더로(루트 폴더 삭제면 미분류)
        folderRepo.findByTenantIdOrderByNameAsc(tenant())
            .filter { it.parentId == id }
            .forEach { it.parentId = f.parentId }
        mocks.findByTenantIdOrderByUpdatedAtDesc(tenant()).filter { it.workspaceId == f.workspaceId && it.folderId == id }.forEach { it.folderId = f.parentId }
        flowRepo.reassignFolder(id, f.parentId)
        folderRepo.delete(f)
    }

    @Transactional
    fun assignMock(id: UUID, workspaceId: String, folderId: UUID?) {
        val ws = workspace.resolveId(workspaceId)
        workspace.requireWrite(workspace.currentUsername(), ws)
        val mock = mocks.findByIdAndTenantId(id, tenant()).orElseThrow { NotFoundException.of("Mock", id) }
        if (mock.workspaceId != ws || (folderId != null && load(folderId).workspaceId != ws))
            throw BadRequestException("같은 공간 안의 폴더를 선택하세요.")
        mock.folderId = folderId
    }

    /** 선택한 워크플로 중 하나라도 이동할 수 없으면 전체를 원래 폴더에 남긴다. */
    @Transactional
    fun assignFlows(ids: List<UUID>, workspaceId: String, folderId: UUID?) {
        if (ids.isEmpty() || ids.toSet().size != ids.size) throw BadRequestException("이동할 워크플로를 중복 없이 선택하세요.")
        val ws = workspace.resolveId(workspaceId)
        workspace.requireWrite(workspace.currentUsername(), ws)
        if (folderId != null && load(folderId).workspaceId != ws) throw BadRequestException("같은 공간 안의 폴더를 선택하세요.")
        // Oracle의 IN 절 상한을 지키고 사용자별 선택 순서와 무관하게 동일 순서로 잠근다.
        val selected = ids.sortedBy { it.toString() }.chunked(500).flatMap {
            flowRepo.findByTenantIdAndArchivedFalseAndWorkspaceIdAndIdInOrderByIdAsc(tenant(), ws, it)
        }
        if (selected.size != ids.size)
            throw BadRequestException("이동할 워크플로를 모두 찾을 수 없습니다. 목록을 새로고침하세요.")
        selected.forEach { it.folderId = folderId }
    }

    /** 여러 Mock을 옮길 때 대상 공간과 모든 원본을 먼저 확인한다. 한 건이라도 달라지면 전체를 취소한다. */
    @Transactional
    fun assignMocks(ids: List<UUID>, workspaceId: String, folderId: UUID?) {
        if (ids.isEmpty() || ids.toSet().size != ids.size) throw BadRequestException("이동할 Mock을 중복 없이 선택하세요.")
        val ws = workspace.resolveId(workspaceId)
        workspace.requireWrite(workspace.currentUsername(), ws)
        if (folderId != null && load(folderId).workspaceId != ws) throw BadRequestException("같은 공간 안의 폴더를 선택하세요.")
        // Oracle IN 절 한도를 넘지 않도록 나누고, 잠금은 일관된 순서로 획득한다.
        val selected = ids.sortedBy { it.toString() }.chunked(500).flatMap {
            mocks.findByTenantIdAndWorkspaceKeyAndIdInOrderByIdAsc(tenant(), ws?.toString() ?: "public", it)
        }
        if (selected.size != ids.size || selected.any { it.workspaceId != ws })
            throw BadRequestException("이동할 Mock을 모두 찾을 수 없습니다. 같은 워크스페이스의 Mock만 선택하세요.")
        selected.forEach { it.folderId = folderId }
    }

    private fun load(id: UUID): Folder {
        val f = folderRepo.findByIdAndTenantId(id, tenant())
            .orElseThrow { NotFoundException.of("Folder", id) }
        workspace.requireWrite(workspace.currentUsername(), f.workspaceId) // 폴더 조작은 전부 쓰기 성격
        return f
    }

    // 폴더는 워크플로우 컨테이너 계층 — flow 와 함께 전역 공유(로그인 테넌트 무관, 공유 테넌트로).
    private fun tenant(): String = TenantContext.SHARED_FLOW_TENANT
}

package com.flowlink.core.repository

import com.flowlink.core.domain.MockServer
import jakarta.persistence.LockModeType
import org.springframework.data.jpa.repository.Lock
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query
import org.springframework.data.repository.query.Param
import java.util.Optional
import java.util.UUID

interface MockServerRepository : JpaRepository<MockServer, UUID> {

    /** 워크스페이스 삭제 시 안의 mock 이관 — 유령(관리 불가·서빙 지속) 방지. to=삭제 실행자 개인 ws, null=공용 폴백. */
    @Modifying
    @Query("update MockServer m set m.workspaceId = :to, m.workspaceKey = coalesce(cast(:to as string), 'public') where m.workspaceId = :from or (:from is null and m.workspaceId is null)")
    fun reassignWorkspace(@Param("from") from: UUID?, @Param("to") to: UUID?): Int

    fun findByTenantIdOrderByUpdatedAtDesc(tenantId: String): List<MockServer>

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    fun findByTenantIdAndWorkspaceKeyAndIdInOrderByIdAsc(tenantId: String, workspaceKey: String, ids: Collection<UUID>): List<MockServer>

    fun findByIdAndTenantId(id: UUID, tenantId: String): Optional<MockServer>

    /** 서빙 경로 조회 — slug 는 팀 스코프 유니크(무인증 게이트웨이는 경로의 tenant 세그먼트로 조회). */
    fun findByTenantIdAndSlug(tenantId: String, slug: String): Optional<MockServer>

    fun existsByTenantIdAndSlug(tenantId: String, slug: String): Boolean
    fun existsByTenantIdAndWorkspaceKeyAndSlug(tenantId: String, workspaceKey: String, slug: String): Boolean
    fun findByTenantIdAndWorkspaceKeyAndSlug(tenantId: String, workspaceKey: String, slug: String): Optional<MockServer>

    // 관리 콘솔 — 워크스페이스별 mock 수
    fun countByTenantIdAndWorkspaceId(tenantId: String, workspaceId: UUID): Long
    fun countByTenantIdAndWorkspaceIdIsNull(tenantId: String): Long

    fun countByTenantIdAndWorkspaceKeyAndFolderId(tenantId: String, workspaceKey: String, folderId: UUID): Long

    @Query("SELECT m.folderId, COUNT(m) FROM MockServer m WHERE m.tenantId = :tenant AND m.workspaceKey = :space AND m.folderId IS NOT NULL GROUP BY m.folderId")
    fun countGroupByFolder(@Param("tenant") tenant: String, @Param("space") space: String): List<Array<Any>>

    /** 워크스페이스별 mock 수 일괄(group by) — 관리 콘솔 N+1 제거. */
    @Query("SELECT m.workspaceId, COUNT(m) FROM MockServer m WHERE m.tenantId = :tenant AND m.workspaceId IS NOT NULL GROUP BY m.workspaceId")
    fun countGroupByWorkspace(@Param("tenant") tenant: String): List<Array<Any>>
}

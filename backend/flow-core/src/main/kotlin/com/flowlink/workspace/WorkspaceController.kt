package com.flowlink.workspace

import com.flowlink.common.error.ForbiddenException
import com.flowlink.common.error.NotFoundException
import com.flowlink.common.tenant.TenantContext
import com.flowlink.core.domain.AppUser
import com.flowlink.core.repository.AppUserRepository
import jakarta.validation.Valid
import jakarta.validation.constraints.NotBlank
import org.springframework.dao.DataIntegrityViolationException
import org.springframework.http.HttpStatus
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.bind.annotation.DeleteMapping
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.PutMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.ResponseStatus
import org.springframework.web.bind.annotation.RestController
import java.sql.SQLException
import java.util.UUID

/** 워크스페이스 목록/생성/멤버 관리 + export/import — 롤 검사는 서비스가 수행. */
@RestController
@RequestMapping("/api/v1/workspaces")
class WorkspaceController(
    private val service: WorkspaceService,
    private val transfer: WorkspaceTransferService,
) {

    /** 워크스페이스 통째 내보내기(폴더+워크플로 그래프+Mock spec) — 텍스트 복붙용 JSON. id='public' 허용. */
    @GetMapping("/{id}/export")
    fun export(@PathVariable id: String): com.fasterxml.jackson.databind.JsonNode = transfer.export(id)

    /** 내보낸 JSON 을 이 워크스페이스로 가져오기 — 전부 새 id, slug 충돌 자동 개명, TCP mock 은 꺼서. */
    @PostMapping("/{id}/import")
    fun importBundle(@PathVariable id: String, @RequestBody bundle: com.fasterxml.jackson.databind.JsonNode?): WorkspaceTransferService.ImportResult =
        transfer.import(id, bundle)

    @GetMapping
    fun list(): List<WorkspaceView> = try {
        service.listMine()
    } catch (failure: DataIntegrityViolationException) {
        // 동시 첫 조회의 자동 등록 경합만 복구한다. 실패한 listMine 트랜잭션이 롤백된 뒤 한 번만 재조회한다.
        val duplicate = generateSequence<Throwable>(failure) { it.cause }
            .filterIsInstance<SQLException>()
            .any { it.sqlState == "23505" || (it.sqlState == "23000" && it.errorCode == 1) } // H2 / ORA-00001
        if (!duplicate) throw failure
        service.listMine()
    }

    data class CreateWorkspaceRequest(@field:NotBlank(message = "이름은 필수입니다.") val name: String)

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    fun create(@Valid @RequestBody req: CreateWorkspaceRequest): WorkspaceView = service.createTeam(req.name)

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun delete(@PathVariable id: UUID, @org.springframework.web.bind.annotation.RequestParam(required = false) moveTo: UUID?) = service.delete(id, moveTo)

    @GetMapping("/{id}/members")
    fun members(@PathVariable id: UUID): List<MemberView> = service.members(id)

    data class PutMemberRequest(
        @field:NotBlank(message = "username 은 필수입니다.") val username: String,
        @field:NotBlank(message = "role 은 필수입니다.") val role: String,
    )

    @PutMapping("/{id}/members")
    fun putMember(@PathVariable id: UUID, @Valid @RequestBody req: PutMemberRequest): List<MemberView> {
        service.putMember(id, req.username, req.role)
        return service.members(id)
    }

    @DeleteMapping("/{id}/members/{username}")
    fun removeMember(@PathVariable id: UUID, @PathVariable username: String): List<MemberView> {
        service.removeMember(id, username)
        return service.members(id)
    }
}

/** 관리자 — 사용자 레지스트리/전역 롤 + 팀·권한 콘솔. (ADMIN 전용) */
@RestController
@RequestMapping("/api/v1/admin")
class AdminController(
    private val service: WorkspaceService,
    private val userRepo: AppUserRepository,
    private val wsRepo: com.flowlink.core.repository.WorkspaceRepository,
    private val memberRepo: com.flowlink.core.repository.WorkspaceMemberRepository,
    private val flowRepo: com.flowlink.core.repository.FlowRepository,
    private val mockRepo: com.flowlink.core.repository.MockServerRepository,
    private val executionService: com.flowlink.execution.ExecutionService,
    private val pluginScripts: com.flowlink.plugin.PluginScriptService,
) {
    data class UserView(
        val username: String, val globalRole: String, val status: String,
        val lastSeenAt: String?, val createdAt: String?,
    )
    /** myStatus: GUEST(비로그인) | PENDING(승인 대기) | APPROVED | BLOCKED — 프론트가 대기 안내에 사용. */
    data class MeView(
        val username: String, val admin: Boolean, val authenticated: Boolean,
        val pendingCount: Long = 0, val myStatus: String = "APPROVED",
        val pendingPlugins: Long = 0,
    )
    data class AdminWorkspaceView(
        val id: String, val name: String, val kind: String, val ownerUsername: String?,
        val createdAt: String?, val flowCount: Long, val members: List<MemberView>,
        val mockCount: Long = 0,
    )
    data class AdminWorkspacesResponse(
        val publicFlowCount: Long, val workspaces: List<AdminWorkspaceView>,
        val publicMockCount: Long = 0,
    )

    private fun requireAdmin() {
        if (!service.isAdmin(service.currentUsername())) throw ForbiddenException("관리자만 접근할 수 있습니다.")
    }

    /** 현재 사용자 요약 — 프론트가 관리 메뉴 노출 여부를 정한다. 관리자면 가입 신청 대기 수(네비 배지)도 함께. */
    @GetMapping("/me")
    @Transactional(readOnly = true)
    fun me(): MeView {
        val u = service.currentUsername()
        val admin = service.isAdmin(u)
        val pending = if (admin) {
            userRepo.findByTenantIdOrderByUsernameAsc(TenantContext.SHARED_FLOW_TENANT)
                .count { it.effectiveStatus() == AppUser.STATUS_PENDING }.toLong()
        } else 0L
        val myStatus = when {
            !service.isAuthenticated(u) -> "GUEST"
            service.isApproved(u) -> AppUser.STATUS_APPROVED
            else -> userRepo.findByTenantIdAndUsername(TenantContext.SHARED_FLOW_TENANT, u)
                .map { it.effectiveStatus() }.orElse(AppUser.STATUS_PENDING)
        }
        return MeView(u, admin, service.isAuthenticated(u), pending, myStatus, if (admin) pluginScripts.pendingCount() else 0L)
    }

    @GetMapping("/users")
    @Transactional(readOnly = true)
    fun users(): List<UserView> {
        requireAdmin()
        if (service.localRuntime) return emptyList()
        return userRepo.findByTenantIdOrderByUsernameAsc(TenantContext.SHARED_FLOW_TENANT)
            .map { UserView(it.username, it.globalRole, it.effectiveStatus(), it.lastSeenAt?.toString(), it.createdAt?.toString()) }
    }

    /** 팀·권한 콘솔 한 화면용 — 전체 워크스페이스(팀+개인) + 멤버 + 워크플로 수를 1왕복으로. */
    @GetMapping("/workspaces")
    @Transactional(readOnly = true)
    fun workspaces(): AdminWorkspacesResponse {
        requireAdmin()
        val tenant = TenantContext.SHARED_FLOW_TENANT
        // ws 당 count/멤버 재조회(3N+1) 대신 group by + 일괄 조회 — 콘솔 한 화면 = 고정 4~5 쿼리
        val flowCounts = flowRepo.countGroupByWorkspace(tenant).associate { it[0] as java.util.UUID to it[1] as Long }
        val mockCounts = mockRepo.countGroupByWorkspace(tenant).associate { it[0] as java.util.UUID to it[1] as Long }
        val workspaces = service.listAll()
        val membersByWs = memberRepo.findByWorkspaceIdIn(workspaces.map { it.id }).groupBy { it.workspaceId }
        val list = workspaces.map { ws ->
            AdminWorkspaceView(
                ws.id.toString(), ws.name, ws.kind, ws.ownerUsername, ws.createdAt?.toString(),
                flowCounts[ws.id] ?: 0L,
                (membersByWs[ws.id] ?: emptyList()).sortedBy { it.createdAt }.map { MemberView(it.username, it.role) },
                mockCounts[ws.id] ?: 0L,
            )
        }
        return AdminWorkspacesResponse(
            if (service.localRuntime) 0 else flowRepo.countByTenantIdAndArchivedFalseAndWorkspaceIdIsNull(tenant), list,
            if (service.localRuntime) 0 else mockRepo.countByTenantIdAndWorkspaceIdIsNull(tenant),
        )
    }

    /** 전역 롤 및/또는 가입 상태 변경 — 둘 다 선택(주면 그것만 적용). 없는 사용자면 등록(테스트/사전 배정용). */
    data class PutUserRequest(val globalRole: String? = null, val status: String? = null)

    @PutMapping("/users/{username}")
    @Transactional
    fun putUser(@PathVariable username: String, @Valid @RequestBody req: PutUserRequest): UserView {
        requireAdmin()
        if (service.localRuntime) throw ForbiddenException("사용자 관리는 서버에서만 가능합니다.")
        val name = username.trim().lowercase()
        val me = service.currentUsername()
        val u = userRepo.findByTenantIdAndUsername(TenantContext.SHARED_FLOW_TENANT, name)
            .orElseGet { userRepo.save(AppUser.of(TenantContext.SHARED_FLOW_TENANT, name, AppUser.STATUS_PENDING)) }
        req.globalRole?.trim()?.uppercase()?.let { role ->
            if (role != AppUser.ROLE_ADMIN && role != AppUser.ROLE_MEMBER) {
                throw com.flowlink.common.error.BadRequestException("globalRole 은 ADMIN 또는 MEMBER 여야 합니다.")
            }
            if (name == me) throw com.flowlink.common.error.BadRequestException("자기 자신의 전역 롤은 바꿀 수 없습니다.")
            u.globalRole = role
            service.invalidateRoleCache(name) // isAdmin 5초 캐시 즉시 무효화
        }
        req.status?.trim()?.uppercase()?.let { st ->
            if (st !in setOf(AppUser.STATUS_PENDING, AppUser.STATUS_APPROVED, AppUser.STATUS_BLOCKED)) {
                throw com.flowlink.common.error.BadRequestException("status 는 PENDING/APPROVED/BLOCKED 중 하나여야 합니다.")
            }
            if (name == me && st != AppUser.STATUS_APPROVED) {
                throw com.flowlink.common.error.BadRequestException("자기 자신을 차단/대기 상태로 바꿀 수 없습니다.")
            }
            u.status = st
        }
        userRepo.save(u)
        return UserView(u.username, u.globalRole, u.effectiveStatus(), u.lastSeenAt?.toString(), u.createdAt?.toString())
    }

    /** 실행 이력 정리 — flowId(그 flow 전부) 또는 olderThanDays(N일 이전) 조건. 진행 중 실행은 보호. */
    data class PurgeRequest(val flowId: UUID? = null, val olderThanDays: Int? = null)
    data class PurgeResult(val removed: Int)

    @PostMapping("/executions/purge")
    fun purgeExecutions(@RequestBody req: PurgeRequest): PurgeResult {
        requireAdmin()
        val before = req.olderThanDays?.let { java.time.Instant.now().minus(java.time.Duration.ofDays(it.toLong())) }
        return PurgeResult(executionService.purgeExecutions(req.flowId, before))
    }

    @DeleteMapping("/users/{username}")
    @Transactional
    fun deleteUser(@PathVariable username: String) {
        requireAdmin()
        val u = userRepo.findByTenantIdAndUsername(TenantContext.SHARED_FLOW_TENANT, username.trim().lowercase())
            .orElseThrow { NotFoundException.of("User", username) }
        // 팀 멤버십 정리 + 개인 워크스페이스를 삭제 실행 관리자의 개인 ws 로 흡수(핸들 재사용 시 데이터 승계 방지).
        // 소유자 없는 팀은 유지 — 관리자는 모든 워크스페이스 OWNER 격이라 계속 관리 가능.
        service.purgeUser(u.username)
        service.invalidateRoleCache(u.username)
        userRepo.delete(u)
    }
}

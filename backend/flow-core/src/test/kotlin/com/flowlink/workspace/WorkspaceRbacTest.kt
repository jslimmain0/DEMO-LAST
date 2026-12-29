package com.flowlink.workspace

import com.flowlink.common.error.BadRequestException
import com.flowlink.common.error.ForbiddenException
import com.flowlink.core.domain.Workspace
import com.flowlink.core.domain.WorkspaceMember
import com.flowlink.core.repository.FlowRepository
import com.flowlink.definition.FlowService
import com.flowlink.definition.dto.CreateFlowRequest
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.security.core.context.SecurityContextHolder
import org.springframework.security.oauth2.jwt.Jwt
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken
import org.springframework.test.context.TestPropertySource
import java.util.UUID

/**
 * 워크스페이스 롤 게이트 — dev 모드 API 로는 non-admin 경로를 못 만들므로(항상 'dev'=ADMIN)
 * SecurityContext 에 JWT 를 직접 심어 alice/bob 등 일반 사용자의 롤 강제를 검증한다.
 * (스키마: H2 인메모리 + create-drop, Flyway off — GuestModeSecurityTest 와 동일 관례.)
 */
@SpringBootTest
@TestPropertySource(properties = [
    "spring.datasource.url=jdbc:h2:mem:wsrbac;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE",
    "spring.datasource.driver-class-name=org.h2.Driver",
    "spring.datasource.username=sa",
    "spring.datasource.password=",
    "spring.jpa.hibernate.ddl-auto=create-drop",
])
class WorkspaceRbacTest {

    @Autowired lateinit var ws: WorkspaceService
    @Autowired lateinit var flowService: FlowService
    @Autowired lateinit var flowRepo: FlowRepository
    @Autowired lateinit var execService: com.flowlink.execution.ExecutionService
    @Autowired lateinit var userRepo: com.flowlink.core.repository.AppUserRepository
    @Autowired lateinit var triggerService: com.flowlink.trigger.TriggerService
    @Autowired lateinit var mockService: com.flowlink.mock.MockServerService
    @Autowired lateinit var transfer: WorkspaceTransferService
    @Autowired lateinit var delivery: FolderDelivery
    @Autowired lateinit var folderService: com.flowlink.folder.FolderService
    @Autowired lateinit var wsRepo: com.flowlink.core.repository.WorkspaceRepository

    @AfterEach
    fun clear() = SecurityContextHolder.clearContext()

    private fun asUser(name: String) {
        val jwt = Jwt.withTokenValue("t").header("alg", "none")
            .claim("preferred_username", name).subject(name).build()
        SecurityContextHolder.getContext().authentication = JwtAuthenticationToken(jwt)
    }

    /** 가입 승인 시뮬레이션 — 관리 콘솔의 [✓ 승인]에 해당(로그인=신청 → 승인 후 개인 ws/팀 생성 가능). */
    private fun approveUser(name: String) {
        val t = com.flowlink.common.tenant.TenantContext.SHARED_FLOW_TENANT
        val u = userRepo.findByTenantIdAndUsername(t, name)
            .orElseGet { userRepo.save(com.flowlink.core.domain.AppUser.of(t, name)) }
        u.status = com.flowlink.core.domain.AppUser.STATUS_APPROVED
        userRepo.save(u)
    }

    @Test
    fun `공용(null)은 누구나 EDITOR - dev 모드 무토큰은 dev(ADMIN)`() {
        assertEquals("dev", ws.currentUsername())
        assertTrue(ws.isAdmin("dev"))
        assertEquals(WorkspaceMember.ROLE_EDITOR, ws.roleFor("anyone", null))
    }

    @Test
    fun `서버는 개인 공간을 생성하지 않고 구 개인 공간도 관리자에게 공개하지 않는다`() {
        asUser("alice")
        approveUser("alice")
        assertNull(ws.ensurePersonal("alice"))
        val personal = wsRepo.save(Workspace.personal(com.flowlink.common.tenant.TenantContext.SHARED_FLOW_TENANT, "alice", "구 개인"))
        assertEquals(Workspace.KIND_PERSONAL, personal.kind)
        assertNull(ws.roleFor("alice", personal.id))
        assertNull(ws.roleFor("bob", personal.id))
        assertThrows(ForbiddenException::class.java) { ws.requireRead("bob", personal.id) }
        assertNull(ws.roleFor("dev", personal.id))
        assertFalse(ws.supportsWorkspace(personal.id))
        assertFalse(ws.listMine().any { it.kind == Workspace.KIND_PERSONAL })
    }

    @Test
    fun `팀 워크스페이스 - 멤버십 롤과 VIEWER 쓰기 차단`() {
        asUser("alice")
        approveUser("alice")
        val team = ws.createTeam("결제팀")
        val teamId = UUID.fromString(team.id)
        ws.putMember(teamId, "bob", WorkspaceMember.ROLE_VIEWER)
        ws.putMember(teamId, "carol", WorkspaceMember.ROLE_EDITOR)

        assertEquals(WorkspaceMember.ROLE_OWNER, ws.roleFor("alice", teamId))
        assertEquals(WorkspaceMember.ROLE_VIEWER, ws.roleFor("bob", teamId))
        ws.requireRead("bob", teamId) // 조회는 허용
        assertThrows(ForbiddenException::class.java) { ws.requireWrite("bob", teamId) }
        ws.requireWrite("carol", teamId)
        assertNull(ws.roleFor("mallory", teamId))
        assertThrows(ForbiddenException::class.java) { ws.requireRead("mallory", teamId) }
    }

    @Test
    fun `멤버 관리는 OWNER 만 - 마지막 OWNER 는 못 내보낸다`() {
        asUser("alice")
        approveUser("alice")
        val teamId = UUID.fromString(ws.createTeam("운영팀").id)
        ws.putMember(teamId, "bob", WorkspaceMember.ROLE_EDITOR)

        asUser("bob") // EDITOR 는 멤버 관리 불가
        assertThrows(ForbiddenException::class.java) { ws.putMember(teamId, "carol", WorkspaceMember.ROLE_VIEWER) }

        asUser("alice")
        assertThrows(BadRequestException::class.java) { ws.removeMember(teamId, "alice") } // 마지막 OWNER
        ws.removeMember(teamId, "bob")
        assertNull(ws.roleFor("bob", teamId))
    }

    @Test
    fun `플로우 워크스페이스 격리 - VIEWER 저장 403, 비멤버 조회 403, 내용이 있는 팀 삭제 금지`() {
        asUser("alice")
        approveUser("alice")
        val team = ws.createTeam("보안팀")
        val teamId = UUID.fromString(team.id)
        ws.putMember(teamId, "bob", WorkspaceMember.ROLE_VIEWER)

        val flow = flowService.create(CreateFlowRequest("팀 플로우", null, null, team.id))
        // 목록 격리: 팀 스코프에는 있고 공용 목록에는 없다
        assertTrue(flowService.list(team.id).any { it.id == flow.id })
        assertFalse(flowService.list(null).any { it.id == flow.id })

        asUser("bob") // VIEWER — 읽기 OK, 쓰기 403
        flowService.get(flow.id)
        assertThrows(ForbiddenException::class.java) { flowService.updateMeta(flow.id, "이름 변경", null) }

        asUser("mallory") // 비멤버 — 조회부터 403
        assertThrows(ForbiddenException::class.java) { flowService.get(flow.id) }
        assertThrows(ForbiddenException::class.java) { flowService.list(team.id) }

        asUser("alice")
        assertThrows(BadRequestException::class.java) { ws.delete(teamId) }
        assertEquals(teamId, flowRepo.findById(flow.id).get().workspaceId)
        assertFalse(flowService.list(null).any { it.id == flow.id })          // 공용에 안 샌다
        assertTrue(flowService.list(team.id).any { it.id == flow.id })
        val empty = UUID.fromString(ws.createTeam("삭제할 빈 팀").id)
        ws.delete(empty)
        assertFalse(wsRepo.existsById(empty))
        val destination = UUID.fromString(ws.createTeam("이관 대상 원격 팀").id)
        ws.delete(teamId, destination)
        assertEquals(destination, flowRepo.findById(flow.id).orElseThrow().workspaceId)
        assertFalse(wsRepo.existsById(teamId))
    }

    @Test
    fun `시작 화면이 없을 때만 연결된 실행 참조에서 입력 수를 집계한다`() {
        asUser("alice")
        approveUser("alice")
        val team = ws.createTeam("입력 요약").id
        val flow = flowService.create(CreateFlowRequest("결제 조회", null, null, team))
        fun summary(screen: String, extra: String = ""): Int {
            val graph = com.fasterxml.jackson.databind.ObjectMapper().readTree("""{
              "nodes":[{"id":"s","type":"start","workScreen":$screen},
                {"id":"h","type":"http","method":"GET","path":"/payments/{{ 주문번호@input }}.json",
                 "name":"{{ 표시@input }}","rawBody":"{{ 비활성@input }}","rawHeaders":"{{ 미사용@input }}"},
                {"id":"t","type":"set","vars":[$extra]},
                {"id":"d","type":"http","path":"{{ 초안@input }}"},
                {"id":"n","type":"note","name":"{{ 메모@input }}"}],
              "edges":[{"from":"s","to":"h"},{"from":"h","to":"t"},{"from":"s","to":"n"},{"from":"n","to":"d"}]
            }""")
            flowService.saveVersion(flow.id, graph, null)
            return flowService.list(team).single { it.id == flow.id }.inputCount
        }
        assertEquals(1, summary("null"))
        assertEquals(2, summary("null", """
            {"key":"a","value":"{{ 주문번호@input }} {{ 토큰@secret }} {{ x@req:input }} {{ x[0]@input }}"},
            {"key":"b","bound":{"sourceId":"input","key":"상점"},"value":"{{ 대체@input }}"},
            {"key":"c","bound":{"sourceId":"input","key":"제외","scope":"req"}},
            {"key":"d","bound":{"sourceId":"input","key":"constructor"}}
        """))
        assertEquals(0, summary("""{"title":"결제","fields":[]}"""))
        assertEquals(2, summary("""{"title":"결제","fields":[{"key":"a"},{"key":"b"}]}"""))
    }

    @Test
    fun `실행 레이어 게이트 - VIEWER 실행 403, 비멤버 이력 조회 403, 이력 워크스페이스 스코프`() {
        asUser("alice")
        approveUser("alice")
        val team = ws.createTeam("실행팀")
        val teamId = UUID.fromString(team.id)
        ws.putMember(teamId, "bob", WorkspaceMember.ROLE_VIEWER)
        val flow = flowService.create(CreateFlowRequest("실행 플로우", null, null, team.id))

        asUser("bob") // VIEWER — 실행 불가(조회만)
        assertThrows(ForbiddenException::class.java) { execService.run(flow.id, null) }
        assertThrows(ForbiddenException::class.java) { execService.runSingleNode(flow.id, "n1") }
        execService.listFiltered(null, null, null, null, 10, 0, team.id) // 이력 조회는 허용

        asUser("mallory") // 비멤버 — 이력 조회부터 403 (워크스페이스 지정/flowId 직접 지정 모두)
        assertThrows(ForbiddenException::class.java) { execService.listFiltered(null, null, null, null, 10, 0, team.id) }
        assertThrows(ForbiddenException::class.java) { execService.listFiltered(null, flow.id, null, null, 10, 0, null) }
        assertThrows(ForbiddenException::class.java) { execService.listForFlow(flow.id, 10) }

        asUser("alice") // 스코프 분리 — 공용 스코프 이력엔 팀 flow 실행이 안 섞인다(빈 결과여도 호출 자체는 성공)
        assertTrue(execService.listFiltered(null, null, null, null, 10, 0, null).none { it.flowId == flow.id })
        assertTrue(execService.listFiltered(null, null, null, null, 10, 0, team.id).isEmpty())
    }

    @Test
    fun `가입 신청 승인 모델 - 신규 활동은 PENDING, 승인 전엔 개인 ws·팀 생성 불가, 차단은 미승인`() {
        val t = com.flowlink.common.tenant.TenantContext.SHARED_FLOW_TENANT
        // ADMIN 을 먼저 심는다 — 없으면 newbie 가 최초 사용자 부트스트랩(ADMIN+APPROVED)돼 PENDING 단언이 깨진다
        userRepo.findByTenantIdAndUsername(t, "root").orElseGet {
            userRepo.save(com.flowlink.core.domain.AppUser.of(t, "root", com.flowlink.core.domain.AppUser.STATUS_APPROVED)
                .apply { globalRole = com.flowlink.core.domain.AppUser.ROLE_ADMIN })
        }
        asUser("newbie")
        ws.touchUser("newbie") // 첫 활동 = 가입 신청(PENDING) 자동 등록
        val row = userRepo.findByTenantIdAndUsername(t, "newbie").get()
        assertEquals(com.flowlink.core.domain.AppUser.STATUS_PENDING, row.effectiveStatus())

        assertFalse(ws.isApproved("newbie"))
        assertNull(ws.ensurePersonal("newbie")) // 승인 전 — 개인 워크스페이스 없음(공용만)
        assertThrows(ForbiddenException::class.java) { ws.createTeam("몰래팀") } // 팀 생성 불가

        approveUser("newbie") // 관리자 승인
        assertTrue(ws.isApproved("newbie"))
        assertNull(ws.ensurePersonal("newbie")) // 승인해도 원격에 개인 공간을 생성하지 않는다.
        ws.createTeam("승인된 신규팀")

        row.status = com.flowlink.core.domain.AppUser.STATUS_BLOCKED // 차단 → 미승인 취급
        userRepo.save(row)
        assertFalse(ws.isApproved("newbie"))

        assertTrue(ws.isApproved("dev")) // dev/관리자는 항상 승인
    }

    @Test
    fun `최초 사용자 부트스트랩 - ADMIN 없으면 첫 등록 사용자가 ADMIN+APPROVED, 다음 사용자는 PENDING`() {
        val t = com.flowlink.common.tenant.TenantContext.SHARED_FLOW_TENANT
        val admin = com.flowlink.core.domain.AppUser.ROLE_ADMIN
        // 실행 순서 무관하게 전제 확보 — 테넌트의 ADMIN 을 전부 MEMBER 로 강등(isAdmin 5초 캐시도 무효화)
        userRepo.findByTenantIdOrderByUsernameAsc(t).filter { it.globalRole == admin }.forEach {
            it.globalRole = com.flowlink.core.domain.AppUser.ROLE_MEMBER; userRepo.save(it); ws.invalidateRoleCache(it.username)
        }
        val first = ws.touchUser("first")!!
        assertEquals(admin, first.globalRole)
        assertEquals(com.flowlink.core.domain.AppUser.STATUS_APPROVED, first.effectiveStatus())
        assertTrue(ws.isAdmin("first"))
        assertTrue(ws.isApproved("first"))

        val second = ws.touchUser("second")!!
        assertEquals(com.flowlink.core.domain.AppUser.ROLE_MEMBER, second.globalRole)
        assertEquals(com.flowlink.core.domain.AppUser.STATUS_PENDING, second.effectiveStatus())
        assertFalse(ws.isAdmin("second"))
    }

    @Test
    fun `트리거는 워크스페이스 게이트를 지킨다 - 비멤버 조회 403, VIEWER 생성 403`() {
        asUser("alice")
        approveUser("alice")
        val team = ws.createTeam("트리거팀")
        val teamId = UUID.fromString(team.id)
        ws.putMember(teamId, "bob", WorkspaceMember.ROLE_VIEWER)
        val flow = flowService.create(CreateFlowRequest("트리거 플로우", null, null, team.id))

        asUser("bob") // VIEWER — 트리거 등록은 실행 승인이므로 403(웹훅으로 run 게이트 우회하던 구멍)
        assertThrows(ForbiddenException::class.java) {
            triggerService.create(flow.id, com.flowlink.trigger.CreateTriggerRequest(type = com.flowlink.core.domain.TriggerType.WEBHOOK))
        }
        triggerService.list(flow.id) // 읽기는 허용(멤버)

        asUser("mallory") // 비멤버 — 조회(웹훅 토큰 노출)부터 403
        assertThrows(ForbiddenException::class.java) { triggerService.list(flow.id) }
    }

    @Test
    fun `Mock 서버 워크스페이스 게이트 - 비멤버 조회 403, VIEWER 편집 403, 목록 스코프 분리`() {
        asUser("alice")
        approveUser("alice")
        val team = ws.createTeam("목팀")
        val teamId = UUID.fromString(team.id)
        ws.putMember(teamId, "bob", WorkspaceMember.ROLE_VIEWER)
        val mock = mockService.create(com.flowlink.mock.MockDtos.CreateMockServerRequest("팀 목", "team-mock-rbac", "HTTP", team.id))

        // 목록 스코프: 팀 스코프에는 있고 공용 목록에는 없다
        assertTrue(mockService.list(team.id).any { it.id == mock.id })
        assertFalse(mockService.list(null).any { it.id == mock.id })

        asUser("bob") // VIEWER — 조회 OK, 편집/토글/리셋 403
        mockService.get(mock.id)
        assertThrows(ForbiddenException::class.java) {
            mockService.updateMeta(mock.id, com.flowlink.mock.MockDtos.UpdateMockServerRequest(null, false))
        }
        assertThrows(ForbiddenException::class.java) { mockService.reset(mock.id) }

        asUser("mallory") // 비멤버 — 조회부터 403
        assertThrows(ForbiddenException::class.java) { mockService.get(mock.id) }

        asUser("alice"); mockService.delete(mock.id) // 정리
    }

    @Test
    fun `putMember 가드 - 개인 ws 400, 예약 계정 400, 마지막 OWNER 강등 400`() {
        asUser("alice")
        approveUser("alice")
        val personal = wsRepo.save(Workspace.personal(com.flowlink.common.tenant.TenantContext.SHARED_FLOW_TENANT, "alice-legacy", "구 공간"))
        assertThrows(ForbiddenException::class.java) { ws.putMember(personal.id, "bob", WorkspaceMember.ROLE_EDITOR) }

        val teamId = UUID.fromString(ws.createTeam("가드팀").id)
        assertThrows(BadRequestException::class.java) { ws.putMember(teamId, "guest", WorkspaceMember.ROLE_EDITOR) }
        assertThrows(BadRequestException::class.java) { ws.putMember(teamId, "dev", WorkspaceMember.ROLE_EDITOR) }
        // 단독 OWNER 가 자신을 VIEWER 로 — 팀 잠금 방지
        assertThrows(BadRequestException::class.java) { ws.putMember(teamId, "alice", WorkspaceMember.ROLE_VIEWER) }
        // 다른 OWNER 를 세우면 강등 가능
        ws.putMember(teamId, "carol", WorkspaceMember.ROLE_OWNER)
        ws.putMember(teamId, "alice", WorkspaceMember.ROLE_VIEWER)
        assertEquals(WorkspaceMember.ROLE_VIEWER, ws.roleFor("alice", teamId))
    }

    @Test
    fun `사용자 삭제는 팀 멤버십만 정리하고 구 개인 데이터를 비공개로 보존한다`() {
        asUser("victim")
        approveUser("victim")
        val victimPersonal = wsRepo.save(Workspace.personal(com.flowlink.common.tenant.TenantContext.SHARED_FLOW_TENANT, "victim", "구 개인 데이터"))
        asUser("alice")
        approveUser("alice")
        val teamId = UUID.fromString(ws.createTeam("퍼지팀").id)
        ws.putMember(teamId, "victim", WorkspaceMember.ROLE_EDITOR)

        ws.purgeUser("victim") // 관리 콘솔 deleteUser 의 워크스페이스 정리부

        assertNull(ws.roleFor("victim", teamId)) // 멤버십 제거 — 재로그인해도 유령 접근 없음
        assertTrue(wsRepo.existsById(victimPersonal.id))
        assertNull(ws.roleFor("victim", victimPersonal.id))
        assertNull(ws.roleFor("dev", victimPersonal.id))
    }

    @Test
    fun `워크스페이스 export-import 라운드트립 - 폴더·플로우·목 이관, slug 자동 개명, VIEWER 가져오기 403`() {
        asUser("alice")
        approveUser("alice")
        val src = ws.createTeam("이전팀")
        val dst = ws.createTeam("이후팀")

        // 원본: 폴더 1 + 그 안의 flow 1(그래프 포함) + mock 1
        val folder = folderService.create("결제 폴더", null, src.id)
        val flow = flowService.create(CreateFlowRequest("이관 플로우", "설명", folder.id, src.id))
        flowService.saveVersion(flow.id, com.fasterxml.jackson.databind.ObjectMapper().readTree(
            """{"name":"이관 플로우","nodes":[{"id":"s1","type":"start"},{"id":"e1","type":"end"}],"edges":[{"id":"ed1","from":"s1","to":"e1"}]}"""), null)
        mockService.create(com.flowlink.mock.MockDtos.CreateMockServerRequest("이관 목", "transfer-mock", "HTTP", src.id))

        val bundle = transfer.export(src.id)
        assertEquals("flowlink-workspace", bundle.path("kind").asText())
        assertEquals(1, bundle.path("folders").size())
        assertEquals(1, bundle.path("flows").size())
        assertEquals(1, bundle.path("mocks").size())

        // 다른 공간의 동일 slug는 충돌하지 않는다. 대상 공간에서 다시 가져올 때만 개명한다.
        val r = transfer.import(dst.id, bundle)
        assertEquals(1, r.folders); assertEquals(1, r.flows); assertEquals(1, r.mocks)
        assertTrue(mockService.list(dst.id).any { it.slug == "transfer-mock" })
        val duplicate = transfer.import(dst.id, bundle)
        assertTrue(duplicate.warnings.any { it.contains("transfer-mock-2") })
        assertTrue(flowService.list(dst.id).any { it.name == "이관 플로우" })
        assertTrue(mockService.list(dst.id).any { it.slug == "transfer-mock-2" })
        assertTrue(folderService.list(dst.id).any { it.name == "결제 폴더" })
        // 원본 불변
        assertTrue(flowService.list(src.id).any { it.id == flow.id })

        // VIEWER 는 가져오기 403(내보내기는 읽기라 허용)
        ws.putMember(UUID.fromString(dst.id), "bob", WorkspaceMember.ROLE_VIEWER)
        asUser("bob")
        transfer.export(dst.id)
        assertThrows(ForbiddenException::class.java) { transfer.import(dst.id, bundle) }
        // 비멤버는 내보내기부터 403
        asUser("mallory")
        assertThrows(ForbiddenException::class.java) { transfer.export(dst.id) }
    }

    @Test
    fun moveSelectedFlowsTogetherWithinOneWorkspace() {
        asUser("alice")
        approveUser("alice")
        val team = ws.createTeam("결제 워크플로").id
        val other = ws.createTeam("정산 워크플로").id
        val target = folderService.create("승인 요청", null, team)
        val elsewhere = folderService.create("정산", null, other)
        fun create(space: String, name: String) = flowService.create(CreateFlowRequest(name, null, null, space)).id
        val pair = listOf(create(team, "승인"), create(team, "취소"))
        val third = create(other, "정산 조회")
        fun folders() = flowService.list(team).map { it.folderId }.toSet()
        for (invalid in listOf(emptyList(), pair + pair.first(), pair + third, pair + UUID.randomUUID())) {
            assertThrows(BadRequestException::class.java) { folderService.assignFlows(invalid, team, target.id) }
            assertEquals(setOf<UUID?>(null), folders())
        }
        assertThrows(BadRequestException::class.java) { folderService.assignFlows(pair, team, elsewhere.id) }
        folderService.assignFlows(pair.reversed(), team, target.id)
        assertEquals(setOf(target.id), folders())
        ws.putMember(UUID.fromString(team), "bob", WorkspaceMember.ROLE_VIEWER)
        asUser("bob")
        assertThrows(ForbiddenException::class.java) { folderService.assignFlows(pair, team, null) }
        asUser("alice")
        assertEquals(setOf(target.id), folders())
        folderService.assignFlows(pair, team, null)
        assertEquals(setOf<UUID?>(null), folders())
        val common = folderService.create("공용 승인", null, "public")
        val publicFlow = create("public", "공용 결제")
        folderService.assignFlows(listOf(publicFlow), "public", common.id)
        assertEquals(common.id, flowService.list("public").single { it.id == publicFlow }.folderId)
    }

    @Test
    fun moveAllMocksTogetherOrNone() {
        asUser("alice")
        approveUser("alice")
        val src = ws.createTeam("결제 일괄").id
        val other = ws.createTeam("영수증 일괄").id
        val folder = folderService.create("승인", null, src)
        val elsewhere = folderService.create("타 공간", null, other)
        fun create(space: String, slug: String) =
            mockService.create(com.flowlink.mock.MockDtos.CreateMockServerRequest("결제", slug, "HTTP", space)).id
        val pair = listOf(create(src, "pay-first"), create(src, "pay-second"))
        val third = create(other, "pay-third")
        fun count() = delivery.prepare(src, folder.id).data.path("mocks").size()
        for (invalid in listOf(emptyList(), pair + pair.first(), pair + third, pair + UUID.randomUUID())) {
            assertThrows(BadRequestException::class.java) { folderService.assignMocks(invalid, src, folder.id) }
            assertEquals(0, count())
        }
        assertThrows(BadRequestException::class.java) { folderService.assignMocks(pair, src, elsewhere.id) }
        assertEquals(0, count())
        folderService.assignMocks(pair.reversed(), src, folder.id)
        assertEquals(2, count())
        assertEquals(2L, folderService.list(src).single { it.id == folder.id }.mockCount)
        assertEquals(0L, folderService.list(other).single { it.id == elsewhere.id }.mockCount)
        assertEquals(2L, folderService.rename(folder.id, "승인 요청").mockCount)
        val parent = folderService.create("상위", null, src)
        assertEquals(2L, folderService.move(folder.id, parent.id).mockCount)
        assertEquals(0L, folderService.list(src).single { it.id == parent.id }.mockCount)
        ws.putMember(UUID.fromString(src), "bob", WorkspaceMember.ROLE_VIEWER)
        asUser("bob")
        assertEquals(2L, folderService.list(src).single { it.id == folder.id }.mockCount)
        assertThrows(ForbiddenException::class.java) { folderService.assignMocks(pair, src, null) }
        asUser("alice")
        assertEquals(2, count())
        folderService.assignMocks(pair, src, null)
        assertEquals(0, count())
        assertEquals(0L, folderService.list(src).single { it.id == folder.id }.mockCount)
    }

    @Test
    fun createMockInsideOwnFolderOnly() {
        asUser("alice")
        approveUser("alice")
        val source = ws.createTeam("결제").id
        val other = ws.createTeam("다른 작업").id
        val target = folderService.create("승인", null, source)
        val req = com.flowlink.mock.MockDtos.CreateMockServerRequest("결제", "pay-approval", "HTTP", source, target.id)
        val created = mockService.create(req)
        assertEquals(1, delivery.prepare(source, target.id).data.path("mocks").size())
        folderService.assignMock(created.id, source, null)
        assertEquals(0, delivery.prepare(source, target.id).data.path("mocks").size())
        assertThrows(BadRequestException::class.java) { mockService.create(req.copy(workspaceId = other)) }
        assertTrue(mockService.list(other).isEmpty())
    }

    @Test
    fun aCopiedMockCanStartDisabledBeforeItsRoutesAreSaved() {
        asUser("alice")
        approveUser("alice")
        val team = ws.createTeam("결제 검증").id
        val req = com.flowlink.mock.MockDtos.CreateMockServerRequest("원본", "pay-check", "HTTP", team)
        val source = mockService.create(req)
        assertTrue(source.enabled)
        val copy = mockService.create(req.copy(name = "복사본", slug = "pay-copy", enabled = false))
        assertFalse(copy.enabled)
        assertFalse(mockService.updateSpec(copy.id, source.spec).enabled)
        assertFalse(mockService.get(copy.id).enabled)
        assertTrue(mockService.get(source.id).enabled)
    }

    @Test
    fun mockLinksFollowLatestSavedWorkflowAndStayInTheirOwnWorkspace() {
        asUser("alice")
        approveUser("alice")
        val owner = ws.createTeam("결제 사용처").id
        val other = ws.createTeam("같은 주소를 쓰는 별도 결제").id
        val m = mockService.create(com.flowlink.mock.MockDtos.CreateMockServerRequest("승인", "same-payment", "HTTP", owner))
        val separate = mockService.create(com.flowlink.mock.MockDtos.CreateMockServerRequest("승인", "same-payment", "HTTP", other))
        val flow = flowService.create(CreateFlowRequest("카드 결제", null, null, owner))
        assertEquals(flowService.listVersions(flow.id).single().id, flow.currentVersionId)
        fun refs() = mockService.usages(owner)[m.id].orEmpty()
        fun save(fields: String) {
            val doc = """{"name":"카드 결제","nodes":[{"id":"s","type":"start"},
                {"id":"h","type":"http","method":"GET","path":"/approve",$fields},{"id":"e","type":"end"}],
                "edges":[{"id":"a","from":"s","to":"h"},{"id":"b","from":"h","to":"e"}]}"""
            val saved = flowService.saveVersion(flow.id, com.fasterxml.jackson.databind.ObjectMapper().readTree(doc), null)
            assertEquals(saved.id, flowService.get(flow.id).currentVersionId)
        }
        assertTrue(refs().isEmpty())
        save(""""executionAgent":"server","agentMock":"same-payment"""")
        assertEquals(flow.id, refs().single().id)
        assertEquals(owner, refs().single().workspaceId)
        assertTrue(mockService.usages(other)[separate.id].isNullOrEmpty())
        assertTrue(mockService.usedOutsideTransfer(setOf(m.id), emptySet()))
        assertTrue(!mockService.usedOutsideTransfer(setOf(m.id), setOf(flow.id)))
        save(""""executionAgent":"local","agentMock":"same-payment"""")
        assertTrue(refs().isEmpty())
        save(""""baseUrl":"http://localhost/mock/ws/$owner/same-payment-2"""")
        assertTrue(refs().isEmpty())
        save(""""baseUrl":"http://localhost/mock/ws/$owner/same-payment/approve"""")
        assertEquals(flow.id, refs().single().id)
        flowService.archive(flow.id)
        assertTrue(refs().isEmpty())
    }

    @Test
    fun `하위 폴더와 Mock을 복사하고 원본이 바뀌면 정리를 거부한다`() {
        asUser("alice")
        approveUser("alice")
        val src = ws.createTeam("출발지").id
        val dst = ws.createTeam("도착지").id
        val root = folderService.create("발송", null, src)
        val child = folderService.create("배송", root.id, src)
        val dest = folderService.create("대상", null, dst)
        folderService.create("제외", null, src)
        val mock = mockService.create(com.flowlink.mock.MockDtos.CreateMockServerRequest("조회", "parcel-query", "HTTP", src))
        folderService.assignMock(mock.id, src, child.id)
        val snapshot = delivery.prepare(src, root.id)
        val receipt = delivery.receive(dst, FolderDelivery.Import(snapshot.data, dest.id))
        assertEquals(2, receipt.folders)
        assertEquals(1, receipt.mocks)
        assertEquals(dest.id, folderService.list(dst).single { it.id == receipt.id }.parentId)
        val copy = delivery.prepare(dst, receipt.id).data
        assertEquals(copy.path("folders")[1].path("ref"), copy.path("mocks")[0].path("folderRef"))
        val duplicate = delivery.receive(dst, FolderDelivery.Import(snapshot.data))
        assertTrue(duplicate.warnings.any { "parcel-query-2" in it })
        folderService.rename(child.id, "배송 추적")
        assertThrows(BadRequestException::class.java) {
            delivery.finish(src, root.id, FolderDelivery.Approval(snapshot.revision, true))
        }
        assertEquals(3, folderService.list(src).size)
        assertEquals(mock.id, mockService.list(src).single().id)
    }

    @Test
    fun `뷰어의 폴더 정리와 쓰기 및 다른 공간의 Mock 배치를 거부한다`() {
        asUser("alice")
        approveUser("alice")
        val src = ws.createTeam("작업용 공간").id
        val other = ws.createTeam("별도 공간").id
        val root = folderService.create("작업", null, src)
        val mock = mockService.create(com.flowlink.mock.MockDtos.CreateMockServerRequest("외부", "outside-mock", "HTTP", other))
        assertThrows(BadRequestException::class.java) { folderService.assignMock(mock.id, src, root.id) }
        ws.putMember(UUID.fromString(src), "bob", WorkspaceMember.ROLE_VIEWER)
        asUser("bob")
        val pack = delivery.prepare(src, root.id)
        assertThrows(ForbiddenException::class.java) { delivery.receive(src, FolderDelivery.Import(pack.data)) }
        assertThrows(ForbiddenException::class.java) {
            delivery.finish(src, root.id, FolderDelivery.Approval(pack.revision, true))
        }
        asUser("mallory")
        assertThrows(ForbiddenException::class.java) { delivery.prepare(src, root.id) }
    }

    @Test
    fun `정의 하나라도 저장할 수 없으면 대상의 새 폴더도 롤백한다`() {
        asUser("alice")
        approveUser("alice")
        val src = ws.createTeam("출발").id
        val dst = ws.createTeam("비어 있는 도착지").id
        val root = folderService.create("자료", null, src)
        val pack = delivery.prepare(src, root.id)
        val flows = pack.data.path("flows") as com.fasterxml.jackson.databind.node.ArrayNode
        val flow = flows.addObject().put("name", "깨진 정의").put("folderRef", root.id.toString())
        val nodes = flow.putObject("graph").putArray("nodes")
        val invalid = nodes.addObject().put("id", "a").put("type", "unknown")
        assertThrows(BadRequestException::class.java) { delivery.receive(dst, FolderDelivery.Import(pack.data)) }
        invalid.put("type", "start")
        nodes.addObject().put("id", "a").put("type", "end")
        assertThrows(BadRequestException::class.java) { delivery.receive(dst, FolderDelivery.Import(pack.data)) }
        assertTrue(folderService.list(dst).isEmpty())
        assertTrue(flowService.list(dst).isEmpty())
    }

    @Test
    fun `resolveId - public과 빈 값은 null, 엉뚱한 값은 400`() {
        assertNull(ws.resolveId(null))
        assertNull(ws.resolveId("public"))
        assertNull(ws.resolveId("  "))
        assertThrows(ForbiddenException::class.java) { ws.resolveId("local") }
        val u = UUID.randomUUID()
        assertEquals(u, ws.resolveId(u.toString()))
        assertThrows(BadRequestException::class.java) { ws.resolveId("not-a-uuid") }
    }
}

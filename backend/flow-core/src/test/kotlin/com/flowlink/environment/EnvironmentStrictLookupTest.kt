package com.flowlink.environment

import com.fasterxml.jackson.databind.ObjectMapper
import com.flowlink.common.error.BadRequestException
import com.flowlink.common.json.JsonService
import com.flowlink.common.tenant.TenantContext
import com.flowlink.core.domain.Environment
import com.flowlink.core.repository.EnvironmentRepository
import com.flowlink.core.repository.FlowRepository
import com.flowlink.settings.SettingsService
import com.flowlink.workspace.ResourceWorkspace
import com.flowlink.workspace.WorkspaceService
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.junit.jupiter.api.extension.ExtendWith
import org.mockito.Mockito.mock
import org.mockito.Mockito.verify
import org.mockito.Mockito.verifyNoInteractions
import org.mockito.Mockito.verifyNoMoreInteractions
import org.mockito.Mockito.`when`
import org.springframework.boot.test.system.CapturedOutput
import org.springframework.boot.test.system.OutputCaptureExtension
import java.util.Optional
import java.util.UUID

class EnvironmentStrictLookupTest {
    private val tenant = "lookup-tenant"
    private val team = UUID.randomUUID()
    private val repo = mock(EnvironmentRepository::class.java)
    private val workspace = mock(WorkspaceService::class.java)
    private val service = EnvironmentService(
        repo, mock(FlowRepository::class.java), mock(SettingsService::class.java),
        workspace, JsonService(ObjectMapper()), ResourceWorkspace(workspace),
    )

    @BeforeEach
    fun setUp() {
        TenantContext.setTenantId(tenant)
        `when`(workspace.supportsWorkspace(null)).thenReturn(true)
        `when`(workspace.supportsWorkspace(team)).thenReturn(true)
    }

    @AfterEach
    fun clearTenant() = TenantContext.clear()

    private fun store(scope: String, raw: String) {
        val entry = Environment.create(tenant, "QA", raw).also { it.workspaceKey = scope }
        `when`(repo.findByTenantIdAndWorkspaceKeyAndName(tenant, scope, "QA")).thenReturn(Optional.of(entry))
    }

    @Test
    fun `환경 미선택은 조회 없이 빈 변수를 반환한다`() {
        assertThat(service.requireVars(null)).isEmpty()
        assertThat(service.requireVars("  ", team)).isEmpty()
        verifyNoInteractions(repo)
    }

    @Test
    fun `공용과 팀의 같은 이름은 각각 해당 공간에서 한 번만 읽는다`() {
        store("public", """{"origin":"public"}""")
        store(team.toString(), """{"origin":"team"}""")

        assertThat(service.requireVars(" QA ")).isEqualTo(mapOf("origin" to "public"))
        assertThat(service.requireVars("QA", team)).isEqualTo(mapOf("origin" to "team"))
        verify(repo).findByTenantIdAndWorkspaceKeyAndName(tenant, "public", "QA")
        verify(repo).findByTenantIdAndWorkspaceKeyAndName(tenant, team.toString(), "QA")
        verifyNoMoreInteractions(repo)
    }

    @Test
    fun `팀에 없는 환경은 같은 이름의 공용 환경으로 대체하지 않는다`() {
        store("public", """{"origin":"public"}""")

        val error = assertThrows<BadRequestException> { service.requireVars("QA", team) }
        assertThat(error.message).contains("QA")
        verify(repo).findByTenantIdAndWorkspaceKeyAndName(tenant, team.toString(), "QA")
        verifyNoMoreInteractions(repo)
    }

    @Test
    fun `저장된 빈 객체는 유효하지만 JSON null은 거부한다`() {
        store("public", "{}")
        assertThat(service.requireVars("QA")).isEmpty()
        for (raw in listOf("null", """{"baseUrl":null}""", """{"url":{"bad":1}}""", "[]")) {
            store("public", raw)
            assertThrows<BadRequestException> { service.requireVars("QA") }
        }
    }

    @Test
    @ExtendWith(OutputCaptureExtension::class)
    fun `손상된 환경의 값은 예외와 로그에 남지 않는다`(output: CapturedOutput) {
        val marker = "PrivateEnvironmentValue"
        store("public", """{"token":$marker}""")

        val error = assertThrows<BadRequestException> { service.requireVars("QA") }
        assertThat(error.stackTraceToString()).doesNotContain(marker)
        assertThat(output.all).doesNotContain(marker)
    }
}

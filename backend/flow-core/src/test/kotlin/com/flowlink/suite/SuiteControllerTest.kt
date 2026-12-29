package com.flowlink.suite

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.fasterxml.jackson.module.kotlin.readValue
import com.flowlink.agent.CentralResourceIdentity
import com.flowlink.common.error.BadRequestException
import com.flowlink.common.tenant.TenantContext.SHARED_FLOW_TENANT
import com.flowlink.core.domain.ExecutionStatus
import com.flowlink.core.domain.Flow
import com.flowlink.core.repository.FlowRepository
import com.flowlink.execution.ExecutionService
import com.flowlink.execution.dto.ExecutionDetail
import com.flowlink.execution.dto.RunRequest
import com.flowlink.suite.SuiteController.SuiteRunRequest
import com.flowlink.workspace.WorkspaceService
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.mockito.Mockito.*
import java.util.Optional
import java.util.UUID

class SuiteControllerTest {
    private val mapper = jacksonObjectMapper()
    private val flows = mock(FlowRepository::class.java)
    private val executions = mock(ExecutionService::class.java)
    private val workspace = mock(WorkspaceService::class.java)
    private val controller = SuiteController(flows, executions, workspace)
    private val flow = Flow.create(SHARED_FLOW_TENANT, "first", null)
    private val snapshot = mapper.readTree("""{"url":"private-pc-value"}""")

    init {
        `when`(workspace.currentUsername()).thenReturn("alice")
        `when`(workspace.roleFor("alice", null)).thenReturn("EDITOR")
        `when`(flows.findByIdAndTenantId(flow.id, SHARED_FLOW_TENANT)).thenReturn(Optional.of(flow))
    }

    private fun expectRun(flow: Flow, request: RunRequest) {
        val detail = mock(ExecutionDetail::class.java)
        `when`(detail.id).thenReturn(request.clientExecutionId ?: UUID.randomUUID())
        `when`(detail.status).thenReturn(ExecutionStatus.RUNNING)
        `when`(executions.run(flow.id, request)).thenReturn(detail)
    }

    @Test fun `legacy JSON retains workspace lookup and deduplicates selected flows`() {
        val request = mapper.readValue<SuiteRunRequest>("""{"flowIds":["${flow.id}","${flow.id}"],"envName":"QA"}""")
        expectRun(flow, RunRequest(null, null, "QA", null))
        assertThat(controller.run(request).single().status).isEqualTo("RUNNING")
    }

    @Test fun `folder pins server identity for each readable flow and discards stale PC values before dispatch`() {
        val folder = UUID.randomUUID()
        val second = Flow.create(SHARED_FLOW_TENANT, "second", null)
        val hidden = Flow.create(SHARED_FLOW_TENANT, "hidden", null).apply { workspaceId = UUID.randomUUID() }
        `when`(flows.findByTenantIdAndFolderIdAndArchivedFalse(SHARED_FLOW_TENANT, folder))
            .thenReturn(listOf(flow, hidden, second))
        `when`(workspace.localRuntime).thenReturn(true)
        val identity = CentralResourceIdentity("https://example.org", "alice")
        val ids = mapOf(flow.id to UUID.randomUUID(), second.id to UUID.randomUUID())
        val request = SuiteRunRequest(folderId = folder, clientRunIds = ids, envName = "QA",
            envSource = "server", resourceIdentity = identity, resourceWorkspaceId = "public", env = snapshot)
        val expected = RunRequest(null, null, "QA", null, envSource = "server", resourceIdentity = identity,
            resourceWorkspaceId = "public", clientExecutionId = ids[flow.id])
        `when`(executions.run(flow.id, expected)).thenThrow(BadRequestException("private-pc-value"))
        expectRun(second, expected.copy(clientExecutionId = ids[second.id]))

        assertThat(controller.plan(request).map { it.id }).containsExactly(flow.id, second.id)
        verifyNoInteractions(executions)
        val items = controller.run(request)
        assertThat(items.map { it.flowId }).containsExactly(flow.id, second.id)
        assertThat(items.map { it.status }).containsExactly("REJECTED", "RUNNING")
        assertThat(items.first().error).doesNotContain("private-pc-value")
        assertThat(items.last().executionId).isEqualTo(ids[second.id])
        verify(executions).run(flow.id, expected)
        verify(executions).run(second.id, expected.copy(clientExecutionId = ids[second.id]))
        verifyNoMoreInteractions(executions)
    }

    @Test fun `suite forwards the reviewed version and destination settings for each flow`() {
        val bindings = mapOf("server:public" to "QA")
        val request = SuiteRunRequest(flowIds = listOf(flow.id), versionNos = mapOf(flow.id to 3), agentEnvironments = bindings)
        val expected = RunRequest(null, null, null, 3, agentEnvironments = bindings)
        expectRun(flow, expected)
        assertThat(controller.run(request).single().status).isEqualTo("RUNNING")
        verify(executions).run(flow.id, expected)
    }

    @Test fun `server requires a device and explicit PC object while desktop reads its own store`() {
        val request = SuiteRunRequest(flowIds = listOf(flow.id), envName = "QA", envSource = "local", env = snapshot)
        for (invalid in listOf(request, request.copy(agentDeviceId = "server"),
            request.copy(agentDeviceId = "pc", env = null), request.copy(agentDeviceId = "pc", env = mapper.createArrayNode()))) {
            assertThat(controller.run(invalid).single().status).isEqualTo("REJECTED")
        }
        verifyNoInteractions(executions)
        expectRun(flow, RunRequest(null, snapshot, "QA", null, agentDeviceId = "pc", envSource = "local"))
        assertThat(controller.run(request.copy(agentDeviceId = "pc")).single().status).isEqualTo("RUNNING")
        `when`(workspace.localRuntime).thenReturn(true)
        expectRun(flow, RunRequest(null, null, "QA", null, envSource = "local"))
        assertThat(controller.run(request).single().status).isEqualTo("RUNNING")
    }

    @Test fun `duplicate client execution IDs reject the whole request before dispatch`() {
        val id = UUID.randomUUID()
        val request = SuiteRunRequest(flowIds = listOf(flow.id), clientRunIds = mapOf(flow.id to id, UUID.randomUUID() to id))
        assertThrows<BadRequestException> { controller.run(request) }
        verifyNoInteractions(executions)
    }
}

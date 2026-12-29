package com.flowlink.agent

import com.flowlink.common.error.BadRequestException
import com.flowlink.common.host.LocalServerConnection
import com.flowlink.common.host.LocalServerIdentity
import com.flowlink.common.host.LocalServerResources
import com.flowlink.core.graph.GraphNode
import com.flowlink.environment.EnvironmentService
import com.flowlink.execution.engine.FlowExecutor
import com.flowlink.protocol.ProtocolDtos.PreviewResult
import com.flowlink.secret.SecretService
import com.flowlink.workspace.WorkspaceService
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.mockito.Mockito.*
import org.springframework.beans.factory.support.DefaultListableBeanFactory
import java.util.UUID

class AgentPreviewControllerTest {
    private val workspace = mock(WorkspaceService::class.java)
    private val environments = mock(EnvironmentService::class.java)
    private val secrets = mock(SecretService::class.java)
    private val executor = mock(AgentNodeExecutor::class.java)
    private val engine = mock(FlowExecutor::class.java)
    private val connection = mock(LocalServerConnection::class.java)
    private val central = mock(LocalServerResources::class.java)
    private val team = UUID.randomUUID()
    private val node = mock(GraphNode::class.java)
    private val request = AgentPreviewController.Inspection(node, team.toString(), "QA",
        envSource = "server", env = mapOf("origin" to "caller"))
    private val controller: AgentPreviewController

    init {
        val beans = DefaultListableBeanFactory()
        beans.registerSingleton("connection", connection)
        beans.registerSingleton("central", central)
        controller = AgentPreviewController(executor, engine, workspace, environments, secrets,
            beans.getBeanProvider(LocalServerConnection::class.java), beans.getBeanProvider(LocalServerResources::class.java))
        `when`(workspace.currentUsername()).thenReturn("alice")
        `when`(workspace.resolveId(team.toString())).thenReturn(team)
    }

    private fun previewWith(vars: Map<String, String>) {
        `when`(engine.previewTcp(node, team, vars, emptyMap(), null)).thenReturn(PreviewResult(0, "", "", emptyList(), emptyList()))
    }

    @Test fun `서버 환경은 공용에서 한 번 읽고 전문은 기존 팀 범위를 유지한다`() {
        val vars = mapOf("origin" to "public")
        `when`(environments.requireVars("QA", null)).thenReturn(vars)
        previewWith(vars)
        controller.tcpResources(request)
        verify(workspace).requireWrite("alice", team)
        verify(environments).requireVars("QA", null)
        verifyNoMoreInteractions(environments)
        verify(engine).previewTcp(node, team, vars, emptyMap(), null)
    }

    @Test fun `출처가 없는 기존 요청은 팀 환경을 사용한다`() {
        val vars = mapOf("origin" to "team")
        `when`(environments.requireVars("QA", team)).thenReturn(vars)
        previewWith(vars)
        controller.tcp(node, team.toString(), "QA")
        verify(engine).previewTcp(node, team, vars, emptyMap(), null)
    }

    @Test fun `서버 환경 조회 실패 시 요청 값으로 대체하지 않는다`() {
        `when`(environments.requireVars("QA", null)).thenThrow(BadRequestException("조회 실패"))
        assertThrows<BadRequestException> { controller.tcpResources(request) }
        verifyNoInteractions(engine, secrets)
    }

    @Test fun `서버에서 PC 환경을 선택하면 전달된 값이 필요하다`() {
        val local = request.copy(envSource = "local")
        assertThrows<IllegalArgumentException> { controller.tcpResources(local.copy(env = null)) }
        val vars = mapOf("origin" to "caller")
        previewWith(vars)
        controller.tcpResources(local)
        verify(engine).previewTcp(node, team, vars, emptyMap(), null)
        verifyNoInteractions(environments, central)
    }

    @Test fun `공용 전문을 쓰지 않아도 PC에서 서버 환경을 읽기 전에 계정을 확인한다`() {
        `when`(workspace.localRuntime).thenReturn(true)
        `when`(connection.connectionIdentity()).thenReturn(LocalServerIdentity("https://server.example", "alice", true))
        val stale = CentralResourceIdentity("https://server.example", "bob")
        assertThrows<BadRequestException> { controller.tcpResources(request.copy(resourceIdentity = stale)) }
        verifyNoInteractions(central, environments, engine)
    }

    @Test fun `서버 검증과 진단에는 PC 환경 선택 시에만 요청 값을 전달한다`() {
        `when`(executor.runtime).thenReturn("server")
        controller.inspect(request)
        controller.inspect(request.copy(envSource = "local"))
        verify(executor).inspect(node, team.toString(), "QA", null, null, "server", null)
        verify(executor).targetDiagnostics(node, team.toString(), "QA", null, null, "server", null)
        verify(executor).inspect(node, team.toString(), "QA", null, null, "local", request.env)
        verify(executor).targetDiagnostics(node, team.toString(), "QA", null, null, "local", request.env)
    }
}

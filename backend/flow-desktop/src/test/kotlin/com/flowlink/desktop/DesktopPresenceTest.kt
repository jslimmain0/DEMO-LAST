package com.flowlink.desktop

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.mock.mockito.MockBean
import org.springframework.context.ApplicationContext
import org.springframework.test.context.ActiveProfiles
import org.springframework.test.context.TestPropertySource
import org.springframework.test.context.junit.jupiter.web.SpringJUnitWebConfig
import org.springframework.web.servlet.handler.AbstractUrlHandlerMapping
import org.springframework.web.socket.server.support.WebSocketHttpRequestHandler

@SpringJUnitWebConfig(DesktopPresence::class)
@ActiveProfiles("desktop")
@TestPropertySource(properties = ["server.port=18183"])
class DesktopPresenceTest {
    @MockBean lateinit var connection: DesktopConnection

    @Test fun `서버 워크플로 공동 편집 요청은 앱의 HTML 대신 웹소켓 중계기로 간다`(
        @Autowired context: ApplicationContext,
    ) {
        val handler = context.getBean("webSocketHandlerMapping", AbstractUrlHandlerMapping::class.java)
            .handlerMap["/remote/ws/presence"]
        assertThat(handler).isInstanceOf(WebSocketHttpRequestHandler::class.java)
    }
}

package com.flowlink.workspace

import org.junit.jupiter.api.Assertions.assertSame
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.CsvSource
import org.mockito.Mockito.mock
import org.mockito.Mockito.times
import org.mockito.Mockito.verify
import org.mockito.Mockito.`when`
import org.springframework.dao.DataIntegrityViolationException
import java.sql.SQLException

class WorkspaceListRetryTest {
    private val service = mock(WorkspaceService::class.java)
    private val controller = WorkspaceController(service, mock(WorkspaceTransferService::class.java))

    private fun conflict(state: String, code: Int) =
        DataIntegrityViolationException("commit", RuntimeException(SQLException("constraint", state, code)))

    @ParameterizedTest
    @CsvSource("23505,23505", "23000,1")
    fun `first session duplicate returns the new transaction's authorized list`(state: String, code: Int) {
        val visible = listOf(WorkspaceView("public", "공용", "PUBLIC", "EDITOR", false))
        `when`(service.listMine()).thenThrow(conflict(state, code)).thenReturn(visible)
        assertSame(visible, controller.list())
        verify(service, times(2)).listMine()
    }

    @Test
    fun `other integrity failures propagate immediately`() {
        val failure = conflict("23000", 1400)
        `when`(service.listMine()).thenThrow(failure)
        assertSame(failure, assertThrows<DataIntegrityViolationException> { controller.list() })
        verify(service).listMine()
    }

    @Test
    fun `a second conflict propagates`() {
        val again = conflict("23505", 23505)
        `when`(service.listMine()).thenThrow(conflict("23505", 23505)).thenThrow(again)
        assertSame(again, assertThrows<DataIntegrityViolationException> { controller.list() })
        verify(service, times(2)).listMine()
    }
}

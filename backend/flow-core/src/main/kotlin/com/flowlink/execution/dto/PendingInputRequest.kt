package com.flowlink.execution.dto

import com.flowlink.core.graph.WaitField

/**
 * input 노드에 도착했을 때 해당 입력 페이지를 구성하는 명세.
 * 사용자가 confirm 하면 [ResumeRequest.formValues] 로 값이 돌아와 노드 출력이 된다.
 * [InputField.type] 은 입력 형식이다. 선택형은 표시 이름과 전송 값을 분리한다.
 */
data class PendingInputRequest(
    val nodeId: String?,
    val nodeName: String?,
    val message: String?,
    val fields: List<InputField>
) {
    data class InputField(
        val key: String?, val label: String?, val type: String?,
        val options: List<WaitField.Option>? = null, val required: Boolean? = null,
        val min: java.math.BigDecimal? = null, val max: java.math.BigDecimal? = null, val integer: Boolean? = null,
    )
}

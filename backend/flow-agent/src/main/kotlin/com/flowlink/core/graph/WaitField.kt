package com.flowlink.core.graph

import com.fasterxml.jackson.annotation.JsonIgnoreProperties
import java.math.BigDecimal

/** input 노드에서 요청하는 입력 한 개. 이전 문자열·숫자·boolean·JSON 명세는 그대로 읽는다. */
@JsonIgnoreProperties(ignoreUnknown = true)
data class WaitField(
    val id: String?,
    val key: String?,
    val label: String?,
    val type: String?,
    val options: List<Option>? = null,
    val required: Boolean? = null,
    val min: BigDecimal? = null,
    val max: BigDecimal? = null,
    val integer: Boolean? = null,
) {
    @JsonIgnoreProperties(ignoreUnknown = true)
    data class Option(val label: String, val value: String = "", val selected: Boolean = false)

    fun choices(): List<Option>? {
        if (type != "select" && type != "radio" && type != "multiselect") return null
        return options.orEmpty().map {
            val label = it.label.trim()
            it.copy(label = label, value = it.value.trim().ifEmpty { label })
        }
    }

    fun validChoices(choices: List<Option>): Boolean =
        choices.isNotEmpty() && choices.all { it.label.isNotEmpty() } &&
            choices.distinctBy { it.value }.size == choices.size &&
            (type == "multiselect" || choices.count { it.selected } <= 1)

    fun validRange(): Boolean = type != "number" || min == null || max == null ||
        (min <= max && (integer != true || min.setScale(0, java.math.RoundingMode.CEILING) <= max))

    /** 기존의 자유 입력은 그대로 유지한다. 새 유효성 조건은 실행 시점의 정의로 확인한다. */
    fun accepts(value: Any?): Boolean {
        if (required == true && (value == null || (value is String && value.isBlank()))) return false
        if (type == "number" && (required == true || min != null || max != null || integer == true)) {
            val number = (value as? Number)?.toString()?.toBigDecimalOrNull() ?: return false
            return (min == null || number >= min) && (max == null || number <= max) &&
                (integer != true || number.stripTrailingZeros().scale() <= 0)
        }
        val choices = choices() ?: return true
        if (!validChoices(choices)) return false
        val allowed = choices.mapTo(hashSetOf()) { it.value }
        if (type != "multiselect") return value is String && value in allowed
        return value is List<*> && value.isNotEmpty() && value.size <= allowed.size &&
            value.all { it is String && it in allowed } && value.distinct().size == value.size
    }
}

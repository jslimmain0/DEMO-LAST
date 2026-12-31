package com.flowlink.mcp

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.node.JsonNodeFactory
import com.fasterxml.jackson.databind.node.ObjectNode
import java.time.LocalDate

/** 잘못된 답으로 대기 상태를 소비하지 않는다. 원문 입력값은 오류에 포함하지 않는다. */
internal object McpInputAnswers {
    private val choices = setOf("select", "radio", "multiselect")

    fun checked(pending: JsonNode, values: JsonNode?): ObjectNode {
        val input = values ?: JsonNodeFactory.instance.objectNode()
        require(input.isObject) { "values는 현재 단계의 입력 키를 담은 객체여야 합니다." }
        val fields = pending.path("fields").filter { !it.path("key").asText("").isBlank() }
        val byKey = fields.associateBy { it.path("key").asText() }
        require(byKey.size == fields.size) { "입력 단계의 키가 중복됩니다. 워크플로 정의를 확인하세요." }
        require(input.fieldNames().asSequence().all(byKey::containsKey)) {
            "현재 단계에 없는 입력이 있습니다. execution_get의 pendingInput.fields를 확인하세요."
        }
        val result = JsonNodeFactory.instance.objectNode()
        for ((key, field) in byKey) {
            val type = field.path("type").asText("string")
            val required = field.path("required").asBoolean(type in choices || type == "number")
            val value = input[key]
            if (value == null) {
                require(!required) { "$key 항목이 필요합니다." }
                continue
            }
            require(!required || !value.isNull && !(value.isTextual && value.asText().isBlank())) { "$key 값을 입력하세요." }
            when (type) {
                "select", "radio" -> result.put(key, code(field, value))
                "multiselect" -> {
                    require(value.isArray && !value.isEmpty) { "$key 항목은 선택 코드의 배열로 전달하세요." }
                    val codes = value.map { code(field, it) }
                    require(codes.distinct().size == codes.size) { "$key 항목에서 같은 선택지를 두 번 지정할 수 없습니다." }
                    val output = result.putArray(key)
                    codes.forEach { output.add(it) }
                }
                else -> {
                    when (type) {
                        "number" -> {
                            require(value.isNumber && value.asDouble().isFinite()) { "$key 항목은 JSON 숫자로 전달하세요." }
                            val number = value.decimalValue()
                            if (field.path("integer").asBoolean())
                                require(number.stripTrailingZeros().scale() <= 0) { "$key 항목은 정수여야 합니다." }
                            field.get("min")?.takeIf(JsonNode::isNumber)?.let {
                                require(number >= it.decimalValue()) { "$key 항목은 $it 이상이어야 합니다." }
                            }
                            field.get("max")?.takeIf(JsonNode::isNumber)?.let {
                                require(number <= it.decimalValue()) { "$key 항목은 $it 이하여야 합니다." }
                            }
                        }
                        "boolean" -> require(value.isBoolean) { "$key 항목은 true 또는 false로 전달하세요." }
                        "date" -> require(value.isTextual && ((!required && value.textValue().isEmpty()) ||
                            runCatching { LocalDate.parse(value.textValue()) }.isSuccess)) { "$key 날짜를 YYYY-MM-DD 형식으로 입력하세요." }
                        "string", "textarea" -> require(value.isTextual) { "$key 항목은 문자열로 전달하세요." }
                    }
                    result.set<JsonNode>(key, value)
                }
            }
        }
        return result
    }

    /** '01' 코드는 숫자로 변환하지 않는다. 이름을 받은 경우에는 유일하게 일치할 때만 변환한다. */
    private fun code(field: JsonNode, value: JsonNode): String {
        val key = field.path("key").asText()
        require(value.isTextual) { "$key 선택 코드를 문자열로 전달하세요." }
        val options = field.path("options").map { item ->
            val label = item.path("label").asText("").trim()
            label to item.path("value").asText("").trim().ifEmpty { label }
        }
        require(options.all { it.first.isNotBlank() } && options.distinctBy { it.second }.size == options.size) {
            "$key 선택지의 이름과 중복 코드를 확인하세요."
        }
        val requested = value.textValue()
        return options.firstOrNull { it.second == requested }?.second
            ?: options.singleOrNull { it.first == requested }?.second
            ?: throw IllegalArgumentException("$key 선택지를 확인하세요. pendingInput.fields의 options.value를 사용하세요.")
    }
}

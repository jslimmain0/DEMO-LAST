package com.flowlink.definition.dto

import com.fasterxml.jackson.databind.JsonNode
import jakarta.validation.constraints.Positive
import jakarta.validation.constraints.Size
import java.util.UUID

/** graph 생략 시 저장된 현재 버전에 page 수정만 적용한다. */
data class AuthorFlowRequest(
    val workspaceId: String,
    val id: UUID? = null,
    @field:Positive val expectedVersion: Int? = null,
    @field:Size(max = 255) val name: String? = null,
    val folderId: UUID? = null,
    @field:Size(max = 500) val note: String? = null,
    val graph: JsonNode? = null,
    val page: JsonNode? = null,
    val dryRun: Boolean = false,
)

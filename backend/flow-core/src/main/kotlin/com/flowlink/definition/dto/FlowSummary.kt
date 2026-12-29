package com.flowlink.definition.dto

import com.flowlink.core.domain.Flow
import java.time.Instant
import java.util.UUID

/** 한 실행에서 거치는 입력 노드 수. 시작 전 입력 화면(inputCount)은 별도로 센다. */
data class InputStepRange(val min: Int, val max: Int)

/**
 * 대시보드 목록용 요약. nodeCount/nodeTypes 로 카드 미리보기를 목록 한 번에 그려(카드별 graph 재조회 N+1 제거),
 * nodeText 로 노드 내용(이름/URL/조건 등) 가로지르기 검색.
 */
data class FlowSummary(
    val id: UUID,
    val name: String,
    val description: String?,
    val currentVersion: Int,
    val folderId: UUID?,
    val updatedAt: Instant,
    val nodeCount: Int = 0,
    val nodeTypes: List<String> = emptyList(),
    val nodeCats: List<String> = emptyList(), // 노드 카테고리(cat ?: type) — 미리보기 색상 보존(auth/bank/card 등)
    val nodeText: String? = null,
    val screenTitle: String? = null,
    val inputCount: Int = 0,
    /** 시작에서 이어진 경로의 HTTP/TCP 요청 위치와 입력 단계. 시작 화면의 필드 수와 구분한다. */
    val requestAgents: List<String>? = null,
    val inputStepCount: Int? = null,
    val hasTask: Boolean? = null,
    val inputStepRange: InputStepRange? = null
) {
    companion object {
        @JvmStatic
        fun from(f: Flow): FlowSummary =
            FlowSummary(
                f.id, f.name, f.description,
                f.currentVersion, f.folderId, f.updatedAt
            )
    }
}

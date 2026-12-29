import type { GraphNode, RequestAgent } from '../api/types'

export const requestNames: Record<RequestAgent, string> = { local: '내 PC', server: '서버', browser: '브라우저' }

export function requestAgent(node: Pick<GraphNode, 'type' | 'reqMode' | 'executionAgent'>, owner: 'local' | 'server'): RequestAgent | undefined {
  if (node.type !== 'http' && node.type !== 'tcp') return
  if (node.type === 'http' && node.reqMode === 'client') return 'browser'
  return node.executionAgent ?? owner
}

/** 분기 전체에 설정된 요청 위치. 환경 변수 출처나 화면의 정렬 순서에 좌우되지 않는다. */
export function requestLabel(agents?: RequestAgent[] | null) {
  return (['local', 'server', 'browser'] as const).filter(a => agents?.includes(a)).map(a => requestNames[a]).join(' · ')
}

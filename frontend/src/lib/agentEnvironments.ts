import type { GraphNode } from '../api/types'
import type { WorkspaceOrigin, useWorkspace } from '../app/WorkspaceContext'

export function destinationWorkspace(scope: ReturnType<typeof useWorkspace>, agent: WorkspaceOrigin, node?: GraphNode | null) {
  if (agent === 'local') return scope.workspaces.find(w => w.origin === 'local')?.id ?? 'local'
  return node?.agentWorkspaceId ?? (scope.current.origin === 'server' ? scope.current.id : 'public')
}

export type AgentEnvironmentMap = Record<string, string>
export function destinationKey(agent: WorkspaceOrigin, workspaceId: string) {
  return agent === 'local' ? 'local' : `server:${workspaceId || 'public'}`
}

/** 빈 문자열도 실행 위치의 공통 환경을 지정한 예외다. */
export function destinationOverride(node: GraphNode, agent: WorkspaceOrigin, workspaceId: string, mapping: AgentEnvironmentMap) {
  if (node.type !== 'tcp' && !(node.type === 'http' && node.reqMode !== 'client')) return
  if (node.agentEnvironment != null) return { name: node.agentEnvironment, source: '노드에서 지정' }
  const key = destinationKey(agent, workspaceId)
  if (Object.hasOwn(mapping, key)) return { name: mapping[key], source: '이 PC의 연결 설정' }
}

export function agentEnvironmentSource(node: GraphNode, agent: WorkspaceOrigin, workspaceId: string, workflowSource: WorkspaceOrigin, mapping: AgentEnvironmentMap): WorkspaceOrigin {
  return destinationOverride(node, agent, workspaceId, mapping) ? agent : workflowSource
}

/** 실행 위치와 관계없이 워크플로에서 선택한 출처와 이름을 함께 상속한다. */
export function resolveAgentEnvironment(node: GraphNode, agent: WorkspaceOrigin, workspaceId: string, _owner: { origin: WorkspaceOrigin; id: string }, stage: string | null, mapping: AgentEnvironmentMap) {
  return destinationOverride(node, agent, workspaceId, mapping) ?? {
    name: stage ?? '', source: node.type === 'transform' ? '중앙 플러그인 · 워크플로 환경' : '워크플로 선택 환경',
  }
}

export function targetReferenceLabel(node: GraphNode) {
  if (node.agentMock) return `Mock · ${node.agentMock}`
  if (node.type === 'tcp' && node.tcpPortEnvKey) return `환경 포트 · ${node.tcpPortEnvKey}`
  return '워크플로 주소'
}

import type { FlowGraph } from '../api/types'
import type { WorkspaceOrigin } from '../app/WorkspaceContext'
import { keysFor } from '../work/model'
import { destinationOverride, type AgentEnvironmentMap } from './agentEnvironments'
import { reachableNodes } from './reachable'

/** 실제로 실행될 노드 중 워크플로 환경에서 변수를 가져오는 노드만 선택을 요구한다. */
export function needsEnvironment(
  graph: FlowGraph,
  owner: { id: string; origin: WorkspaceOrigin },
  bindings: AgentEnvironmentMap,
) {
  return reachableNodes(graph).some(node => {
    const agent = node.executionAgent ?? owner.origin
    const workspace = node.agentWorkspaceId ?? (owner.origin === 'server' ? owner.id : 'public')
    if (destinationOverride(node, agent, workspace, bindings)) return false
    return keysFor([node], 'env').length > 0
  })
}

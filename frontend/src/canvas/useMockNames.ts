import { useQuery } from '@tanstack/react-query'
import type { Node } from '@xyflow/react'
import type { useWorkspace } from '../app/WorkspaceContext'
import { useAuth } from '../auth/AuthContext'
import { destinationWorkspace } from '../lib/agentEnvironments'
import { asGraphNode } from './graphAdapter'

const once = { staleTime: 30_000, refetchOnWindowFocus: false, refetchInterval: false, retry: false } as const

/** 새로 연 캔버스에서만 필요한 실행 위치의 목록을 채운다. 각 노드는 같은 캐시에서 읽기 권한과 공간을 확인한다. */
export function useMockNames(nodes: Node[], scope: ReturnType<typeof useWorkspace>, active: boolean) {
  const { desktop } = useAuth()
  const localId = destinationWorkspace(scope, 'local')
  let local = false, server = false
  if (active) for (const item of nodes) {
    const n = asGraphNode(item.data)
    if (item.hidden || n.collapsed || !n.agentMock || (n.type !== 'tcp' && (n.type !== 'http' || n.reqMode === 'client'))) continue
    if ((n.executionAgent ?? scope.current.origin) === 'local') local = true
    else server = true
    if (local && server) break
  }
  useQuery({
    ...once, queryKey: ['mock-fleet', 'local', localId], enabled: local && !!desktop,
    queryFn: () => scope.agentApi('local', localId).mocksApi.fleet(),
  })
  useQuery({
    ...once, queryKey: ['mock-fleet', 'server', scope.remoteKey], enabled: server && scope.connected,
    queryFn: () => scope.agentApi('server', 'public').mocksApi.fleet(),
  })
}

import type { GraphNode, HttpMethod, MockFleet, MockFleetServer, MockServerDetail, WorkspaceRole } from '../api/types'
import { byName, compareNames } from '../lib/catalog'
import { type foldersById, matches } from './model'

type Folders = ReturnType<typeof foldersById>
export function mockChoices(servers: MockFleetServer[], workspace: string, type: string, folders: Folders | undefined,
  current: string | undefined | null, selected: string, search: string) {
  const choices = []
  for (const mock of servers) {
    if (!mock.readable || mock.workspaceId !== workspace) continue
    if (type === 'tcp' ? mock.kind === 'HTTP' : mock.kind === 'TCP') continue
    const folder = mock.folderId && folders?.get(mock.folderId)
    const path = folder ? folder.label : mock.folderId ? '폴더 확인 중' : '미분류'
    if (selected === 'none' ? !!mock.folderId : selected && !(folder && folder.ids.has(selected))) continue
    if (!matches([path, mock.name, mock.slug, ...(mock.routeLabels ?? []), mock.protocolName].join(' '), search.trim())) continue
    const same = !!current && mock.folderId === current
    const rank = same ? 0 : current && folder && folder.ids.has(current) ? 1 : 2
    choices.push({mock, path, same, rank})
  }
  return choices.sort((a,b) => a.rank - b.rank || compareNames(a.path, b.path) || byName(a.mock,b.mock))
}

// 실제로 요청할 수 있는 고정 경로만 제안한다. {id} 등의 자리표시자를 URL에 그대로 보내지 않는다.
export function fixedRoute(label: string): { method: HttpMethod; path: string } | undefined {
  const match = /^(GET|HEAD|POST|PUT|PATCH|DELETE) (\/(?!\/)[^\s{}*?#\\]*)$/.exec(label)
  if (match && !match[2].split('/').some(s => /^\s*(?:\.|%2e){1,2}$/i.test(s))) return { method: match[1] as HttpMethod, path: match[2] }
}

type Agent = 'local' | 'server'
const writable = (role?: WorkspaceRole | null) => role === 'OWNER' || role === 'EDITOR'

export function canStartMock(mock: MockFleetServer, agent: Agent, workspaceRole?: WorkspaceRole | null) {
  return !mock.enabled && mock.readable && !!mock.slug?.trim() && writable(mock.myRole) && writable(workspaceRole) &&
    (!mock.listener || mock.listener.agent === agent && mock.listener.state === 'OFF')
}

// 클릭한 대상이 이동·교체되거나 경로, 포트가 바뀌었으면 갱신된 목록에서 다시 선택한다.
export function checkedMock(fleet: MockFleet, selected: MockFleetServer) {
  const mock = fleet.servers.find(item => item.id === selected.id && item.workspaceId === selected.workspaceId)
  if (!mock?.readable || mock.slug !== selected.slug || mock.kind !== selected.kind || mock.name !== selected.name ||
      mock.currentVersion !== selected.currentVersion || mock.tcpPort !== selected.tcpPort) {
    throw new Error('Mock이 변경되었습니다. 목록에서 다시 선택하세요.')
  }
  return mock
}

export function checkMockDetail(detail: MockServerDetail, mock: MockFleetServer, agent: Agent) {
  if (detail.id !== mock.id || (detail.workspaceId ?? 'public') !== mock.workspaceId || detail.kind !== mock.kind ||
      detail.slug !== mock.slug || detail.currentVersion !== mock.currentVersion ||
      detail.listener && detail.listener.agent !== agent || detail.spec.tcp?.port !== (mock.tcpPort ?? undefined)) {
    throw new Error('Mock 설정이 변경되었습니다. 목록을 새로고침하세요.')
  }
}

export function mockPatch(node: GraphNode, role: Agent, workspace: string, target: MockFleetServer, route?: string): Partial<GraphNode> | null {
  if (!target.readable || target.workspaceId !== workspace || !target.slug?.trim() || !target.enabled) return null
  if (target.listener && (target.listener.agent !== role || target.listener.state !== 'LISTENING')) return null
  if (node.agentWorkspaceId && node.agentWorkspaceId !== workspace && role === 'server') return null
  const patch = { agentMock:target.slug, executionAgent:role }
  if (node.type === 'tcp' && target.kind !== 'HTTP' && target.listening && !target.listenError && target.tcpPort) {
    return {...patch, tcpHost:'', tcpPort:undefined, tcpPortEnvKey:undefined}
  }
  if (node.type !== 'http' || node.reqMode === 'client' || target.kind === 'TCP') return null
  const endpoint = route ? fixedRoute(route) : undefined
  if (route && !endpoint) return null
  return { ...patch, baseUrl:'', baseUrlBound:null, ...endpoint }
}

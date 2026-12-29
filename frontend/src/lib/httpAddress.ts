import type { FlowGraph, GraphEdge, GraphNode, MockFleet } from '../api/types'
import { toRF } from '../canvas/graphAdapter'
import { topoOrder } from './runProgress'
import { bindingToToken, segmentValue, tokenRegex } from './tokenGrammar'

// Only flag literal schemes. Relative browser requests and late-bound addresses stay valid.
export function invalidHttpScheme(node: Partial<GraphNode>): boolean {
  if (node.type !== 'http' || node.baseUrlBound) return false
  const browser = typeof node.reqMode === 'string' && node.reqMode.toLowerCase() === 'client'
  if (!browser && typeof node.agentMock === 'string' && node.agentMock.trim()) return false
  const base = typeof node.baseUrl === 'string' ? node.baseUrl.trim() : ''
  const address = base || (typeof node.path === 'string' ? node.path.trim() : '')
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(address) && !/^https?:\/\//i.test(address)
}

export const invalidSchemeHint = '요청 URL은 http:// 또는 https://로 시작해야 합니다.'

export function addressPrompt(node: Partial<GraphNode>) {
  if (invalidHttpScheme(node)) return invalidSchemeHint
  return node.reqMode?.toLowerCase() === 'client' ? '요청 URL을 입력하세요.' : '요청 URL을 입력하거나 Mock을 연결하세요.'
}

/** 실행기는 기본 주소와 별도 경로를 그대로 붙인다. 경로에 전체 URL을 둔 이전 요청도 허용한다. */
export function missingHttpAddress(node: Partial<GraphNode>) {
  if (node.type !== 'http' || node.baseUrlBound) return false
  if ([node.reqMode, node.agentMock, node.baseUrl, node.path].some(v => v != null && typeof v !== 'string')) return false
  const browser = node.reqMode?.toLowerCase() === 'client'
  if (!browser && node.agentMock?.trim()) return false
  const base = node.baseUrl?.trim()
  const path = node.path?.trim()
  if (invalidHttpScheme(node)) return true
  if (base) return /^[?#]/.test(base)
  if (!path || /^[?#]/.test(path)) return true
  // 브라우저는 실행기 Mock을 무시하며 현재 사이트를 기준으로 상대 경로를 해석한다.
  if (browser) return false
  return !/^(?:https?:\/\/|[^/?#]*\{\{)/i.test(path)
}

const unconditional = new Set(['start', 'set', 'http', 'form', 'wait', 'input', 'assert', 'transform', 'tcp'])

/** 실행 순서대로, 어느 분기를 타도 실행되는 첫 번째 빈 요청만 돌려준다. */
export function missingRequiredHttpAddress(graph: FlowGraph): GraphNode | undefined {
  if (!graph.edges?.length || !graph.nodes.some(n => n.type === 'start') || !graph.nodes.some(missingHttpAddress)) return
  const byId = new Map(graph.nodes.map(n => [n.id, n]))
  if (byId.size !== graph.nodes.length) return
  const outgoing = new Map<string, GraphEdge[]>(graph.nodes.map(n => [n.id, []]))
  for (const edge of graph.edges) {
    if (edge.fromPort == null || typeof edge.fromPort === 'string') outgoing.get(edge.from)?.push(edge)
  }
  const { nodes, edges } = toRF(graph)
  const order = topoOrder(nodes.filter(n => n.data.type !== 'note' && n.data.type !== 'group'), edges)
    .map(id => byId.get(id)!)

  // 후보에서 시작 쪽으로 거슬러 올라간다. 이미 지나간 노드는 다시 활성화되지 않으므로
  // 순환 연결도 실행기와 같은 순서에서 앞에서 뒤로 가는 연결만 검사한다.
  for (const [index, request] of order.entries()) {
    if (!missingHttpAddress(request)) continue
    const required = new Set([request.id])
    for (let i = index - 1; i >= 0; i--) {
      const node = order[i]
      if (node.type === 'switch' && node.switchActive != null && typeof node.switchActive !== 'string') continue
      const via = (port?: string) => outgoing.get(node.id)!.some(edge =>
        required.has(edge.to) && (port == null || port === (edge.fromPort?.trim() ? edge.fromPort : 'out')))
      // 일반 노드는 모든 연결을 활성화한다. IF는 양쪽이 다시 만나는 지점만 확정된다.
      const reaches = node.type === 'if' ? via('true') && via('false')
        : node.type === 'switch' ? via(node.switchActive?.trim() ? node.switchActive : '1')
        : unconditional.has(node.type) && via()
      if (!reaches) continue
      if (node.type === 'start') return request
      required.add(node.id)
    }
  }
}

// URL 붙여넣기는 원문 그대로다. 사용자가 쿼리를 옮길 때만 해당 입력칸의 ? 뒤를 분리한다.
export function addressQuery(node: GraphNode) {
  const part = node.path ? 'path' : 'baseUrl'
  if (node.baseUrlBound && part === 'baseUrl') return
  if (part === 'path' && !node.baseUrlBound && /[?#]/.test(node.baseUrl ?? '')) return
  const text = node[part] ?? ''
  if (!text.includes('?') || text.includes('#')) return
  // 날짜 포맷 등의 기호를 URL 구분자로 해석하면 토큰이 깨진다.
  if ([...text.matchAll(tokenRegex())].some(([token]) => /[?&]/.test(token))) return
  const index = text.indexOf('?')
  const raw = text.slice(index + 1)
  const count = raw.split('&').filter(Boolean).length
  if (count) return { part, address: text.slice(0, index), raw, count }
}

/** 잘못된 인코딩이나 필드로 표현할 수 없는 쿼리는 변환하지 않는다. */
export function queryFields(raw: string) {
  const decode = (text: string) => decodeURIComponent(text.replace(/\+/g, ' '))
  const fields = []
  try {
    for (const pair of raw.split('&')) {
      const i = pair.indexOf('=')
      if (i < 1) return null
      const key = decode(pair.slice(0, i))
      const original = pair.slice(i + 1)
      const value = decode(original)
      // 필드 키는 치환되지 않는다. 이스케이프한 중괄호가 새 바인딩으로 바뀌는 것도 막는다.
      if (!key.trim() || tokenRegex().test(key) || /[\r\n]/.test(key + value)) return null
      if (value.match(tokenRegex())?.join() !== original.match(tokenRegex())?.join()) return null
      fields.push({ key, value })
    }
  } catch { return null }
  return fields
}

// URL 원문과 Raw 쿼리는 인코딩하지 않는다. 필드의 &, + 등은 값으로 남기고 토큰은 치환 전 그대로 표시한다.
export function requestUrlTemplate(address: string, node: GraphNode) {
  const utf8 = (text: string) => new URLSearchParams([['', text]]).toString().slice(1)
  // 브라우저에서 인코딩할 수 없는 레거시 문자셋은 비ASCII 문자를 원문으로 보여 준다.
  const encode = !node.charset || node.charset === 'UTF-8' ? utf8 : (text: string) => text.replace(/\p{ASCII}+/gu, utf8)
  const query = node.paramsRaw ? node.rawParams?.trim()
    : node.fields?.params?.filter(f => f.key?.trim()).map(f => {
      const value = f.bound ? bindingToToken(f.bound) : f.value ?? ''
      const template = segmentValue(value).map(part => part.type === 'token' ? part.raw : encode(part.text)).join('')
      return encode(f.key) + '=' + template
    }).join('&')
  return query ? address + (address.includes('?') ? '&' : '?') + query : address
}

// 같은 식별자가 다른 공간에도 있다. 현재 실행 공간에서 읽을 수 있는 대상만 이름으로 표시한다.
function connectedMock(fleet: MockFleet | undefined, workspace: string, node: GraphNode) {
  return fleet?.servers?.find(s => s.readable && s.workspaceId === workspace && s.slug === node.agentMock &&
    (node.type === 'tcp' ? s.kind !== 'HTTP' : s.kind !== 'TCP'))
}

export function mockTargetLabel(fleet: MockFleet | undefined, workspace: string, node: GraphNode) {
  const name = connectedMock(fleet, workspace, node)?.name?.trim()
  return name ? 'Mock ' + name : 'Mock ID ' + node.agentMock
}

// Mirror the executing agent's loopback URL. The UI origin may be a proxy or a
// different computer. Never guess a port, follow another workspace, or expand secrets.
export function mockRuntimeBase(fleet: MockFleet | undefined, origin: 'server' | 'local', workspace: string,
  node: GraphNode): string | undefined {
  if (!fleet || !Number.isInteger(fleet.httpPort) || fleet.httpPort < 1 || fleet.httpPort > 65535 || !node.agentMock) return
  const target = connectedMock(fleet, workspace, node)
  if (!target) return
  const host = origin === 'local' ? 'localhost' : '127.0.0.1'
  const context = (fleet.contextPath ?? '').replace(/\/+$/, '')
  const path = target.basePath || '/mock/ws/' + encodeURIComponent(workspace) + '/' + encodeURIComponent(target.slug)
  return 'http://' + host + ':' + fleet.httpPort + context + path
}

export function mockRuntimeAddress(fleet: MockFleet | undefined, origin: 'server' | 'local', workspace: string,
  node: GraphNode): string | undefined {
  const base = mockRuntimeBase(fleet, origin, workspace, node)
  return base && requestUrlTemplate(base + (node.path ?? ''), node)
}

/** 경로와 쿼리에 변수가 있어도 호스트가 고정돼 있으면 환경을 바꿔도 같은 곳에 요청한다. */
export function fixedHttpOrigin(text: string): boolean {
  const host = /^https?:\/\/([^/?#\s]+)/i.exec(text.trim())?.[1]
  return !!host && !/[{}]/.test(host)
}

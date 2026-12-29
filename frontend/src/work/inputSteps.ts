import type { ExecutionDetail, FlowGraph, GraphEdge, GraphNode, PendingInputRequest } from '../api/types'
import { choiceList, isChoice, isInputStep } from '../lib/choiceFields'
import { reachableNodes } from '../lib/reachable'

export interface InputStep {
  node: GraphNode
  request: PendingInputRequest
  branch?: string
}

export interface FirstAnswer {
  request: PendingInputRequest
  values: Record<string, unknown>
}

// FlowExecutor.topoOrder와 같은 큐 순서. 화면 좌표나 노드의 원래 배열 순서에 의존하지 않는다.
// 선행 노드 중 연결이 끊긴 것이 있어도 대기열의 순서에 영향을 주므로 도달성은 정렬 후 적용한다.
function inRunOrder(graph: FlowGraph) {
  const nodes = graph.nodes.filter(n => n.type !== 'note' && n.type !== 'group')
  const outgoing = new Map<string, GraphEdge[]>(nodes.map(n => [n.id, []]))
  const incoming = new Map<string, GraphEdge[]>(nodes.map(n => [n.id, []]))
  const byId = new Map(nodes.map(n => [n.id, n]))
  for (const edge of graph.edges) {
    if (!outgoing.has(edge.from) || !incoming.has(edge.to)) continue
    outgoing.get(edge.from)!.push(edge)
    incoming.get(edge.to)!.push(edge)
  }
  const needed = new Map(nodes.map(n => [n.id, incoming.get(n.id)!.length]))
  const queue = nodes.filter(n => needed.get(n.id) === 0)
  for (const n of queue) {
    for (const { to } of outgoing.get(n.id)!) {
      const left = needed.get(to)! - 1
      needed.set(to, left)
      if (left === 0) queue.push(byId.get(to)!)
    }
  }
  // 순환 그래프의 남은 노드는 서버와 같은 순서로 한 번만 보여준다.
  const cyclic = queue.length !== nodes.length
  const ordered = queue.concat(nodes.filter(n => needed.get(n.id)! > 0))
  // reachableNodes는 시작점이 없는 편집 초안도 반환한다. 페이지로 실행할 단계는 시작점이 필수다.
  const reachable = new Set(nodes.some(n => n.type === 'start') ? reachableNodes(graph).map(n => n.id) : [])
  return { ordered: ordered.filter(n => reachable.has(n.id)), byId, incoming, outgoing, cyclic }
}

function requestFor(node: GraphNode): PendingInputRequest {
  return {
    nodeId: node.id, nodeName: node.name, message: node.waitMsg,
    fields: (node.waitFields ?? []).filter(f => !!f.key?.trim()).map(f => ({
      key: f.key, label: f.label, type: f.type, required: f.required, options: f.options,
      min: f.min, max: f.max, integer: f.integer,
    })),
  }
}

function routeLabel(node: GraphNode, port?: string) {
  if (node.type === 'if') return (node.name || '조건') + ' · ' + (port === 'true' ? '참' : port === 'false' ? '거짓' : '분기')
  return node.switchPorts?.find(p => p.id === port)?.label || node.name || '분기'
}

/** 편집 화면에만 가능한 경로들을 펼친다. 실행 중에는 서버의 pendingInput이 다음 페이지다. */
export function inputSteps(graph: FlowGraph) {
  const { ordered, byId, incoming, outgoing, cyclic } = inRunOrder(graph)
  const branches = new Map<string, string | undefined>()
  const steps: InputStep[] = []
  for (const node of ordered) {
    const via = incoming.get(node.id)!.filter(e => branches.has(e.from)).map(e => {
      const prev = byId.get(e.from)!
      return prev.type === 'if' || prev.type === 'switch' ? routeLabel(prev, e.fromPort) : branches.get(e.from)
    })
    const branch = via.every(b => b === via[0]) ? via[0] : undefined
    branches.set(node.id, branch)
    if (isInputStep(node)) steps.push({ node, request: requestFor(node), branch })
  }

  // 시작 직후의 고정 질문만 미리 받을 수 있다. 조회, 분기, 치환식이 앞서면 서버가 결정할 때까지 기다린다.
  const starts = ordered.filter(n => n.type === 'start')
  const first = steps[0]
  const targets = starts.length === 1 ? outgoing.get(starts[0].id) : undefined
  const direct = !cyclic && first && targets?.length === 1 && targets[0].to === first.node.id &&
    !first.request.message?.includes('{{') ? first : undefined
  return { steps, direct, branching: ordered.some(n => n.type === 'if' || n.type === 'switch') }
}

function signature(input: PendingInputRequest) {
  const fields = input.fields.map(f => {
    const choices = isChoice(f.type) ? choiceList(f.type, f.options).choices : []
    return [f.key, f.label || f.key, f.type || 'string', f.required ?? (isChoice(f.type) || f.type === 'number'), choices,
      f.type === 'number' ? [f.min, f.max, !!f.integer] : null]
  })
  return JSON.stringify([input.nodeId, input.nodeName || '', input.message?.trim() || '값을 입력하세요', fields])
}

// 옛 버전/다른 분기로 넘어간 경우 이전 입력값은 재사용하지 않는다.
export function answerMatches(first: FirstAnswer, pending: PendingInputRequest) {
  return signature(first.request) === signature(pending)
}

export function completedInputs(execution: ExecutionDetail | null, steps: InputStep[]) {
  const ids = new Set(steps.map(s => s.node.id))
  return (execution?.nodes ?? []).filter(n => (n.nodeType === 'input' || ids.has(n.nodeId)) &&
    n.status === 'SUCCEEDED').sort((a,b) => a.seq - b.seq)
}

function httpFailureHint(code: number) {
  if (code === 401) return '인증 정보를 확인하세요.'
  if (code === 403) return '요청 권한을 확인하세요.'
  if (code === 404) return '요청한 대상을 찾지 못했습니다. 주소와 입력값을 확인하세요.'
  if (code === 405) return '요청 주소에서 지원하는 HTTP 메서드를 확인하세요.'
  if (code === 409) return '요청이 현재 상태와 충돌했습니다. 이미 처리됐는지 확인하세요.'
  if (code === 429) return '요청 한도를 초과했습니다. 잠시 기다려 주세요.'
  if (code === 400 || code === 422) return '입력값과 요청 형식을 확인하세요.'
  if (code === 408 || code === 504) return '응답 시간이 지났습니다. 다시 보내기 전에 처리 여부를 확인하세요.'
  if (code >= 500 && code <= 599) return '서버 오류가 발생했습니다. 다시 보내기 전에 처리 여부를 확인하세요.'
}

// 사용자 페이지에는 실패한 단계와 조치만 표시한다. 원문·검증식은 제작실의 실행 로그에서 확인한다.
export function pageFailure(execution: ExecutionDetail) {
  if (execution.status === 'CANCELLED') return '실행을 중단했습니다.'
  if (execution.status !== 'FAILED') return
  const failed = execution.nodes.find(step => step.status === 'FAILED')
  const node = failed?.nodeName?.trim()
  if (/대기 타임아웃|대기 시간이|입력 시간/.test(execution.error ?? '')) {
    return failed?.nodeType === 'input' ? '입력 시간이 지났습니다. 처음부터 다시 시작하세요.' : '응답 대기 시간이 지났습니다.'
  }
  if (failed?.nodeType === 'assert') return (node ? node + ' · ' : '') + '검증 조건을 충족하지 못했습니다. 입력값을 확인하세요.'
  if (failed?.nodeType === 'input') return (node ? node + ' · ' : '') + '입력값과 항목 설정을 확인하세요.'
  const hint = failed?.nodeType === 'http' && failed.httpStatus && httpFailureHint(failed.httpStatus)
  if (hint) return (node ? node + ' · ' : '') + hint
  return node ? '‘' + node + '’ 단계에서 실행을 마치지 못했습니다.' : '실행을 마치지 못했습니다. 실행 기록을 확인하세요.'
}

/** 기존 공유 링크에서 입력한 첫 답은 브라우저 기록이나 URL에 넣지 않는다.
 * 시작 직후 서버가 확정한 같은 질문에만 전달하고 나머지는 실행 기록 화면이 이어받는다.
 */
export async function submitFirst(
  initial: ExecutionDetail, first: FirstAnswer, current: () => boolean,
  api: {
    get: (id: string) => Promise<ExecutionDetail>
    resume: (id: string, body: { nodeId: string; formValues: Record<string, unknown> }) => Promise<ExecutionDetail>
  },
) {
  let detail = initial
  for (const delay of [100, 200, 350, 550, 800, 0]) {
    if (detail.id !== initial.id || detail.flowId !== initial.flowId) throw new Error('입력 요청의 실행 정보가 다릅니다.')
    if (!current() || !['RUNNING', 'PENDING', 'WAITING'].includes(detail.status)) break
    if (detail.pendingInput) {
      const { pendingInput, waitDeadline } = detail
      if (waitDeadline && !(Date.parse(waitDeadline) > Date.now())) break
      if (!answerMatches(first, pendingInput)) break
      const next = await api.resume(initial.id, { nodeId: pendingInput.nodeId, formValues: first.values })
      if (next.id !== initial.id || next.flowId !== initial.flowId) throw new Error('입력 결과의 실행 정보가 다릅니다.')
      return next
    }
    if (!delay || detail.pendingWait || detail.pendingAgent || detail.pendingForm || detail.pendingClient) break
    await new Promise(resolve => setTimeout(resolve, delay))
    if (!current()) break
    detail = await api.get(initial.id)
  }
  return detail
}

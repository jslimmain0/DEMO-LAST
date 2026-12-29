import type { FlowGraph, GraphNode } from '../api/types'
import { makeNode } from '../canvas/nodeFactory'
import { NODE_W, TERMINAL_W } from '../canvas/nodeMeta'
import { newId } from '../lib/ids'
import { isInputStep } from '../lib/choiceFields'

const terminal = (node: GraphNode) => node.type === 'start' || node.type === 'end'
const width = (node: GraphNode) => terminal(node) ? TERMINAL_W : NODE_W
const row = 176
const column = NODE_W + 64

/** 기존 캔버스를 다시 정렬하지 않고 가까운 빈 칸을 찾는다. */
function placement(graph: FlowGraph, after: GraphNode, to?: GraphNode) {
  const vertical = graph.layoutDirection === 'TB'
  const x = after.x ?? 0, y = after.y ?? 0
  const left = x + (width(after) - NODE_W) / 2
  const free = (px: number, py: number) => !graph.nodes.some(node => {
    if (node.type === 'group') return false
    const nx = node.x ?? 0, ny = node.y ?? 0
    return nx + width(node) + 24 > px && px + NODE_W + 24 > nx &&
      ny + (terminal(node) ? 88 : 146) > py && py + 146 > ny
  })
  if (to) {
    const center = (to.x ?? 0) + (width(to) - NODE_W) / 2
    const mx = Math.round((left + center) / 2)
    const my = Math.round((y + (to.y ?? 0)) / 2)
    if (free(mx, my)) return { x: mx, y: my }
  }
  for (let i = 0; ; i++) {
    const offset = i % 2 ? -Math.ceil(i / 2) : i / 2
    const px = vertical ? left + offset * column : x + width(after) + 66
    const py = vertical ? y + (terminal(after) ? 132 : row) : y + offset * row
    if (free(px, py)) return { x: px, y: py }
  }
}

// 페이지에서 만든 직선 흐름은 같은 열(행)에 이어 붙인다. 분기와 수동 배치를 전역 정렬하지 않는다.
function extendLine(graph: FlowGraph, after: GraphNode, to: GraphNode) {
  const vertical = graph.layoutDirection === 'TB'
  const center = (node: GraphNode) => (node.x ?? 0) + width(node) / 2
  const aligned = (node: GraphNode) => vertical ? center(node) === center(after) : node.y === after.y
  if (!aligned(to) || !graph.nodes.every(n => (terminal(n) || isInputStep(n)) && aligned(n))) return
  const axis = (node: GraphNode) => vertical ? node.y ?? 0 : node.x ?? 0
  if (axis(to) <= axis(after) || axis(to) - axis(after) >= (vertical ? 2 * row : 2 * column)) return
  const byId = new Map(graph.nodes.map(node => [node.id, node]))
  if (graph.edges.some(edge => {
    const a = byId.get(edge.from), b = byId.get(edge.to)
    return !a || !b || axis(a) >= axis(b)
  }) || graph.edges.length !== graph.nodes.length - 1 ||
    new Set(graph.edges.map(e => e.from)).size !== graph.edges.length ||
    new Set(graph.edges.map(e => e.to)).size !== graph.edges.length) return
  const nodes = graph.nodes.map(n => axis(n) < axis(to) ? n : vertical ?
    { ...n, y: axis(n) + row } : { ...n, x: axis(n) + column })
  return { nodes, x: vertical ? center(to) - NODE_W / 2 : to.x ?? 0, y: to.y ?? 0 }
}

export function insertionPoint(graph: FlowGraph, afterId?: string) {
  const targets = graph.nodes.filter(node => afterId ? node.id === afterId && isInputStep(node) : node.type === 'start')
  if (targets.length !== 1) return
  const after = targets[0]
  const links = graph.edges.filter(edge => edge.from === after.id)
  // 여러 경로 중 하나를 임의로 고르지 않는다. 이 경우 캔버스에서 연결을 편집한다.
  if (links.length > 1 || links[0]?.to === after.id) return
  const to = graph.nodes.find(node => node.id === links[0]?.to)
  if (links.length && !to) return
  return { after, link: links[0], to }
}

/** 기존 연결 하나를 두 개로 분리한다. 한 번의 실행 취소로 위치와 연결을 모두 복원할 수 있다. */
export function insertInput(graph: FlowGraph, afterId?: string) {
  const point = insertionPoint(graph, afterId)
  if (!point) return
  const { after, link, to } = point
  const fresh = after.type === 'start' && !link && graph.nodes.every(n => ['start','note','group'].includes(n.type))
  const target = fresh ? { ...graph, layoutDirection: 'TB' as const } : graph
  const extended = to && extendLine(target, after, to)
  const { x, y } = extended ?? placement(target, after, to)
  const input = makeNode('input', x, y)
  const names = new Set(graph.nodes.map(n => n.name))
  let number = 1
  while (names.has('입력 ' + number)) number++
  input.name = '입력 ' + number
  const nodes = [...(extended?.nodes ?? graph.nodes), input]
  const edge = (from: string, to: string) => ({ id: 'e' + newId(), from, to, fromPort: 'out' })
  const edges = graph.edges.flatMap(item => item === link ? [{ ...item, to: input.id }, edge(input.id, item.to)] : [item])
  if (!link) {
    edges.push(edge(after.id, input.id))
    if (fresh) {
      const end = makeNode('end', x + (NODE_W - TERMINAL_W) / 2, y + row)
      nodes.push(end)
      edges.push(edge(input.id, end.id))
    }
  }
  return { graph: { ...target, nodes, edges }, id: input.id }
}

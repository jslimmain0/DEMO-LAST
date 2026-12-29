import type { FlowGraph } from '../api/types'
import { asGraphNode, toRF } from '../canvas/graphAdapter'
import { canLink, createCanvasNode, prepareStep, type StepTarget } from '../canvas/stepEdit'
import { firstStepSource } from '../canvas/stepTargets'
import { isInputStep } from '../lib/choiceFields'

export function insertionPoint(graph: FlowGraph, afterId?: string) {
  const sources = graph.nodes.filter(n => afterId === undefined ? n.type === 'start' : n.id === afterId && isInputStep(n))
  if (sources.length !== 1 || !sources[0].id) return
  const source = sources[0].id
  // 캔버스에 올리기 전 중복 ID가 있는 원본에는 페이지에서 곧바로 삽입하지 않는다.
  const ids = (graph.edges ?? []).map(e => e.id).filter(Boolean)
  if (new Set(ids).size !== ids.length) return
  const { nodes, edges } = toRF(graph)
  if (new Set(nodes.map(n => n.id)).size !== nodes.length) return
  // 여러 경로 중 하나를 임의로 고르지 않는다. 이 경우 캔버스에서 연결을 편집한다.
  const links = edges.filter(e => e.source === source)
  if (links.length > 1) return
  const link = links[0]
  if (link && !canLink(nodes, edges, link, link.id)) return
  const target: StepTarget = link ? { kind: 'edge', edgeId: link.id }
    : firstStepSource(nodes, edges) ? { kind: 'first', source }
    : { kind: 'after', source, handle: 'out' }
  return { nodes, edges, target, layoutDirection: graph.layoutDirection }
}

/** 캔버스와 같은 명령으로 배치와 연결을 한 번에 계산하고 페이지의 입력 번호를 유지한다. */
export function insertInput(graph: FlowGraph, afterId?: string) {
  const point = insertionPoint(graph, afterId)
  if (!point) return
  const step = createCanvasNode('input', point.nodes, { x: 0, y: 0 })
  if (!step) return
  const names = new Set(graph.nodes.map(n => n.name))
  let number = 1
  while (names.has('입력 ' + number)) number++
  step.data.name = '입력 ' + number
  const next = prepareStep(point, step, point.target)
  if (!next) return

  // 전체를 역변환하면 구형 wait, 생략한 좌표·포트와 추가 속성이 바뀐다.
  // 원본에는 이동한 좌표와 분리한 연결의 목적지만 반영한다.
  const original = new Map(graph.nodes.map(n => [n.id, n]))
  const nodes = next.nodes.map(n => {
    const before = original.get(n.id)
    if (!before) return asGraphNode(n.data)
    const { x, y } = n.position
    return (before.x ?? 0) === x && (before.y ?? 0) === y ? before : { ...before, x, y }
  })
  const edges = next.edges.map((e, index) => {
    const before = graph.edges[index]
    if (before) return before.to === e.target ? before : { ...before, to: e.target }
    return { id: e.id, from: e.source, fromPort: e.sourceHandle ?? 'out', to: e.target }
  })
  const layout = 'layoutDirection' in next ? { layoutDirection: next.layoutDirection } : {}
  return { graph: { ...graph, ...layout, nodes, edges }, id: step.id }
}

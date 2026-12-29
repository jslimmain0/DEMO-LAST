import type { Edge, Node, XYPosition } from '@xyflow/react'
import type { GraphNode, NodeType } from '../api/types'
import { asGraphNode } from './graphAdapter'
import { stepPorts, type StepTarget } from './stepEdit'
import { typeLabel } from './nodeMeta'

export type StepItem = NodeType | GraphNode
export type Anchor = { x: number; y: number; trigger?: Pick<DOMRect,'left'|'right'|'top'|'bottom'> }
export type Place = StepTarget | { kind: 'free'; position?: XYPosition }
export interface StepOption { target: Place; title: string; detail?: string }

// A palette click is only valid for the set of connections that the user saw.
// Ignore selection, positions and temporary React Flow measurements.
export function connectionKey(nodes: Node[], edges: Edge[]) {
  return JSON.stringify([
    nodes.map(n => [n.id, n.data.type, n.data.name, n.data.switchPorts]),
    edges.map(e => [e.id, e.source, e.sourceHandle, e.target, e.targetHandle]),
  ])
}

const indexes = new WeakMap<Edge[], { linked: Set<string>; used: Map<string, Set<string>> }>()
export function wireIndex(edges: Edge[]) {
  let index = indexes.get(edges)
  if (index) return index
  index = { linked:new Set(), used:new Map() }
  for (const e of edges) {
    index.linked.add(e.source)
    index.linked.add(e.target)
    const ports = index.used.get(e.source) ?? new Set<string>()
    ports.add(e.sourceHandle ?? 'out')
    index.used.set(e.source, ports)
  }
  indexes.set(edges, index)
  return index
}

export function atButton(element: Element) {
  const edge = element.closest('.react-flow__edge')?.getAttribute('data-id')
  const plus = edge && element.closest('.fl-canvas')?.querySelector('.fl-insert-step[data-edge="'+CSS.escape(edge)+'"]')
  const { left, right, top, bottom, width } = (plus || element).getBoundingClientRect()
  return { x: left + width / 2, y: bottom + 6, trigger: {left,right,top,bottom} }
}
export const stepType = (item: StepItem) => typeof item === 'string' ? item : item.type
export const nameOf = (node?: Node) => node ? String(node.data.name || typeLabel(asGraphNode(node.data).type)) : '단계'
export const isTask = (type: unknown) => !['note','group','end','start'].includes(String(type))

export function firstStepSource(nodes: Node[], edges: Edge[]) {
  if (edges.length > 0) return
  const steps = nodes.filter(n => n.data.type !== 'note' && n.data.type !== 'group')
  if (steps.length > 2 || steps.filter(n => n.data.type === 'start').length !== 1 || steps.some(n => isTask(n.data.type))) return
  return steps.find(n => n.data.type === 'start')
}

/** The named branch / track remains visible even when several wires meet the same destination. */
export function wireTitle(edge: Edge, source?: Node, dest?: Node) {
  const ports = source && (source.data.type === 'switch' || source.data.type === 'if')
    ? stepPorts(asGraphNode(source.data)) : []
  const port = ports.find(p => p.id === edge.sourceHandle)
  const label = port && ports.some(p => p.id !== port.id && p.label === port.label)
    ? port.label + ' · ' + port.id : port?.label
  return nameOf(source) + (label ? ' · ' + label : '') + ' → ' + nameOf(dest)
}

export function edgeOption(edge: Edge, nodes: Node[]): StepOption {
  const title = wireTitle(edge, nodes.find(n => n.id === edge.source), nodes.find(n => n.id === edge.target))
  return {target: {kind:'edge', edgeId:edge.id}, title, detail: '사이에 추가'}
}

function nextPlaces(source: Node, nodes: Node[], edges: Edge[]) {
  if (source.data.type === 'end') {
    return edges.filter(e => e.target === source.id).map(e => edgeOption(e,nodes))
  }
  const ports = stepPorts(asGraphNode(source.data))
  const result: StepOption[] = []
  for (const p of ports) {
    const links = edges.filter(e => e.source === source.id && (e.sourceHandle ?? 'out') === p.id)
    if (links.length) result.push(...links.map(e => edgeOption(e,nodes)))
    else result.push({ target:{kind:'after',source:source.id,handle:p.id},
      title:nameOf(source) + (ports.length > 1 ? ' · ' + p.label : '') + ' 다음', detail:'이어 붙이기' })
  }
  return result
}

/** No selection only implies 'append' when there is one unbroken ordered path. */
export function defaultPlaces(nodes: Node[], edges: Edge[]): StepOption[] {
  const starter = firstStepSource(nodes,edges)
  if (starter) return [{target:{kind:'first',source:starter.id}, title:'첫 단계'}]
  const selected = nodes.filter(n => n.selected && !['note','group'].includes(String(n.data.type)))
  const wires = edges.filter(e => e.selected)
  if (wires.length === 1 && !selected.length) return [edgeOption(wires[0],nodes)]
  if (selected.length === 1) return nextPlaces(selected[0],nodes,edges)
  if (wires.length || selected.length || nodes.some(n => n.selected)) return []
  const starts = nodes.filter(n => n.data.type === 'start')
  if (starts.length !== 1) return []
  // Imported links through annotations do not make a step reachable at run time.
  const steps = nodes.filter(n => n.data.type !== 'note' && n.data.type !== 'group')
  const index = new Map(steps.map(n => [n.id,n]))
  if (index.size !== steps.length) return []
  const children = new Map<string,Edge[]>()
  for (const edge of edges) {
    const outgoing = children.get(edge.source) ?? []
    outgoing.push(edge)
    children.set(edge.source,outgoing)
  }
  const seen = new Set<string>()
  let current: Node | undefined = starts[0]
  while (current && !seen.has(current.id)) {
    seen.add(current.id)
    const outgoing = children.get(current.id)
    if (!outgoing?.length || current.data.type === 'end' || current.data.type === 'if' || current.data.type === 'switch' || outgoing.length > 1) {
      const targets = nextPlaces(current,nodes,edges)
      // A detached terminal is a real step, too. Only the empty starter above
      // can safely reuse a single unattached end without an explicit choice.
      if (targets.length === 1 && seen.size !== steps.length) return []
      return targets
    }
    current = index.get(outgoing[0].target)
  }
  return []
}

export function insertionPorts(item: StepItem){
  const type = stepType(item)
  return type === 'if' || type === 'switch' ? stepPorts(typeof item === 'string' ? {id:'',type} : item) : []
}

export function allowedAt(type: NodeType, target: Place) {
  if (target.kind === 'free') return true
  if (type === 'end') return target.kind === 'after' || target.kind === 'first'
  return isTask(type)
}

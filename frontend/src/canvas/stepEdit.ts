import type { Connection, Edge, Node, XYPosition } from '@xyflow/react'
import type { GraphNode, NodeType } from '../api/types'
import { newId } from '../lib/ids'
import { asGraphNode, rfExtras, rfNodeType } from './graphAdapter'
import { makeNode, PALETTE } from './nodeFactory'
import { typeLabel } from './nodeMeta'
import { placeStep } from './stepPlacement'
import { stepInUse } from './stepReferences'

export type StepTarget =
  | { kind: 'first'; source: string }
  | { kind: 'after'; source: string; handle: string; position?: XYPosition }
  | { kind: 'edge'; edgeId: string }

const types = new Set(PALETTE.map(item => item.type))
const isStep = (type: NodeType) => types.has(type) && type !== 'note' && type !== 'group'
const isBranch = (type: NodeType) => type === 'if' || type === 'switch'

/** Source handles shared by the chooser, canvas validation and edit commands. */
export function stepPorts(node: GraphNode): { id: string; label: string }[] {
  if (!isStep(node.type) || node.type === 'end') return []
  if (node.type === 'if') return [{ id: 'true', label: '참' }, { id: 'false', label: '거짓' }]
  if (node.type !== 'switch') return [{ id: 'out', label: '다음' }]
  const ports = node.switchPorts?.length ? node.switchPorts : [{ id: '1' }, { id: '2' }]
  if (!Array.isArray(ports) || ports.some(p => typeof p?.id !== 'string' || !p.id.trim()) ||
      new Set(ports.map(p => p.id)).size !== ports.length) return []
  return ports.map(p => ({ id: p.id, label: p.label || p.id }))
}

function lookup<T extends { id: string }>(items: T[], id: string): T | undefined {
  if (!id) return
  const matches = items.filter(item => item.id === id)
  return matches.length === 1 ? matches[0] : undefined
}

function validLinkSource(nodes: Node[], edges: Edge[], id: string, port: string, ignoreEdgeId?: string) {
  if (ignoreEdgeId !== undefined && !lookup(edges, ignoreEdgeId)) return false
  const source = lookup(nodes, id)
  return !!source && stepPorts(asGraphNode(source.data)).some(p => p.id === port)
}

function acceptsLink(node: Node) {
  const type = asGraphNode(node.data).type
  return type !== 'start' && isStep(type)
}

function fromPort(edge: Edge, source: string, port: string) {
  return edge.source === source && (edge.sourceHandle ?? 'out') === port
}

/** Multiple destinations and parallel paths through different ports are valid.
 * Reconnecting excludes only the original edge from duplicate and cycle checks. */
export function canLink(nodes: Node[], edges: Edge[], conn: Connection | Edge, ignoreEdgeId?: string): boolean {
  if (conn.source === conn.target || conn.targetHandle != null) return false
  const port = conn.sourceHandle ?? 'out'
  if (!validLinkSource(nodes, edges, conn.source, port, ignoreEdgeId)) return false
  const target = lookup(nodes, conn.target)
  if (!target || !acceptsLink(target)) return false
  const outgoing = new Map<string, string[]>()
  for (const edge of edges) {
    if (edge.id === ignoreEdgeId) continue
    if (edge.target === conn.target && fromPort(edge, conn.source, port)) return false
    const next = outgoing.get(edge.source) ?? []
    next.push(edge.target)
    outgoing.set(edge.source, next)
  }
  const stack = [conn.target]
  const seen = new Set<string>()
  while (stack.length) {
    const id = stack.pop()!
    if (id === conn.source) return false
    if (seen.has(id)) continue
    seen.add(id)
    for (const next of outgoing.get(id) ?? []) stack.push(next)
  }
  return true
}

/** Batch equivalent of canLink for the existing-node chooser. A target would
 * close a cycle exactly when it can already reach the source. */
export function linkTargets(
  nodes: Node[], edges: Edge[], source: string, sourceHandle?: string | null, ignoreEdgeId?: string,
): Set<string> {
  const targets = new Set<string>()
  const port = sourceHandle ?? 'out'
  if (!validLinkSource(nodes, edges, source, port, ignoreEdgeId)) return targets

  // Like lookup, reject ambiguous ids even if only one of the nodes accepts links.
  const ids = new Set<string>()
  for (const node of nodes) {
    if (ids.has(node.id)) targets.delete(node.id)
    else if (node.id && acceptsLink(node)) targets.add(node.id)
    ids.add(node.id)
  }

  const incoming = new Map<string, string[]>()
  for (const edge of edges) {
    if (edge.id === ignoreEdgeId) continue
    if (fromPort(edge, source, port)) targets.delete(edge.target)
    const previous = incoming.get(edge.target) ?? []
    previous.push(edge.source)
    incoming.set(edge.target, previous)
  }
  // Traverse every wire, including paths through missing or ineligible nodes.
  const stack = [source]
  const seen = new Set<string>()
  while (stack.length) {
    const id = stack.pop()!
    if (seen.has(id)) continue
    seen.add(id)
    targets.delete(id)
    for (const previous of incoming.get(id) ?? []) stack.push(previous)
  }
  return targets
}

/** Removing an IF or switch would turn a conditional route into an unconditional one. */
function bypassRoute(nodes: Node[], edges: Edge[], id: string) {
  const node = lookup(nodes, id)
  if (!node || isBranch(asGraphNode(node.data).type)) return null
  const incoming = edges.filter(e => e.target === id)
  const outgoing = edges.filter(e => e.source === id)
  if (incoming.length !== 1 || outgoing.length !== 1) return null
  const [before] = incoming
  const [after] = outgoing
  const joined = { ...before, target: after.target }
  if (!canLink(nodes, edges, before, before.id) || !canLink(nodes, edges, after, after.id) ||
      !canLink(nodes, edges, joined, before.id)) return null
  const soleParent = !edges.some(e => e.target === after.target && e !== after)
  if (stepInUse(nodes, node, soleParent ? after.target : null)) return null
  return { before, after, joined }
}

export function canBypass(nodes: Node[], edges: Edge[], id: string): boolean {
  return !!bypassRoute(nodes, edges, id)
}

export function bypassStep(nodes: Node[], edges: Edge[], id: string) {
  const route = bypassRoute(nodes, edges, id)
  if (!route) return null
  return {
    nodes: nodes.filter(n => n.id !== id),
    edges: edges.filter(e => e !== route.after).map(e => e === route.before ? route.joined : e),
  }
}

/** A template keeps its request settings and bindings, but never its identity. */
export function createCanvasNode(input: NodeType | GraphNode, nodes: Node[], position: XYPosition): Node | null {
  const type = typeof input === 'string' ? input : input?.type
  if (!types.has(type) || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return null
  const data = typeof input === 'string' ? makeNode(type, position.x, position.y)
    : { ...structuredClone(input), id: newId(), ...position }
  if (type === 'switch' && stepPorts(data).length < 2) return null
  while (nodes.some(n => n.id === data.id) || (typeof input !== 'string' && data.id === input.id)) data.id = newId()
  const names = new Set(nodes.map(n => {
    const d = asGraphNode(n.data)
    return d.name?.trim() || typeLabel(d.type)
  }))
  const base = data.name?.trim() || typeLabel(type)
  data.name = base
  for (let i = 2; names.has(data.name); i++) data.name = base + ' ' + i
  return { id: data.id, type: rfNodeType(type), position, data: { ...data }, ...rfExtras(type) }
}

export function newLink(source: string, target: string, sourceHandle: string): Edge {
  return { id: 'e' + newId(), source, target, sourceHandle, type: 'deletable' }
}

export function deselectEdges(edges: Edge[]) {
  return edges.some(e => e.selected) ? edges.map(e => e.selected ? { ...e, selected: false } : e) : edges
}

/** Exclusive selection keeps old wires from becoming implicit insertion targets. */
export function selectOnly<T extends string | null>(nodes: Node[], edges: Edge[], selectedId: T) {
  return {
    selectedId,
    nodes: nodes.map(n => !!n.selected === (n.id === selectedId) ? n : { ...n, selected: n.id === selectedId }),
    edges: deselectEdges(edges),
  }
}

/** Prepare the entire edit before committing. Menus can outlive their selected
 * edge, source, or switch port, so resolve all objects from the current graph. */
export function prepareStep(
  graph: { nodes: Node[]; edges: Edge[]; layoutDirection?: 'TB' | 'LR' },
  step: Node, target: StepTarget, onwardPort?: string,
) {
  const { nodes, edges, layoutDirection } = graph
  const type = asGraphNode(step.data).type
  if (!isStep(type) || type === 'start') return null
  if (type === 'switch' && stepPorts(asGraphNode(step.data)).length < 2) return null
  const vertical = layoutDirection === 'TB'

  if (target.kind === 'edge') {
    const edge = lookup(edges, target.edgeId)
    const port = onwardPort ?? (isBranch(type) ? undefined : 'out')
    if (!edge || !stepPorts(asGraphNode(step.data)).some(p => p.id === port) || !port) return null
    if (!canLink(nodes, edges, edge, edge.id)) return null
    const source = lookup(nodes, edge.source)!
    const destination = lookup(nodes, edge.target)!
    // Only an explicit insertion chooses the active route. Preserve the original
    // switch for undo and leave palette templates and unrelated switches intact.
    const inserted = type === 'switch' && step.data.switchActive !== port
      ? { ...step, data: { ...step.data, switchActive: port } } : step
    const placed = placeStep(nodes, edges, inserted, source, vertical, { destination })
    const split = edges.map(e => e === edge ? { ...e, target: step.id } : e)
    split.push(newLink(step.id, edge.target, port))
    return selectOnly(placed, split, step.id)
  }

  const source = lookup(nodes, target.source)
  if (!source) return null
  if (target.kind === 'after') {
    const ports = stepPorts(asGraphNode(source.data))
    const index = ports.findIndex(p => p.id === target.handle)
    const position = target.position
    if (index < 0 || (position && (!Number.isFinite(position.x) || !Number.isFinite(position.y)))) return null
    const lane = index - (ports.length - 1) / 2
    const placed = placeStep(nodes, edges, step, source, vertical, { position, lane })
    return selectOnly(placed, [...edges, newLink(source.id, step.id, target.handle)], step.id)
  }

  // Older empty flows may already contain one unattached end. Keep its id, data
  // and measurements. A branch always leaves its routes open for an explicit choice.
  if (target.kind !== 'first' || source.data.type !== 'start' || edges.length) return null
  const rest = nodes.filter(n => n !== source && n.data.type !== 'note' && n.data.type !== 'group')
  const spare = rest[0]
  if (rest.length > 1 || (spare && (spare.data.type !== 'end' || !lookup(nodes, spare.id)))) return null
  const reuse = spare && !isBranch(type)
  const first = type === 'end' && spare ? spare : step
  let placed = placeStep(reuse ? nodes.filter(n => n !== spare) : nodes, edges, first, source, true)
  const links = [newLink(source.id, first.id, 'out')]
  if (type !== 'end' && !isBranch(type)) {
    const end = spare ?? createCanvasNode('end', placed, { x: 0, y: 0 })!
    placed = placeStep(placed, edges, end, placed[placed.length - 1], true)
    links.push(newLink(first.id, end.id, 'out'))
  }
  return { ...selectOnly(placed, links, first.id), layoutDirection: 'TB' as const }
}

import type { Connection, Edge, Node } from '@xyflow/react'
import { asGraphNode } from './graphAdapter'
import { typeLabel } from './nodeMeta'
import { canLink, linkTargets, stepPorts } from './stepEdit'
import { nameOf } from './stepTargets'

export type WireEnd = 'source' | 'target'

/** A drag or menu may still refer to a wire that another edit has split or moved. */
export function sameWire(edge: Edge, original: Edge) {
  return edge.id === original.id && edge.source === original.source && edge.target === original.target &&
    (edge.sourceHandle ?? 'out') === (original.sourceHandle ?? 'out') && edge.targetHandle == original.targetHandle
}

/** Change just one end. Moving the source includes choosing the exact output,
 * even for another branch of the current node. Never change switchActive. */
export function wireChoices(nodes: Node[], edges: Edge[], edge: Edge, end: WireEnd) {
  if (!edges.some(e => sameWire(e, edge))) return []
  const port = edge.sourceHandle ?? 'out'
  const targets = end === 'target' ? linkTargets(nodes, edges, edge.source, port, edge.id) : null
  const names = new Map<string, number>()
  for (const n of nodes) names.set(nameOf(n), (names.get(nameOf(n)) ?? 0) + 1)

  return nodes.flatMap((node, index) => {
    const data = asGraphNode(node.data)
    const name = nameOf(node)
    const title = names.get(name)! > 1 ? name + ' · #' + (index + 1) : name
    const kind = typeLabel(data.type)
    const detail = title === kind ? undefined : kind
    const row = (connection: Connection, branch?: string) => ({
      id: JSON.stringify([node.id, connection.sourceHandle]),
      title, detail: branch || detail, type: data.type, keywords: data.type + ' ' + kind,
      connection,
    })

    if (targets) {
      if (node.id === edge.target || !targets.has(node.id)) return []
      return [row({ source: edge.source, sourceHandle: port, target: node.id, targetHandle: null })]
    }

    const ports = stepPorts(data)
    return ports.flatMap(p => {
      if (node.id === edge.source && p.id === port) return []
      const connection = { source: node.id, sourceHandle: p.id, target: edge.target, targetHandle: null }
      if (!canLink(nodes, edges, connection, edge.id)) return []
      const branch = ports.some(other => other.id !== p.id && other.label === p.label)
        ? p.label + ' · ' + p.id : p.label
      return [row(connection, data.type === 'if' || data.type === 'switch' ? branch : undefined)]
    })
  }).sort((a,b) => Number(b.connection.source === edge.source) - Number(a.connection.source === edge.source))
}

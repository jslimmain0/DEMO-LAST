import type { Edge, Node, XYPosition } from '@xyflow/react'
import { stepSize } from './arrangeSteps'
import { NODE_W } from './nodeMeta'

// Main axis follows the flow. A single placement algorithm works for both TB and LR.
type Box = { start: number; cross: number; length: number; span: number }

function bounds(node: Node, vertical: boolean): Box {
  const { width, height } = stepSize(node)
  const { x, y } = node.position
  return vertical
    ? { start: y, cross: x, length: height, span: width }
    : { start: x, cross: y, length: width, span: height }
}

function move(node: Node, box: Box, vertical: boolean): Node {
  const position = vertical ? { x: box.cross, y: box.start } : { x: box.start, y: box.cross }
  if (position.x === node.position.x && position.y === node.position.y) return node
  return { ...node, position, data: { ...node.data, ...position } }
}

const center = (box: Box) => box.cross + box.span / 2
const aligned = (a: Box, b: Box) => Math.abs(center(a) - center(b)) <= 24 || Math.abs(a.cross - b.cross) <= 24
const margin = 32
const stepGap = (vertical: boolean) => vertical ? 88 : 110
const sameRow = (a: Box, b: Box) => a.start < b.start + b.length + margin && b.start < a.start + a.length + margin
const overlaps = (a: Box, b: Box) => sameRow(a, b) && a.cross < b.cross + b.span + margin && b.cross < a.cross + a.span + margin

// The nearest free position on this row is either the desired point or the
// boundary of an occupied interval. This also works for arbitrarily wide notes.
function freePosition(desired: Box, occupied: Box[]): Box {
  const row = occupied.filter(box => sameRow(desired, box))
  if (!row.some(box => overlaps(desired, box))) return desired
  const candidates = row.flatMap(box => [box.cross - desired.span - margin, box.cross + box.span + margin])
  candidates.sort((a, b) => Math.abs(a - desired.cross) - Math.abs(b - desired.cross))
  for (const cross of candidates) {
    const candidate = { ...desired, cross }
    if (!row.some(box => overlaps(candidate, box))) return candidate
  }
  return desired
}

/** Keep the terminal's lane when a new wire would bend backwards or leave
 * too little space for its insert button. Existing routes never move on load. */
export function placeLinkedEnd(nodes: Node[], edges: Edge[], link: Edge, vertical: boolean): Node[] {
  const end = nodes.find(n => n.id === link.target)
  if (end?.data.type !== 'end' || edges.some(e => e.source === end.id)) return nodes
  const parents = new Set(edges.filter(e => e.target === end.id).map(e => e.source))
  if (parents.has(link.source)) return nodes
  const source = nodes.find(n => n.id === link.source)
  if (!source) return nodes
  const from = bounds(source, vertical)
  const desired = bounds(end, vertical)
  let last = from.start + from.length
  if (desired.start >= last + 50) return nodes

  const occupied = []
  for (const node of nodes) {
    if (node === end) continue
    const box = bounds(node, vertical)
    if (parents.has(node.id)) last = Math.max(last, box.start + box.length)
    occupied.push(box)
  }
  desired.start = last + stepGap(vertical)
  const placed = move(end, freePosition(desired, occupied), vertical)
  return nodes.map(n => n === end ? placed : n)
}

/** Move just the part of a straight chain that lacks clearance. Don't push a
 * join, fork, turn or unrelated item. If blocked, leave every old node in place. */
function makeRoom(nodes: Node[], edges: Edge[], destination: Node, step: Box, vertical: boolean, gap: number) {
  const shifted = new Map<string, Box>()
  let node: Node | undefined = destination
  let previous = step
  while (node) {
    const box = bounds(node, vertical)
    const start = previous.start + previous.length + gap
    if (box.start >= start) break
    if (['start', 'note', 'group'].includes(String(node.data.type))) return null
    const id: string = node.id
    const next = edges.filter(edge => edge.source === id)
    if (shifted.has(id) || edges.filter(edge => edge.target === id).length !== 1 || next.length > 1) return null
    if (node !== destination && !aligned(previous, box)) return null
    previous = { ...box, start }
    shifted.set(id, previous)
    node = next.length ? nodes.find(n => n.id === next[0].target) : undefined
  }
  const fixed = nodes.filter(n => !shifted.has(n.id)).map(n => bounds(n, vertical))
  if ([step, ...shifted.values()].some(box => fixed.some(other => overlaps(box, other)))) return null
  return nodes.map(n => {
    const box = shifted.get(n.id)
    return box ? move(n, box, vertical) : n
  })
}

/** Position one new step. Manual drop positions are flow-space top left coordinates. */
export function placeStep(
  nodes: Node[], edges: Edge[], step: Node, source: Node, vertical: boolean,
  options: { destination?: Node; position?: XYPosition; lane?: number } = {},
): Node[] {
  const gap = stepGap(vertical)
  const from = bounds(source, vertical)
  const desired = bounds(step, vertical)
  const { destination, position, lane = 0 } = options
  const offset = lane * (vertical ? NODE_W + 66 : Math.max(desired.span, 122) + 52)
  desired.start = from.start + from.length + gap
  desired.cross = Math.round(center(from) + offset - desired.span / 2)

  if (position) {
    desired.start = vertical ? position.y : position.x
    desired.cross = vertical ? position.x : position.y
  } else if (destination) {
    const to = bounds(destination, vertical)
    const available = to.start - from.start - from.length - desired.length
    desired.cross = Math.round((center(from) + center(to)) / 2 - desired.span / 2)
    if (available < 128 && to.start > from.start && aligned(from, to)) {
      const shifted = makeRoom(nodes, edges, destination, desired, vertical, gap)
      if (shifted) return [...shifted, move(step, desired, vertical)]
    }
    desired.start = Math.round(from.start + from.length + available / 2)
  }
  const free = freePosition(desired, nodes.map(n => bounds(n, vertical)))
  return [...nodes, move(step, free, vertical)]
}

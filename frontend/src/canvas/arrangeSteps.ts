import type { Edge, Node } from '@xyflow/react'
import { NODE_W, TERMINAL_W } from './nodeMeta'

/** Bounds are in flow units, independent of zoom. Estimate the card until React Flow measures it. */
export function stepSize(node: Node) {
  const type = node.data.type
  const terminal = type === 'start' || type === 'end'
  const ports = Array.isArray(node.data.switchPorts) ? node.data.switchPorts.length || 2 : 2
  const fallbackW = terminal ? TERMINAL_W : type === 'group' ? Number(node.data.groupW || 396) : type === 'note' ? 220 : NODE_W
  // Only NodeCard collapses. Old "collapse all" saves also flag IF and switch cards.
  const compact = node.data.collapsed && type !== 'if' && type !== 'note'
  const fallbackH = terminal ? 85 : type === 'group' ? Number(node.data.groupH || 264) :
    type === 'switch' ? 82 + ports * 30 : compact ? 62 : 122
  return { width: node.measured?.width || fallbackW, height: node.measured?.height || fallbackH }
}

/** Include the floating quick-start controls without changing saved node positions. */
export function stepBounds(nodes: readonly Node[], first?: Node) {
  if (!nodes.length) return { x: 0, y: 0, width: 0, height: 0 }
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
  for (const node of nodes) {
    const size = stepSize(node)
    x = Math.min(x, node.position.x)
    y = Math.min(y, node.position.y)
    right = Math.max(right, node.position.x + size.width)
    bottom = Math.max(bottom, node.position.y + size.height + (node === first ? 100 : 0))
  }
  return { x, y, width: right - x, height: bottom - y }
}

/** Shift only as far as needed to clear all notes along this axis. */
function clearOffset(ranges: [number, number][]) {
  let offset = 0
  for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
    if (start >= offset) break
    offset = Math.max(offset, Math.ceil(end))
  }
  return offset
}

/** Longest incoming path determines the row. Widths, terminal centers and branch spacing use actual card sizes. */
export function arrangeSteps(nodes: Node[], edges: Edge[], direction?: 'TB' | 'LR'): Node[] {
  const vertical = direction === 'TB'
  const tasks = nodes.filter(n => !['group','note'].includes(String(n.data.type)))
  if (tasks.length === 0) return nodes
  const parents = new Map(tasks.map(n => [n.id, 0]))
  const children = new Map<string,string[]>()
  const crossAxis = (n: Node) => vertical ? n.position.x : n.position.y
  for (const { source, target } of edges) {
    if (!parents.has(source) || !parents.has(target)) continue
    const list = children.get(source) ?? []
    list.push(target)
    children.set(source, list)
    parents.set(target, parents.get(target)! + 1)
  }
  const queue = tasks.filter(n => !parents.get(n.id)).map(n => n.id)
  const depth = new Map<string,number>()
  let last = 0
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]
    const row = depth.get(id) ?? 0
    last = Math.max(last, row)
    for (const target of children.get(id) ?? []) {
      depth.set(target, Math.max(row + 1, depth.get(target) ?? 0))
      parents.set(target, parents.get(target)! - 1)
      if (!parents.get(target)) queue.push(target)
    }
  }
  const rows: Node[][] = []
  for (const n of tasks) {
    // Cyclic imports remain editable, including when there are no start nodes.
    const level = parents.get(n.id) ? (queue.length ? last + 1 : 0) : depth.get(n.id) ?? 0
    ;(rows[level] ??= []).push(n)
  }
  const gap = vertical ? 66 : 52
  const rowSizes = rows.map(row => {
    let length = 0
    let span = -gap
    const cells = row.sort((a,b) => crossAxis(a) - crossAxis(b)).map(n => {
      const { width, height } = stepSize(n)
      const advance = vertical ? height : width
      const across = vertical ? width : height
      span += gap + across
      length = Math.max(length, advance)
      return { n, advance, across }
    })
    return { length, span, cells }
  })
  const maxSpan = rowSizes.reduce((max, row) => Math.max(max, row.span), 0)
  const positions = new Map<string,{x:number;y:number}>()
  // Notes stay at their authored positions. Move the complete layout together
  // so avoiding one note never disturbs a straight path, join or lane order.
  const notes = nodes.filter(n => n.data.type === 'note').map(n => ({ ...n.position, ...stepSize(n) }))
  const blockedX: [number, number][] = []
  const blockedY: [number, number][] = []
  const margin = 32
  let along = 66
  for (const {length,span,cells} of rowSizes) {
    let across = 66 + (maxSpan - span) / 2
    for (const cell of cells) {
      const main = Math.round(along + (length - cell.advance) / 2)
      const cross = Math.round(across)
      const x = vertical ? cross : main
      const y = vertical ? main : cross
      positions.set(cell.n.id, { x, y })
      const width = vertical ? cell.across : cell.advance
      const height = vertical ? cell.advance : cell.across
      for (const note of notes) {
        const dx = note.x - x, dy = note.y - y
        if (dy < height + margin && dy + note.height > -margin) blockedX.push([dx - width - margin, dx + note.width + margin])
        if (dx < width + margin && dx + note.width > -margin) blockedY.push([dy - height - margin, dy + note.height + margin])
      }
      across += cell.across + gap
    }
    along += length + (vertical ? 88 : 110)
  }
  const right = clearOffset(blockedX)
  const down = clearOffset(blockedY)
  return nodes.map(n => {
    const cell = positions.get(n.id)
    if (!cell) return n
    const p = right <= down ? { x: cell.x + right, y: cell.y } : { x: cell.x, y: cell.y + down }
    return (n.position.x === p.x && n.position.y === p.y) ? n :
      { ...n, position: p, data: { ...n.data, ...p } }
  })
}

// Older flows were laid out with narrower cards. Offer a reversible layout command only
// when task cards actually overlap, without changing the file when a flow is opened.
export function hasStepOverlap(nodes: Node[]): boolean {
  if (nodes.some(n => n.dragging)) return false
  const cards = nodes
    .filter(n => !n.hidden && n.data.type !== 'group' && n.data.type !== 'note')
    .map(n => {
      const { x, y } = n.position
      const size = stepSize(n)
      return { x, y, right: x + size.width, bottom: y + size.height }
    })
  // Scan along the longer axis so tall flows don't compare every pair of steps.
  const bounds = stepBounds(nodes)
  const vertical = bounds.height > bounds.width
  cards.sort((a,b) => vertical ? a.y - b.y : a.x - b.x)
  for (let i = 0; i < cards.length; i++) {
    const a = cards[i]
    for (let j = i + 1; j < cards.length; j++) {
      const b = cards[j]
      if (vertical ? b.y >= a.bottom - 3 : b.x >= a.right - 3) break
      if (a.x < b.right - 3 && b.x < a.right - 3 && a.y < b.bottom - 3 && b.y < a.bottom - 3) return true
    }
  }
  return false
}

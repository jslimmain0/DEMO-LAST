import type { Node } from '@xyflow/react'

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Undo only what the canvas command changed. Edits since that command belong to text
 * fields. Unchanged subtrees share their references so the common case is O(1).
 */
function restoreValue(before: unknown, after: unknown, live: unknown): unknown {
  if (after === live || before === live) return before
  if (before === after) return live
  if (Array.isArray(before) && Array.isArray(after) && Array.isArray(live)) {
    // Rows may have been inserted, removed, or reordered. Match by stable ID or by
    // unchanged object identity first. Never transfer a value to a different row.
    const indexed = before.every(row => record(row) && row.id != null)
    const byId = new Map(indexed ? after.map((row, index) => [row.id, index]) : [])
    return before.map((row, index) => {
      const same = indexed ? byId.get(row.id) : after.indexOf(row)
      const i = same != null && same >= 0 ? same : !indexed && before.length === after.length ? index : -1
      if (i < 0 || i >= live.length || (indexed && live[i]?.id !== row.id)) return row
      return restoreValue(row, after[i], live[i])
    })
  }
  if (record(before) && record(after) && record(live)) {
    const restored = { ...before }
    for (const key of new Set([...Object.keys(after), ...Object.keys(live)])) {
      if (after[key] === live[key]) continue
      if (!(key in live)) delete restored[key]
      else restored[key] = restoreValue(before[key], after[key], live[key])
    }
    return restored
  }
  // A control changed both the mode and its dependent value. Restore the matching pair.
  return before
}

export function restoreNodeData(before: Node[], after: Node[], live: Node[]) {
  if (after === live) return before
  const previous = new Map(after.map(node => [node.id, node.data]))
  const current = new Map(live.map(node => [node.id, node.data]))
  let nodes = before
  before.forEach((node, index) => {
    const old = previous.get(node.id)
    const now = current.get(node.id)
    if (!old || !now || old === now || node.data === now || old.type !== now.type) return
    const data = restoreValue(node.data, old, now) as Node['data']
    if (data === node.data) return
    if (nodes === before) nodes = [...before]
    nodes[index] = { ...node, data }
  })
  return nodes
}

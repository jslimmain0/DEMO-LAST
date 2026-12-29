import { useMemo } from 'react'
import { parseSimpleCondition } from '../binding/simpleCondition'
import { requestOutputs } from '../binding/requestFields'
import { bindingToToken, parseToken } from '../lib/tokenGrammar'
import { getReachInfoCached } from '../lib/reachable'
import { useEditorStore } from '../store/editorStore'
import { asGraphNode } from './graphAdapter'

/** Read the field name from its source so a rename is immediately reflected on the card. */
export function ConditionCaption({ expression, fallback }: { expression?: string; fallback: string }) {
  const first = expression?.startsWith('{{') ? parseToken(expression.slice(0, expression.indexOf('}}') + 2)) : null
  const sourceId = !first?.scope && first?.sourceId
  const data = useEditorStore(s => {
    if (!sourceId || !getReachInfoCached(s.nodes, s.edges).reachable.has(sourceId)) return
    return s.nodes.find(n => n.id === sourceId)?.data
  })
  const key = first?.key
  const label = useMemo(() => {
    if (!data || !sourceId || !key) return
    const node = asGraphNode(data)
    const output = requestOutputs(node).find(item => item.key === key)
    if (!output) return
    const token = bindingToToken({ key, sourceId })
    return parseSimpleCondition(expression, [{ ...output, source: node.name || sourceId, token }])?.summary
  }, [expression, data, sourceId, key])
  const title = label || expression || fallback
  return <div className="fl-task-subtitle" title={title}>{title}</div>
}

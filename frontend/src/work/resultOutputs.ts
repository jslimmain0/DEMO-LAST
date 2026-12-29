import type { ExecutionDetail, FlowDetail } from '../api/types'
import { publicResultKeys } from './pageDraft'
import { resultValue } from './model'

/** 실행 당시 정의에 명시한 응답 항목만 제안한다. 원문, 입력값, 비밀값 및 객체 전체는 표시하지 않는다. */
export function resultOutputs(flow: FlowDetail | undefined, execution: ExecutionDetail, canEdit: boolean) {
  if (!canEdit || flow?.myRole === 'VIEWER' || !flow?.currentVersionId || execution.status !== 'SUCCEEDED' ||
      flow.id !== execution.flowId || flow.currentVersionId !== execution.flowVersionId) return []
  const nodes = new Map(flow.graph.nodes.map(node => [node.id, node]))
  if (flow.graph.nodes.some(n => n.type === 'start' && n.workScreen?.results?.length)) return []
  return execution.nodes.flatMap(row => {
    const node = nodes.get(row.nodeId)
    if (!node || row.status !== 'SUCCEEDED' || (node.type !== 'http' && node.type !== 'tcp')) return []
    const declared = new Set(node.outputs?.filter(o => o.type !== 'secret').map(o => o.key))
    if (!declared.size) return []
    const fields = publicResultKeys(node).filter(key => {
      if (!declared.has(key)) return false
      const value = resultValue(row.output, key)
      return typeof value === 'number' || typeof value === 'boolean' || (typeof value === 'string' && value.length > 0)
    }).map(key => ({ node: node.id, key, label: key }))
    return fields.length ? [{ id: node.id, title: node.name || row.nodeName || node.id, fields }] : []
  })
}

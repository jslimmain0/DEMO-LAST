import type { ExecutionDetail, GraphNode, WorkScreen } from '../api/types'
import { resultValue } from './model'
import { isSecretResult } from './pageDraft'

interface Props {
  results: WorkScreen['results']
  steps: GraphNode[]
  execution: ExecutionDetail | null
}

export function TaskResults({ results, steps, execution }: Props) {
  if (!results?.length) return null
  const output = (nodeId: string, key: string) => {
    if (execution?.status !== 'SUCCEEDED' || !key) return '—'
    const step = steps.find(n => n.id === nodeId)
    if (!step || ['start', 'end', 'note', 'group'].includes(step.type) || isSecretResult(step, key)) return '—'
    const node = execution.nodes.find(n => n.nodeId === nodeId)
    const value = resultValue(node?.output, key)
    return value == null ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value)
  }
  return <dl className="wk-data">
    {results.map((result, i) => <div key={i}>
      <dt>{result.label || result.key || '결과 이름'}</dt>
      <dd>{output(result.node, result.key)}</dd>
    </div>)}
  </dl>
}

import type { Node } from '@xyflow/react'
import type { Binding, GraphNode, NodeField } from '../api/types'
import { tokenRegex } from '../lib/tokenGrammar'
import { asGraphNode } from './graphAdapter'

// Bare tokens use the most recent matching output, never a request field.
function provides(node: GraphNode, path: string) {
  const matches = (key: string) => !!key && (key === path || path.startsWith(key + '.') || path.startsWith(key + '['))
  if (node.type === 'set') return node.vars?.some(v => matches(v.key))
  if (node.type === 'input') return node.waitFields?.some(f => matches(f.key))
  if (node.type === 'assert') return path === 'result'
  if (node.type === 'wait' && (path === 'url' || path === 'body')) return true
  if (node.type === 'http') {
    if (path === 'httpStatus') return true
    if (node.appScheme && (path === 'appScheme' || path === node.appScheme.responseKey)) return true
    if (node.respType === 'text' || node.respType === 'binary') return path === 'body'
  }
  return node.outputs?.some(o => matches(o.key)) || node.agentOutputs?.some(matches)
}

// Match the engine's NodeReferences execution fields. Labels, row keys, option
// values and inactive drafts can contain literal text that looks like a token.
function readsStep(node: GraphNode, id: string, previous?: GraphNode) {
  const read = (text?: string | null, bound?: Binding | null) => {
    if (bound) return bound.sourceId === id
    if (typeof text !== 'string' || !text.includes('{{')) return false
    for (const [, path, , source] of text.matchAll(tokenRegex())) {
      if (source === id || (!source && previous && provides(previous, path))) return true
    }
    return false
  }
  const rows = (fields?: NodeField[]) => fields?.some(f => f.key?.trim() && read(f.value, f.bound))
  switch (node.type) {
    case 'start': return node.workScreen?.results?.some(result => result.node === id)
    case 'set': return rows(node.vars)
    case 'if': case 'assert': return read(node.condition)
    case 'input': return read(node.waitMsg)
    case 'form': return read(node.formAction) || (node.jsonRaw ? read(node.rawBody) : rows(node.fields?.body))
    case 'transform': return rows(node.fields?.body) || Object.values(node.config ?? {}).some(value => read(value))
    case 'tcp': return (!node.agentMock && read(node.tcpHost)) || Object.values(node.tcpValues ?? {}).some(value => read(value))
    case 'http':
      if ((!node.agentMock || node.reqMode === 'client') && read(node.baseUrl, node.baseUrlBound)) return true
      if (read(node.path)) return true
      if (node.paramsRaw ? read(node.rawParams) : rows(node.fields?.params)) return true
      if (node.headersRaw ? read(node.rawHeaders) : rows(node.fields?.headers)) return true
      if (['GET', 'HEAD'].includes((node.method ?? 'GET').toUpperCase())) return false
      return node.jsonRaw || node.bodyType === 'raw' || node.bodyType === 'xml'
        ? read(node.rawBody) : rows(node.fields?.body)
    default: return false
  }
}

/** A callback URL can be used before its producer, and page results live on
 * START. Only infer a bare token's source for an unambiguous direct successor. */
export function stepInUse(nodes: Node[], step: Node, directSuccessor: string | null) {
  return nodes.some(other => other !== step && readsStep(
    asGraphNode(other.data), step.id, other.id === directSuccessor ? asGraphNode(step.data) : undefined,
  ))
}

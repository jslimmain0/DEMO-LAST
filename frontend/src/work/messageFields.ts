import type { GraphEdge, GraphNode } from '../api/types'
import { bindingToToken, isTokenizable, tokenRegex } from '../lib/tokenGrammar'
import { resultKeys } from './model'
import { isSecretResult } from './pageDraft'

/** 호출의 요청 본문, 환경, 시크릿을 노출하지 않고 현재 단계의 조상 출력만 안내 문구에 제안한다. */
export function messageFields(nodes: GraphNode[], edges: GraphEdge[], target: string) {
  const sources = new Map(nodes.map(node => [node.id, node]))
  const incoming = new Map<string, string[]>()
  for (const edge of edges) {
    if (!sources.has(edge.from) || !sources.has(edge.to)) continue
    const links = incoming.get(edge.to) ?? []
    links.push(edge.from)
    incoming.set(edge.to, links)
  }
  const upstream = new Set([target])
  for (const id of upstream) {
    for (const prev of incoming.get(id) ?? []) upstream.add(prev)
  }
  upstream.delete(target)
  return [...upstream].flatMap(sourceId => {
    const node = sources.get(sourceId)!
    return resultKeys(node).flatMap(key => {
      const binding = { sourceId, key }
      if (!isTokenizable(binding) || isSecretResult(node, key)) return []
      const name = node.waitFields?.find(f => f.key === key)?.label || key
      return [{ token: bindingToToken(binding), name, source: node.name || node.id }]
    })
  })
}

export function previewMessage(message: string | undefined, fields: ReturnType<typeof messageFields>, example?: (id: string, key: string) => string | undefined) {
  return message?.replace(tokenRegex(), (_, key, scope, sourceId) => {
    if (!sourceId || scope) return '…'
    const token = bindingToToken({ key, sourceId })
    const field = fields.find(f => f.token === token)
    return field ? example?.(sourceId, key) ?? '〔' + field.name + '〕' : '…'
  })
}

export type OutputUse = { id?: string; name: string }

// 입력 항목의 이름을 바꾸기 전에 명시적으로 연결된 단계를 보여준다.
// 출처가 없는 자동 토큰과 요청값(@req:)은 이 입력의 출력으로 단정하지 않는다.
export function outputUses(nodes: GraphNode[], results: { node: string; key: string }[] | undefined,
  sourceId: string, key: string): OutputUse[] {
  if (!key) return []
  const matches = (path: string) => path === key || path.startsWith(key + '.') || path.startsWith(key + '[')
  const uses = (value: unknown): boolean => {
    if (typeof value === 'string' && value.includes('{{')) {
      for (const [, path, scope, id] of value.matchAll(tokenRegex())) {
        if (id === sourceId && !scope && matches(path)) return true
      }
    }
    if (!value || typeof value !== 'object') return false
    if ('sourceId' in value && value.sourceId === sourceId && 'key' in value &&
      typeof value.key === 'string' && !('scope' in value && value.scope === 'req') && matches(value.key)) return true
    return Object.values(value).some(uses)
  }
  const list: OutputUse[] = nodes.filter(node => node.id !== sourceId && uses(node))
    .map(node => ({ id: node.id, name: node.name || node.id }))
  if (results?.some(result => result.node === sourceId && matches(result.key))) list.push({ name: '실행 결과' })
  return list
}

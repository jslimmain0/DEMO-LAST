import type { GraphNode, NodeOutput, ResponseHints } from '../api/types'
import { inferOutputType } from './bulkPaste'

type Response = { output?: unknown; responseHints?: ResponseHints }
export type ResponseField = { key: string; type: string }
export type ResponseFields = { fields: ResponseField[]; limited: boolean }
type Kind = 'http' | 'wait'

// ResponseHints.kt와 같은 상한. 명시적인 실키가 중첩 경로보다 우선한다(TokenResolver.dig).
const validPath = /^[\w.[\]가-힣-]+$/
const automatic = (kind: Kind, key: string) => kind === 'http' ? key === 'httpStatus' : key === 'url' || key === 'body'
const fieldTypes = new Set(['string', 'number', 'boolean', 'array', 'object'])

/** 이미 인가된 출력 또는 값 없는 제안만 사용한다. responseText 원문을 다시 파싱하지 않는다. */
export function responseFields(result: Response, kind: Kind): ResponseFields | null {
  const { output, responseHints } = result
  const fields = new Map<string, string>()
  let limited = false
  let remaining = 512
  const valid = (path: string) => path.length <= 256 && validPath.test(path)
  if (kind === 'http' && responseHints) {
    limited = responseHints.limited
    for (const [key, type] of Object.entries(responseHints.fields)) {
      if (--remaining < 0 || fields.size >= 256) { limited = true; break }
      if (automatic(kind, key)) continue
      if (!valid(key) || !fieldTypes.has(type)) { limited = true; continue }
      fields.set(key, type)
    }
  } else {
    if (!output || typeof output !== 'object') return null
    function visit(value: unknown, prefix: string, depth: number) {
      if (!value || typeof value !== 'object') return
      if (depth >= 10) { limited = true; return }
      const array = Array.isArray(value)
      for (const name in value) {
        if (!Object.hasOwn(value, name)) continue
        const item: unknown = (value as Record<string, unknown>)[name]
        // 필터링된 HTTP 응답에 항상 붙는 body: null은 실제 수신 필드가 아니다.
        if (!depth && (automatic(kind, name) || (kind === 'http' && name === 'body' && item == null))) continue
        if (--remaining < 0 || fields.size >= 256) { limited = true; break }
        const path = array ? prefix + '[' + name + ']' : prefix ? prefix + '.' + name : name
        const special = /[.[\]]/.test(name)
        if (!valid(path) || !name || (depth && special)) { limited = true; continue }
        if (!depth || !Object.hasOwn(output as object, path)) fields.set(path, inferOutputType(item))
        if (special && item && typeof item === 'object') limited = true
        else visit(item, path, depth + 1)
      }
    }
    visit(output, '', 0)
  }
  return { fields: Array.from(fields, ([key, type]) => ({ key, type })), limited }
}

/** 중첩 객체·배열 전체는 별도 선택으로 두어 한꺼번에 추가할 때 같은 값을 두 번 받지 않는다. */
export function unmappedFields(received: ResponseFields, outputs: NodeOutput[]) {
  const names = new Set(received.fields.map(f => f.key))
  const declared = new Set(outputs.map(o => o.key.trim()).filter(Boolean))
  const indexed = new Map<string, string>()
  for (const { key } of received.fields) {
    if (key.includes('[')) indexed.set(key.replace(/\[(\d+)\]/g, '.$1'), key)
  }
  for (const key of outputs.map(o => o.key.trim())) {
    if (names.has(key)) continue
    // 배열 응답의 첫 원소는 id와 [0].id 모두로 접근할 수 있다.
    const alias = indexed.get(key) ?? indexed.get('.0.' + key.replace(/\[(\d+)\]/g, '.$1'))
    if (alias) declared.add(alias)
  }
  const parents = new Set<string>()
  for (const { key } of received.fields) {
    for (const m of key.matchAll(/[.[]/g)) {
      if (m.index) parents.add(key.slice(0, m.index))
    }
  }
  const leaves: ResponseField[] = []
  const groups: ResponseField[] = []
  for (const field of received.fields) {
    if (declared.has(field.key)) continue
    const container = parents.has(field.key) && (field.type === 'object' || field.type === 'array')
    const covered = [...field.key.matchAll(/[.[]/g)].some(m => declared.has(field.key.slice(0, m.index)))
    if (container || covered) groups.push(field)
    else leaves.push(field)
  }
  return { leaves, groups }
}

/** 출력 목록만 편집해도 기존 응답은 그대로 유효하다. 요청을 수정하면 새 요청과 이전 테스트를 구분한다. */
export function requestChanged(tested: GraphNode | null, current: GraphNode) {
  if (!tested || tested === current) return false
  return JSON.stringify({ ...tested, outputs: undefined }) !== JSON.stringify({ ...current, outputs: undefined })
}

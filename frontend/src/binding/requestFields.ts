import type { GraphNode, NodeField } from '../api/types'
import { duplicateKeys } from '../lib/bulkPaste'
import { newId } from '../lib/ids'
import { bindingToToken, parseToken } from '../lib/tokenGrammar'
import { resultKeyOK } from '../work/model'
import { isSecretResult } from '../work/pageDraft'
import type { BindableSource } from './upstream'

export type RequestOutput = { key: string; label: string; type: string }
export type FieldLink = RequestOutput & { source: string; token: string; row?: NodeField }

const jsonTypes = new Map([
  ['number', 'number'], ['int', 'number'], ['boolean', 'boolean'], ['string', 'string'],
  ['select', 'string'], ['radio', 'string'], ['date', 'string'], ['textarea', 'string'],
  ['multiselect', 'array'], ['array', 'array'], ['object', 'json'], ['json', 'json'],
])

/** 일반 피커와 달리 사용자가 선언한 출력 이름만 받는다. 요청·환경·시크릿·실행 전 입력은 제외한다. */
export function requestOutputs(node: GraphNode): RequestOutput[] {
  if (['env', 'secret', 'input'].includes(node.id)) return []
  let fields: { key: string; type?: string; label?: string }[]
  switch (node.type) {
    case 'input': fields = node.waitFields ?? []; break
    case 'http':
      if (node.respType === 'binary' || node.respType === 'text') return []
      fields = (node.outputs ?? []).filter(o => o.key !== 'httpStatus')
      break
    case 'wait': fields = (node.outputs ?? []).filter(o => o.key !== 'body' && o.key !== 'url'); break
    case 'tcp': case 'transform': fields = node.outputs ?? []; break
    // 다른 값의 별칭은 원래 출처를 선택하도록 한다.
    case 'set': fields = (node.vars ?? []).filter(v => !v.secret && !v.bound && !v.value?.includes('{{')); break
    default: return []
  }
  const hasSecrets = node.outputs?.some(o => o.type === 'secret') || node.vars?.some(v => v.secret)
  const safe = new Map<string, RequestOutput>()
  for (const field of fields) {
    const key = field.key
    const type = jsonTypes.get(field.type ?? 'string')
    if (!type || !resultKeyOK(key)) continue
    const parsed = parseToken(bindingToToken({ key, sourceId: node.id }))
    if (!parsed || parsed.scope || parsed.key !== key || parsed.sourceId !== node.id) continue
    if (hasSecrets && isSecretResult(node, key)) continue
    safe.set(key, { key, label: field.label?.trim() || key, type })
  }
  return [...safe.values()]
}

// JSON에서 customer 와 customer.id, items.name 과 items[0]은 뒤에 넣은 값이 앞의 값을 덮는다.
const pathOf = (key: string) => key.replaceAll(']', '').split(/[.[]/).filter(Boolean)
const index = (part: string) => /^\d+$/.test(part)
const empty = (row: NodeField) => !row.bound && (row.value == null || row.value === '')
function overlaps(a: string[], b: string[]) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === b[i]) continue
    if (!i) return false
    if (index(a[i]) !== index(b[i])) return true
    return index(a[i]) && Number(a[i]) === Number(b[i])
  }
  return true
}

/** 한 필드만 추가하거나 이름이 같은 빈 행을 채운다. 이미 사용한 값과 모호한 대상은 제안하지 않는다. */
export function availableLinks(sources: BindableSource[], rows: NodeField[], json: boolean): FieldLink[] {
  const used = new Set<string>()
  const existing = new Map<string, NodeField | null>()
  for (const row of rows) {
    const key = row.key.trim()
    const binding = row.bound ?? parseToken(row.value ?? '')
    if (binding?.sourceId && !binding.scope) used.add(bindingToToken({ key: binding.key, sourceId: binding.sourceId }))
    if (key) existing.set(key, existing.has(key) || row.key !== key || !empty(row) ? null : row)
  }
  const paths = json ? [...existing.keys()].map(key => ({ key, parts: pathOf(key) })) : []
  const blank = rows.find(row => !row.key && empty(row) && !row.type)
  const repeated = duplicateKeys(sources.filter(src => src.requestOutputs?.length).map(src => src.name))
  const options: FieldLink[] = []
  for (const src of sources) {
    const name = src.name.trim() || src.id
    const source = repeated.has(name) ? `${name} #${src.id}` : name
    for (const output of src.requestOutputs ?? []) {
      const { key } = output
      const token = bindingToToken({ key, sourceId: src.id })
      const target = existing.get(key)
      if (target === null || used.has(token)) continue
      if (json) {
        const path = pathOf(key)
        // 요청 본문의 최상위는 객체다. 큰 인덱스는 미리보기에서 빈 배열을 과도하게 만든다.
        if (target?.type === 'null' || !path.length || key.startsWith('[')) continue
        if (path.slice(1).some(p => /^-\d+$/.test(p) || (index(p) && Number(p) > 999))) continue
        if (paths.some(p => p.key !== key && overlaps(path, p.parts))) continue
      }
      options.push({ ...output, source, token, row: target ?? blank })
    }
  }
  return options
}

export function connectField(rows: NodeField[], link: FieldLink, json: boolean) {
  const row: NodeField = {
    ...link.row, id: link.row?.id || newId(), key: link.key, value: link.token,
    ...(json && !link.row?.type ? { type: link.type } : {}),
  }
  return { id: row.id, rows: link.row ? rows.map(r => r === link.row ? row : r) : [...rows, row] }
}

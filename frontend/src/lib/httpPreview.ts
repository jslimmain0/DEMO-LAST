import type { BindableSource } from '../binding/upstream'
import { fieldsToRaw, type KV } from './bodyConvert'
import { parseToken, tokenRegex } from './tokenGrammar'

const formats = new Map([
  ['number', '숫자'], ['boolean', '참/거짓'], ['json', 'JSON'], ['array', '배열'], ['object', '객체'],
])

/** 값은 실행 시점에 정해진다. 이름과 선언된 형식만 표시하고 복사·저장용 템플릿은 건드리지 않는다. */
export function requestPreview(header: string, body: string, jsonFields: KV[] | undefined, sources: BindableSource[]) {
  const join = (head: string, content: string) => content ? head + '\n\n' + content : head
  const template = join(header, body)
  if (!template.includes('{{')) return { template, display: template }

  const byId = new Map(sources.map(source => [source.id, source]))
  function nameOf(text: string, field?: KV): string | undefined {
    const token = parseToken(text)
    if (!token?.sourceId) return
    const source = byId.get(token.sourceId)
    if (!source) return
    const item = source.items.find(v => v.key === token.key && v.scope === token.scope)
    if (!item) return
    const output = token.scope ? undefined : source.requestOutputs?.find(v => v.key === token.key)
    const key = item.label || output?.label || token.key
    const label = source.type === 'input' && source.name === '사용자 입력' && !token.scope && item.label ? key
      : [source.name, token.scope ? '요청' : '', key].filter(Boolean).join(' · ')
    // 단일 연결의 원래 타입은 유지된다. 명시한 변환 형식이 있으면 그 형식이 우선이다.
    const type = field && (formats.get(field.type ?? '') ?? formats.get(output?.type ?? ''))
    return '‹' + label.replace(/[\r\n\t]+/g, ' ') + (type ? ' · ' + type : '') + '›'
  }

  const substitute = (text: string) => text.replace(tokenRegex(), raw => nameOf(raw) ?? raw)
  const formatted = body && jsonFields
    ? fieldsToRaw(jsonFields, 'json', (field, literal) => {
        // JSON 필드 전체가 연결이면 따옴표로 감싸지 않는다. Raw와 부분 문자열의 따옴표는 보존한다.
        if (!field.value?.includes('{{')) return literal
        return nameOf(field.value, field) ?? substitute(literal)
      })
    : substitute(body)
  return { template, display: join(substitute(header), formatted) }
}

import type { FieldLink } from './requestFields'

export function quickConditions({ token, type }: FieldLink) {
  const choices = [
    { label: '값 있음', expression: `${token} != null` + (type === 'string' ? ` and ${token} != ''` : '') },
    { label: '값 없음', expression: `${token} == null` + (type === 'string' ? ` or ${token} == ''` : '') },
  ]
  if (type === 'boolean') choices.push(
    { label: '참', expression: `${token} == true` },
    { label: '거짓', expression: `${token} == false` },
  )
  return choices
}

// SpEL은 문자열 안의 작은따옴표를 두 번 쓰고, 큰 정수에는 L을 붙인다.
function literal(value: string, numeric: boolean) {
  if (!value) return ''
  if (!numeric) return value.includes('{{') || /[\r\n]/.test(value) ? '' : "'" + value.replaceAll("'", "''") + "'"
  const n = Number(value)
  // 아주 작은 소수는 기존 생성기가 지수 표기로 저장한다.
  const savedDecimal = value.includes('e-') && String(n) === value
  if (!Number.isFinite(n) || (!savedDecimal && !/^-?(?:\d+|\d*\.\d+)$/.test(value.trim()))) return ''
  if (Number.isInteger(n) && !Number.isSafeInteger(n)) return ''
  return String(n) + (Number.isInteger(n) && Math.abs(n) > 2147483647 ? 'L' : '')
}

export function comparison({ token, type }: FieldLink, op: string, value: string) {
  const right = literal(value, type === 'number')
  if (!right) return ''
  // SpEL에서 null은 숫자보다 작으며 다른 값과 같지 않다. 항목이 없으면 비교를 건너뛴다.
  const guard = ['<', '<=', '!='].includes(op) ? `${token} != null and ` : ''
  return `${guard}${token} ${op} ${right}`
}

export type SimpleCondition = { link: FieldLink; summary: string; quick?: string; op?: string; value?: string }
const symbols: Record<string, string> = { '==': '=', '!=': '≠', '>=': '≥', '<=': '≤', '>': '>', '<': '<' }

// 현재 선택 가능한 출처와 생성한 식이 정확히 일치할 때만 간편 편집을 제공한다.
export function parseSimpleCondition(condition: string | undefined, links: FieldLink[]): SimpleCondition | undefined {
  if (!condition || condition.length > 2000) return
  const link = links.find(item => condition.startsWith(item.token))
  if (!link) return
  const quick = quickConditions(link).find(item => item.expression === condition)
  if (quick) return { link, quick: quick.label, summary: `${link.label} · ${quick.label}` }
  const numeric = link.type === 'number'
  if (!numeric && link.type !== 'string') return
  const guard = `${link.token} != null and `
  const start = condition.startsWith(guard) ? guard.length : 0
  const match = /^ (==|!=|>=|<=|>|<) (.+)$/.exec(condition.slice(start + link.token.length))
  if (!match) return
  const [, op, right] = match
  if (!numeric && op !== '==' && op !== '!=') return
  const value = numeric ? right.replace(/L$/, '') : right.slice(1, -1).replaceAll("''", "'")
  if (comparison(link, op, value) !== condition) return
  const display = numeric ? Number(value).toLocaleString('ko-KR', { maximumSignificantDigits: 17 }) : `“${value}”`
  return { link, op, value, summary: `${link.label} ${symbols[op]} ${display}` }
}

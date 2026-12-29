import type { PendingInputRequest } from '../api/types'
import { isChoice } from '../lib/choiceFields'

export type PreviewDraft = { schema: string; values: Record<string, string | string[]> }
type Field = PendingInputRequest['fields'][number]

const sensitive = /password|passcode|secret|credential|account|token|auth|otp|pin|cvc|cvv|card.?no|card.?num|개인정보|비밀|계좌|인증|카드.?번호|주민|보안|서명/i
const safe = (f: Field) => !sensitive.test(f.key + ' ' + (f.label ?? ''))

/** 미리보기에서 방문한 단계만 현재 편집기 메모리에 보관한다. 실제 실행 데이터와 합치지 않는다. */
export function capturePreview(input: PendingInputRequest, data: FormData): PreviewDraft {
  const values: PreviewDraft['values'] = Object.create(null)
  for (const field of input.fields) {
    if (!safe(field) || field.type === 'json') continue
    const raw = data.getAll(field.key).filter((v): v is string => typeof v === 'string')
    if (isChoice(field.type)) values[field.key] = raw.filter(Boolean)
    else if (raw.length) values[field.key] = raw[0]
  }
  return { schema: JSON.stringify(input.fields), values }
}

export function previewValues(draft: PreviewDraft | undefined, input: PendingInputRequest) {
  if (draft && draft.schema === JSON.stringify(input.fields)) return draft.values
}

// 문구에는 숫자·선택값만 대입한다. 입력 중인 임의 문자열이나 시크릿은 다른 단계에 표시하지 않는다.
export function exampleValue(draft: PreviewDraft | undefined, input: PendingInputRequest, key: string) {
  const field = input.fields.find(f => f.key === key)
  const value = previewValues(draft, input)?.[key]
  if (!field || !safe(field) || !value) return
  if (Array.isArray(value)) return value.length ? value.join(', ') : undefined
  if (field.type === 'number' && value.trim() && Number.isFinite(Number(value))) return String(Number(value))
  if (field.type === 'boolean' || field.type === 'date') return value
}

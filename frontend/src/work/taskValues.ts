import type { WorkField } from '../api/types'
import { choiceList, isChoice, readChoice } from '../lib/choiceFields'
import { keyOK } from './model'

// 편집 중에는 아직 키가 없거나 중복된 항목도 미리 보기에 표시한다.
export function fieldNames(fields: WorkField[]) {
  const seen = new Set<string>()
  return fields.map(field => {
    const key = typeof field.key === 'string' ? field.key.trim() : ''
    if (!keyOK(key) || seen.has(key)) return undefined
    seen.add(key)
    return key
  })
}

export function taskValues(form: HTMLFormElement, fields: WorkField[]): Record<string, unknown> {
  const data = new FormData(form)
  const values: Record<string, unknown> = {}
  fieldNames(fields).forEach((name, i) => {
    if (!name) return
    const field = fields[i]
    if (isChoice(field.kind)) {
      const selected = readChoice(data, name, field.kind, field.options)
      if (selected !== undefined) values[name] = selected
      return
    }
    const value = data.get(name)
    if (typeof value !== 'string' || value === '') return
    values[name] = fields[i].kind === 'number' ? Number(value) : value
  })
  return values
}

// 편집기 실행과 목록 실행에서 동일한 기본값을 쓴다. 없어진 선택 코드는 다시 확인한다.
export function runDefaults(fields: WorkField[], saved: Record<string, string> = {}) {
  const values: Record<string, unknown> = {}
  let needsInput = false
  fieldNames(fields).forEach((name, i) => {
    if (!name) return
    const field = fields[i]
    const raw = Object.hasOwn(saved, name) ? saved[name] : ''
    if (isChoice(field.kind)) {
      const { choices, problem } = choiceList(field.kind, field.options)
      const selected = raw ? choices.filter(o => o.value === raw) : choices.filter(o => o.selected)
      if (problem || (raw && !selected.length)) needsInput = true
      if (selected.length) values[name] = field.kind === 'multiselect' ? selected.map(o => o.value) : selected[0].value
    } else if (raw) {
      if (field.kind === 'number') {
        if (raw.trim() && Number.isFinite(Number(raw))) values[name] = Number(raw)
        else needsInput = true
      } else if (field.kind === 'date' && (!/^\d{4}-\d\d-\d\d$/.test(raw) ||
          !Number.isFinite(Date.parse(raw)) || new Date(raw).toISOString().slice(0, 10) !== raw)) needsInput = true
      else values[name] = raw
    }
    if (field.required !== false && !Object.hasOwn(values, name)) needsInput = true
  })
  return { values, needsInput }
}

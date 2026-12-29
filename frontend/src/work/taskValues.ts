import type { WorkField } from '../api/types'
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
    const value = data.get(name)
    if (typeof value !== 'string' || value === '') return
    values[name] = fields[i].kind === 'number' ? Number(value) : value
  })
  return values
}

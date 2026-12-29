import type { WorkField } from '../api/types'
import { fieldNames } from './taskValues'

export function TaskFields({ fields, disabled }: { fields: WorkField[]; disabled: boolean }) {
  const names = fieldNames(fields)
  return <fieldset disabled={disabled} className="wk-fields">
    {fields.map((field, i) => {
      const name = names[i]
      const label = field.label || name || '입력 항목'
      const required = field.required !== false
      const props = { name, required, disabled: !name, 'aria-label': label }
      return <label key={`${name ?? ':' + i}:${field.kind}`}>{label}{!required && <span> (선택)</span>}
        {field.kind === 'select' ? <select {...props} defaultValue="">
          <option value="" disabled={required}>선택하세요</option>
          {[...new Set(field.options?.map(item => item.trim()).filter(Boolean))].map(item =>
            <option key={item} value={item}>{item}</option>)}
        </select> : <input {...props} type={field.kind} step={field.kind === 'number' ? 'any' : undefined}/>}
      </label>
    })}
  </fieldset>
}

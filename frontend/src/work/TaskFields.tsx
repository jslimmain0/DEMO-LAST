import type { WorkField } from '../api/types'
import { ChoiceField } from '../components/ChoiceField'
import { isChoice } from '../lib/choiceFields'
import { fieldNames } from './taskValues'

export function TaskFields({ fields, disabled, initial }: { fields: WorkField[]; disabled: boolean; initial?: Record<string, unknown> }) {
  const names = fieldNames(fields)
  return <fieldset disabled={disabled} className="wk-fields">
    {fields.map((field, i) => {
      const name = names[i]
      const label = field.label || name || '입력 항목'
      const required = field.required !== false
      const saved = name && initial && Object.hasOwn(initial, name) ? initial[name] : undefined
      const key = `${name ?? ':' + i}:${field.kind}`
      if (isChoice(field.kind)) return <ChoiceField key={key} kind={field.kind} options={field.options}
        name={name} label={label} required={required} saved={saved}/>
      const props = { name, required, disabled: !name, 'aria-label': label, defaultValue: saved == null ? undefined : String(saved) }
      return <label key={key}><span>{label}{!required && <small> (선택)</small>}</span>
        {field.kind === 'textarea' ? <textarea {...props} rows={3}/> :
          <input {...props} type={field.kind} step={field.kind === 'number' ? 'any' : undefined}/>}
      </label>
    })}
  </fieldset>
}

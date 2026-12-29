import { useRef } from 'react'
import { AppIcon } from '../components/AppIcon'
import type { WorkField, WorkScreen } from '../api/types'
import { ChoiceField } from '../components/ChoiceField'
import { isChoice } from '../lib/choiceFields'
import { fieldNames, taskValues } from './taskValues'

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

interface PageRunProps {
  screen: WorkScreen
  disabled: boolean
  savingFirst: boolean
  unavailable?: boolean
}

export function PreviewRunActions({ screen, disabled, savingFirst, unavailable, run }: PageRunProps & { run: () => void }) {
  const custom = screen.submit?.trim()
  const hint = custom && custom !== '실행' ? '실행 화면 버튼 · ' + custom : '실행 시 실제 요청을 보낼 수 있습니다.'
  return <div className="wk-actions ip-preview-actions">
    <small>{unavailable ? '워크플로에 실행할 노드를 추가하세요.' : hint}</small>
    <button type="button" className="wk-btn" disabled={disabled || unavailable} onClick={run}>
      <AppIcon name="play" size={15}/>{savingFirst ? '저장 후 실행' : '실제 실행'}
    </button>
  </div>
}

export function PageStartForm({ focused, onRun, ...props }: PageRunProps & {
  focused: boolean
  onRun: (values: Record<string, unknown>) => void
}) {
  const ref = useRef<HTMLFormElement>(null)
  const { screen, disabled, savingFirst, unavailable } = props
  const run = () => {
    const form = ref.current
    if (!disabled && !unavailable && form && HTMLFormElement.prototype.reportValidity.call(form)) {
      onRun(taskValues(form, screen.fields))
    }
  }
  const submit = screen.submit?.trim() || '실행'
  return <form ref={ref} className="fa-form" autoComplete="off" noValidate={!focused} onSubmit={e => {
    e.preventDefault()
    if (focused) run()
  }}>
    <TaskFields fields={screen.fields} disabled={disabled}/>
    {focused ? <div className="wk-actions">
      <button className="wk-btn primary" disabled={disabled || unavailable} type="submit">
        <AppIcon name="play" size={15}/>{savingFirst && submit === '실행' ? '저장 후 실행' : submit}
      </button>
    </div> : <PreviewRunActions {...props} run={run}/>}
  </form>
}

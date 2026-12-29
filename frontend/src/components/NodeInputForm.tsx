import { useRef, useState, type ReactNode } from 'react'
import type { PendingInputRequest } from '../api/types'
import { isChoice, numberIssue, readChoice } from '../lib/choiceFields'
import { ChoiceField } from './ChoiceField'
import { AppIcon } from './AppIcon'

interface Props {
  input: PendingInputRequest
  disabled?: boolean
  submit?: string
  autoFocus?: boolean
  previewActions?: (confirm: () => void) => ReactNode
  initial?: Record<string, string | string[]>
  onConfirm?: (values: Record<string, unknown>) => void
  onCancel?: () => void
  onEdit?: (key: string) => void
}

// 노드 한 개에 해당하는 폼이다. 각 단계에서만 값을 유지하고, 다른 노드의 같은 키와 합치지 않는다.
export function NodeInputForm({ input, disabled, submit, autoFocus, previewActions, initial, onConfirm, onCancel, onEdit }: Props) {
  const fields = input.fields.length > 0 ? input.fields : [{ key: 'value', label: '값', type: 'string' }]
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map(f => {
      const value = initial?.[f.key]
      return [f.key, typeof value === 'string' ? value : f.type === 'boolean' ? 'false' : '']
    })))
  const form = useRef<HTMLFormElement>(null)
  const [error, setError] = useState<{ key: string; message: string } | null>(null)
  const invalid = (key: string, message: string) => {
    setError({ key, message })
    const row = Array.from(form.current?.querySelectorAll<HTMLElement>('[data-input-key]') ?? []).find(item => item.dataset.inputKey === key)
    const control = row?.querySelector<HTMLElement>('input:not([type=hidden]),select,textarea')
    if (control) control.focus()
    else document.getElementById('fl-input-' + key)?.focus()
  }
  const confirm = () => {
    if (disabled || !onConfirm) return
    const data = form.current && new FormData(form.current)
    const out: Record<string, unknown> = Object.create(null)
    for (const f of fields) {
      const raw = Object.hasOwn(values, f.key) ? values[f.key] : ''
      const t = f.type ?? 'string'
      const name = f.label || f.key
      if (isChoice(t)) {
        const selected = data && readChoice(data, f.key, t, f.options)
        if (!selected) {
          if (f.required === false) continue
          return invalid(f.key, name + ' 항목을 선택하세요.')
        }
        out[f.key] = selected
      } else if (t === 'number') {
        if (raw.trim() === '' && f.required === false) continue
        const n = raw.trim() === '' ? NaN : Number(raw)
        const problem = numberIssue(n, f)
        if (problem) return invalid(f.key, problem)
        out[f.key] = n
      } else if (t === 'boolean') out[f.key] = raw === 'true'
      else if (f.required && !raw.trim()) return invalid(f.key, '값을 입력하세요.')
      else if (t === 'json') {
        try {
          const parsed = raw.trim() === '' ? null : JSON.parse(raw)
          if (f.required && (parsed == null || (typeof parsed === 'string' && !parsed.trim()))) {
            return invalid(f.key, '값이 있는 JSON을 입력하세요.')
          }
          out[f.key] = parsed
        } catch { return invalid(f.key, 'JSON 형식을 확인하세요.') }
      } else out[f.key] = raw
    }
    onConfirm(out)
  }
  return <form className="fa-form fl-node-form" ref={form} aria-label={input.nodeName || '사용자 입력'}
    noValidate onSubmit={e => { e.preventDefault(); if (!previewActions) confirm() }} autoComplete="off"
    onKeyDown={e => {
      if (previewActions || e.defaultPrevented || e.nativeEvent.isComposing || e.keyCode === 229) return
      const tag = (e.target as HTMLElement).tagName
      if (e.key === 'Enter' && (tag === 'INPUT' || (tag === 'TEXTAREA' && (e.ctrlKey || e.metaKey)))) {
        e.preventDefault()
        confirm()
      }
    }}>
    <fieldset className="wk-fields" disabled={disabled && !onEdit}>
      {fields.map((f, i) => {
        const t = f.type ?? 'string'
        const name = f.label || f.key
        const problem = error?.key === f.key && <small id={'fl-error-' + f.key} role="alert" className="fl-step-error">{error.message}</small>
        // 저장/단계 탐색 중에도 선택 컨트롤의 DOM을 유지한다.
        const editable = (control: ReactNode) =>
          <div className={onEdit ? "ip-editable" : undefined} key={f.key + '/' + t} data-input-key={f.key}
            onChange={() => { if (error?.key === f.key) setError(null) }}
            onClick={() => { if (error?.key === f.key && isChoice(t)) setError(null) }}>
            <fieldset className="ip-control" disabled={disabled}>{control}</fieldset>
            {onEdit && <button type="button" className="ip-edit-field" aria-label={name + ' 편집'} title={name + ' 편집'}
              onClick={() => onEdit(f.key)}><AppIcon name="pencil" size={14}/></button>}
          </div>
        if (isChoice(t)) return editable(<div key={f.key}>
          <ChoiceField saved={initial?.[f.key]} kind={t} name={f.key} label={name}
            options={f.options} required={f.required !== false} autoFocus={autoFocus && i === 0}/>
          {problem}
        </div>)
        const props = {
          name: f.key, id: onConfirm ? 'fl-input-' + f.key : undefined, autoFocus: autoFocus && i === 0,
          required: f.required ?? t === 'number', 'aria-label': name,
          'aria-invalid': problem ? true : undefined, 'aria-describedby': problem ? 'fl-error-' + f.key : undefined,
          value: Object.hasOwn(values, f.key) ? values[f.key] : t === 'boolean' ? 'false' : '',
          onChange: (e: {target: {value: string}}) => {
            if (error?.key === f.key) setError(null)
            setValues({ ...values, [f.key]: e.target.value })
          },
        }
        return editable(<label key={f.key + '/' + t}>
          <span>{name}{!props.required && t !== 'boolean' && <small> (선택)</small>}</span>
          {t === 'json' || t === 'textarea' ? <textarea {...props} rows={t === 'json' ? 5 : 3}
            style={t === 'json' ? {fontFamily:'var(--fl-font-mono)'} : undefined}/>: t === 'boolean' ?
            <select {...props}><option value="true">예</option><option value="false">아니요</option></select> :
            <input {...props} type={t === 'date' ? 'date' : 'text'} inputMode={t === 'number' ? f.integer ? 'numeric' : 'decimal' : undefined}/>}
          {problem}
        </label>)
      })}
    </fieldset>
    {onConfirm && (previewActions ? previewActions(confirm) : <div className="wk-actions">
      {onCancel && <button type="button" className="wk-btn" disabled={disabled} onClick={onCancel}>중단</button>}
      <button type="submit" className="wk-btn primary" disabled={disabled}>
        {submit || '다음'}<AppIcon name="arrowRight" size={16}/>
      </button>
    </div>)}
  </form>
}

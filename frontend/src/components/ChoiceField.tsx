import type { ChoiceKind } from '../api/types'
import { choiceList, type Options } from '../lib/choiceFields'
import { SearchMultiSelect, SearchSelect } from './SearchSelect'
import './choice-field.css'

type Props = {
  kind: ChoiceKind
  name?: string
  label: string
  options: Options
  required: boolean
  autoFocus?: boolean
  saved?: unknown
}

// 체크박스의 required는 각 칸마다 적용되므로 그룹에는 첫 칸만 유효성 검사를 건다.
function validateGroup(group: HTMLFieldSetElement | null) {
  const first = group?.querySelector('input')
  if (!first || !group) return
  first.setCustomValidity(group.querySelector(':checked') ? '' : '하나 이상 선택하세요.')
}

export function ChoiceField({ kind, name, label, options, required, autoFocus, saved }: Props) {
  const { choices } = choiceList(kind, options)
  const initial = Array.isArray(saved) ? saved : typeof saved === 'string' ? [saved] :
    choices.filter(o => o.selected).map(o => o.value)
  const caption = <span>{label}{!required && <small> (선택)</small>}</span>
  const key = JSON.stringify([choices.map(o => o.value), initial, required])
  if (kind === 'select' && choices.length >= 10) return <SearchSelect key={key} name={name} label={label}
    choices={choices} required={required} autoFocus={autoFocus} initial={initial[0]}/>
  if (kind === 'multiselect' && choices.length >= 10) return <SearchMultiSelect key={key} name={name} label={label}
    choices={choices} required={required} autoFocus={autoFocus} initial={initial}/>
  if (kind === 'select') return <label className="fl-choice-field">{caption}
    <select key={key} name={name} disabled={!name} aria-label={label} required={required} defaultValue={initial[0] ?? ''} autoFocus={autoFocus}>
      <option value="" disabled={required}>선택하세요</option>
      {choices.map(({ label, value }) => <option key={value} value={value}>{label}</option>)}
    </select>
  </label>
  const multi = kind === 'multiselect'
  return <fieldset key={key} className="fl-choice-group" aria-label={label} disabled={!name}
    ref={multi && required ? validateGroup : undefined}
    onChange={multi && required ? e => validateGroup(e.currentTarget) : undefined}>
    <legend>{caption}{multi && <small>여러 개 선택 가능</small>}</legend>
    <div>
      {choices.map((o, i) => <label key={o.value}>
        <input type={multi ? 'checkbox' : 'radio'} name={name} value={o.value} defaultChecked={initial.includes(o.value)}
          autoFocus={autoFocus && i === 0} required={!multi && required}/>
        <span>{o.label}</span>
      </label>)}
      {!multi && !required && <label><input type="radio" name={name} value="" defaultChecked={!initial.length}/>선택 안 함</label>}
    </div>
  </fieldset>
}

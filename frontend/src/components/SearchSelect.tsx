import { useEffect, useId, useState } from 'react'
import type { FieldOption } from '../api/types'
import { matches } from '../work/model'
import { AppIcon } from './AppIcon'

interface SearchProps {
  name?: string
  label: string
  choices: FieldOption[]
  required: boolean
  autoFocus?: boolean
}

function filterOptions(choices: FieldOption[], query: string | null) {
  return query ? choices.filter(o => matches(o.label, query) || matches(o.value, query)) : choices
}

/** 긴 목록은 이름·초성·코드로 찾는다. 폼에는 선택이 끝난 코드만 넣는다. */
export function SearchSelect({ name, label, choices, required, initial, autoFocus }: SearchProps & { initial?: string }) {
  const id = useId()
  const [value, setValue] = useState(initial ?? '')
  const [query, setQuery] = useState<string | null>(null)
  const [cursor, setCursor] = useState(0)
  const selected = choices.find(item => item.value === value)
  const open = query !== null
  const visible = filterOptions(choices, query)
  const rows = required || query ? visible : [{ label: '선택 안 함', value: '' }, ...visible]
  const active = rows[cursor] && open ? id + '-' + cursor : undefined
  useEffect(() => {
    if (active) document.getElementById(active)?.scrollIntoView({ block: 'nearest' })
  }, [active])
  const show = () => {
    setQuery('')
    setCursor(Math.max(0, rows.findIndex(row => row.value === value)))
  }
  const choose = (next: string) => {
    setValue(next)
    setQuery(null)
  }
  return <div className="fl-choice-field fl-search-select">
    <label htmlFor={id}>{label}{!required && <small> (선택)</small>}</label>
    <div className="fl-select-entry">
      <input type="hidden" name={name} value={selected?.value ?? ''} disabled={!name}/>
      <input id={id} type="text" autoFocus={autoFocus} autoComplete="off" spellCheck={false}
        role="combobox" aria-label={label} aria-autocomplete="list" aria-expanded={open}
        aria-controls={id + '-list'} aria-activedescendant={active} disabled={!name}
        required={required} placeholder="이름 또는 코드 검색" value={query ?? selected?.label ?? ''}
        onClick={() => { if (!open) show() }}
        onFocus={e => e.currentTarget.select()}
        onChange={e => { setQuery(e.target.value); setCursor(0) }}
        onBlur={() => { if (query) setValue(''); setQuery(null) }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (!open) show()
            else if (rows.length) setCursor((cursor + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length)
          } else if (e.key === 'Enter' && open) {
            e.preventDefault()
            if (rows[cursor]) choose(rows[cursor].value)
          } else if (e.key === 'Escape' && open) {
            e.preventDefault()
            setQuery(null)
          }
        }}/>
      <AppIcon name={open ? 'search' : 'chevronDown'} size={16}/>
    </div>
    <ul role="listbox" id={id + '-list'} aria-label={label} hidden={!open}>
      {open && rows.map((item, i) => <li key={item.value} id={id + '-' + i} role="option"
        aria-selected={value === item.value} data-active={cursor === i}
        onMouseDown={e => e.preventDefault()} onClick={() => choose(item.value)}>
        <span>{item.label}</span>
        {item.value && item.value !== item.label && <small>{item.value}</small>}
      </li>)}
      {open && !rows.length && <li role="presentation"><span role="status">일치하는 선택지가 없습니다.</span></li>}
    </ul>
  </div>
}

/** 검색으로 다른 항목이 숨겨져도 선택과 전송 순서를 유지한다. */
export function SearchMultiSelect({ name, label, choices, required, initial, autoFocus }: SearchProps & { initial: string[] }) {
  const [query, setQuery] = useState('')
  const [values, setValues] = useState(() => new Set(initial))
  const visible = filterOptions(choices, query)
  const selected = choices.filter(o => values.has(o.value))
  return <fieldset className="fl-choice-group fl-search-multi" aria-label={label} disabled={!name}>
    <legend>{label}{!required && <small>(선택)</small>}<small aria-live="polite">{selected.length}개 선택</small></legend>
    {selected.map(o => <input type="hidden" key={o.value} name={name} value={o.value}/>)}
    <input type="search" aria-label={label + ' 검색'} placeholder="이름 또는 코드 검색" autoComplete="off"
      autoFocus={autoFocus} value={query} onChange={e => setQuery(e.target.value)}
      ref={input => { input?.setCustomValidity(required && !selected.length ? '하나 이상 선택하세요.' : '') }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        if (e.key === 'Escape' && query) { e.preventDefault(); setQuery('') }
        if (e.key === 'Enter') e.preventDefault()
      }}/>
    <div>
      {visible.map(o => <label key={o.value}>
        <input type="checkbox" checked={values.has(o.value)} onChange={e => {
          const next = new Set(values)
          if (e.target.checked) next.add(o.value)
          else next.delete(o.value)
          setValues(next)
        }}/>
        <span>{o.label}</span>
      </label>)}
      {!visible.length && <small role="status">일치하는 선택지가 없습니다.</small>}
    </div>
  </fieldset>
}

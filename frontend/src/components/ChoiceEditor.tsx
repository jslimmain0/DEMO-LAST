import { useRef, useState, type KeyboardEvent } from 'react'
import type { ChoiceKind, FieldOption } from '../api/types'
import { choiceList, optionRows, pasteChoices, type Options } from '../lib/choiceFields'
import { AppIcon } from './AppIcon'
import './choice-editor.css'

const blank = () => ({ label: '', value: '' })

export function ChoiceEditor({ kind, options, onChange, readOnly }: {
  kind: ChoiceKind
  options: Options
  onChange: (items: FieldOption[]) => void
  readOnly?: boolean
}) {
  const [paste, setPaste] = useState<string>()
  const list = useRef<HTMLDivElement>(null)
  const rows = optionRows(options)
  const { problem } = choiceList(kind, options)
  const multi = kind === 'multiselect'
  const field = (i: number) => list.current?.querySelectorAll<HTMLInputElement>('[data-choice-label]')[i]
  const replace = (next: FieldOption[], focus?: number) => {
    if (readOnly) return
    onChange(next)
    if (focus != null) requestAnimationFrame(() => field(focus)?.focus())
  }
  const update = (index: number, patch: Partial<FieldOption>) =>
    replace(rows.map((row, i) => i === index ? { ...row, ...patch } : row))
  const move = (from: number, to: number) => {
    const next = [...rows]
    next.splice(to, 0, ...next.splice(from, 1))
    replace(next, to)
  }
  const add = (items: FieldOption[]) => {
    const keep = items.some(item => item.label) ? rows.filter(o => o.label.trim() || o.value.trim()) : rows
    replace([...keep, ...items], keep.length)
    setPaste(undefined)
  }
  // 표시 이름만으로도 한 행이 완성된다. 별도 전송 코드가 필요하면 Tab으로 이동한다.
  const nextRow = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (readOnly || e.key !== 'Enter' || e.defaultPrevented || e.nativeEvent.isComposing || e.keyCode === 229 ||
      e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    e.preventDefault()
    if (e.repeat) return
    if (!rows[i].label.trim()) field(i)?.focus()
    else if (i === rows.length - 1) add([blank()])
    else field(i + 1)?.focus()
  }
  const pasted = pasteChoices(paste ?? '')
  return <fieldset className="fl-choice-editor" aria-label="선택지 설정" disabled={readOnly}>
    <div className="ce-top">
      <strong>선택지 <span>{rows.length}</span></strong>
      {!readOnly && <button type="button" aria-expanded={paste !== undefined}
        onClick={() => setPaste(paste === undefined ? '' : undefined)}>{paste === undefined ? '여러 개 붙여넣기' : '취소'}</button>}
    </div>
    {paste !== undefined && <div className="ce-paste">
      <textarea autoFocus rows={3} aria-label="선택지 붙여넣기" placeholder={'신용카드\tCARD\n계좌이체\tBANK'} value={paste} onChange={e => setPaste(e.target.value)}/>
      <div><small>엑셀의 이름과 값 두 열 또는 한 줄에 한 항목</small>
        <button type="button" disabled={!pasted.length} onClick={() => add(pasted)}>{pasted.length}개 추가</button></div>
    </div>}
    <div ref={list} className="ce-list">
      {!!rows.length && <div className="ce-row ce-head" aria-hidden><span>기본</span><span>표시 이름</span><span>전송 값 (선택)</span></div>}
      {rows.map((row, i) => {
        const label = row.label.trim() || `선택지 ${i + 1}`
        return <div className="ce-row" key={i}>
          <button type="button" className="ce-default" aria-label={label + ' 기본값'} title={row.selected ? '기본값 해제' : '기본값 지정'}
            aria-pressed={!!row.selected} onClick={() => replace(rows.map((v, j) =>
              j === i ? { ...v, selected: !row.selected } : multi ? v : { ...v, selected: false }))}>
            <span className={multi ? 'ce-box' : 'ce-dot'}>{row.selected && <AppIcon name="check" size={12}/>}</span>
          </button>
          <input data-choice-label aria-label={`선택지 ${i + 1} 표시 이름`} placeholder="신용카드" value={row.label}
            onKeyDown={e => nextRow(i, e)}
            onPaste={e => {
              const batch = pasteChoices(e.clipboardData.getData('text'))
              if (batch.length < 2 && !batch[0]?.value) return
              e.preventDefault()
              const next = [...rows]
              next.splice(i, row.label || row.value ? 0 : 1, ...batch)
              replace(next, i + batch.length - 1)
            }} onChange={e => update(i, { label: e.target.value })}/>
          <input aria-label={`선택지 ${i + 1} 전송 값`} placeholder={row.label.trim() || '표시 이름 사용'} value={row.value} spellCheck={false}
            onKeyDown={e => nextRow(i, e)} onChange={e => update(i, { value: e.target.value })}/>
          <div className="ce-buttons">
            <button type="button" aria-label={label + ' 위로'} disabled={!i} onClick={() => move(i, i - 1)}><AppIcon name="chevronDown" size={14}/></button>
            <button type="button" aria-label={label + ' 아래로'} disabled={i === rows.length - 1} onClick={() => move(i, i + 1)}><AppIcon name="chevronDown" size={14}/></button>
            <button type="button" aria-label={label + ' 삭제'} onClick={() => replace(rows.filter((_, j) => j !== i), Math.min(i, rows.length - 2))}><AppIcon name="close" size={14}/></button>
          </div>
        </div>
      })}
    </div>
    {problem && rows.some(o => o.label || o.value) && <small role="alert">{problem}</small>}
    {!readOnly && <button type="button" className="ce-add" onClick={() => add([blank()])}><AppIcon name="plus" size={14}/>선택지 추가</button>}
  </fieldset>
}

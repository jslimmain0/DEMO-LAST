import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import type { NodeOutput, ResponseHints } from '../api/types'
import { AppIcon } from '../components/AppIcon'
import { responseFields, unmappedFields } from '../lib/responseMapping'
import type { ResponseField } from '../lib/responseMapping'

type Props = {
  kind: 'http' | 'wait'
  result: { output?: unknown; responseHints?: ResponseHints }
  outputs: NodeOutput[]
  readOnly: boolean
  justTested: boolean
  onChange: (outputs: NodeOutput[]) => void
}

/** 수신한 이름과 타입만 비교한다. 추가는 한 번의 편집이며 재호출하지 않는다. */
export function ResponseMapping({ kind, result, outputs, readOnly, justTested, onChange }: Props) {
  const [search, setSearch] = useState('')
  const header = useRef<HTMLSpanElement>(null)
  const received = useMemo(() => responseFields(result, kind), [result, kind])
  const missing = useMemo(() => received && unmappedFields(received, outputs), [received, outputs])
  // 패널 밖 캔버스와 포커스는 유지한다. 키를 추가할 때마다 다시 이동하지 않는다.
  useLayoutEffect(() => {
    if (!justTested || !received) return
    const card = header.current?.closest('.fl-mapping')
    const panel = card?.closest('.fl-node-settings-content')
    if (!panel || !card) return
    const bounds = panel.getBoundingClientRect()
    const box = card.getBoundingClientRect()
    const offset = Math.min(box.top - bounds.top - 72, box.bottom + 112 - bounds.bottom)
    if (offset > 0) panel.scrollTop += offset
  }, [justTested, received])
  if (!received || !missing) return null
  const { leaves, groups } = missing
  const term = search.trim().toLowerCase()
  const matches = (field: ResponseField) => field.key.toLowerCase().includes(term)
  const visible = term ? leaves.filter(matches) : leaves
  const other = term ? groups.filter(matches) : groups
  const batch = visible.slice(0, 40)
  const add = (event: MouseEvent<HTMLButtonElement>, items: ResponseField[]) => {
    if (readOnly || !items.length) return
    const keyboard = event.detail === 0
    const list = event.currentTarget.closest('.fl-map-list')
    const index = list ? Array.from(list.querySelectorAll('button')).indexOf(event.currentTarget) : -1
    if (term && items.length === visible.length && items.every(item => visible.includes(item))) setSearch('')
    onChange([...outputs, ...items])
    if (keyboard) requestAnimationFrame(() => {
      const buttons = list?.querySelectorAll('button')
      const next = buttons?.[Math.min(index, buttons.length - 1)]
      const focus = next?.isConnected ? next : header.current
      focus?.focus({ preventScroll: true })
    })
  }
  const row = (field: ResponseField) => {
    const content = <><code>{field.key}</code><span>{field.type}</span></>
    return readOnly
      ? <div key={field.key} className="fl-map-row">{content}</div>
      : <button type="button" className="fl-map-row" key={field.key} aria-label={field.key + ' 출력에 추가'} onClick={e => add(e, [field])}>
          {content}<b><AppIcon name="plus" size={14} />추가</b>
        </button>
  }
  return (
    <section className="fl-mapping" aria-label="응답 매핑" data-empty={leaves.length === 0}>
      <div className="fl-map-head">
        <span ref={header} role="status" tabIndex={-1}>
          {leaves.length ? <>미매핑 <b>{leaves.length}</b></>
            : !received.fields.length ? '추가할 필드 없음'
            : <><AppIcon name="check" size={15} />미매핑 0</>}
        </span>
        {!readOnly && batch.length > 1 && <button type="button" onClick={e => add(e, batch)}>
          {visible.length > 40 ? '앞 40개 추가' : term ? '검색 결과 ' + batch.length + '개 추가' : '모두 추가'}
        </button>}
      </div>
      {(leaves.length + groups.length > 6 || search) && <input type="search" value={search}
        placeholder="필드 검색" aria-label="미매핑 필드 검색" onChange={e => setSearch(e.target.value)} />}
      {visible.length > 0 && <div className="fl-map-list">{visible.map(row)}</div>}
      {term && !visible.length && !other.length && <div className="fl-map-note">일치하는 필드가 없습니다.</div>}
      {other.length > 0 && <details className="fl-map-other" open={!!term || undefined}>
        <summary>다른 경로 {other.length}</summary>
        <div className="fl-map-list">{other.map(row)}</div>
      </details>}
      {received.limited && <div className="fl-map-note">일부 경로만 표시됩니다. 필요한 키는 직접 추가할 수 있습니다.</div>}
      {result.responseHints && leaves.length > 0 && !readOnly && <div className="fl-map-note">추가한 값은 다음 실행부터 표시됩니다.</div>}
    </section>
  )
}

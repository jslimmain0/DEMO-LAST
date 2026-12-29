import { useMemo, useState } from 'react'
import type { NodeField } from '../api/types'
import { availableLinks, connectField, type FieldLink } from '../binding/requestFields'
import type { BindableSource } from '../binding/upstream'
import { AppIcon } from '../components/AppIcon'
import { matches } from '../work/model'
import './field-links.css'

type Props = {
  destination: '쿼리' | '본문'
  sources: BindableSource[]
  rows: NodeField[]
  json: boolean
  onConnect: (next: NodeField[], id: string) => void
}

const limit = 2

export function FieldLinks({ destination, sources, rows, json, onConnect }: Props) {
  const [expanded, setExpanded] = useState(false)
  const [query, setQuery] = useState('')
  const links = useMemo(() => availableLinks(sources, rows, json), [sources, rows, json])
  if (!links.length) return null
  const open = expanded && links.length > limit
  const common = !open && links.every(link => link.source === links[0].source) ? links[0].source : ''
  const visible = open ? links.filter(link => matches([link.source, link.label, link.key].join(' '), query)) : links.slice(0, limit)
  const connect = (link: FieldLink) => {
    const next = connectField(rows, link, json)
    setExpanded(false)
    setQuery('')
    onConnect(next.rows, next.id)
  }

  return (
    <div role="group" aria-label={`앞 단계 값 연결 · ${destination}`} className="fl-field-links">
      <div className="fl-field-links-head">
        <span>앞 단계 값 연결 <b>→ {destination}</b></span>
        {common && <small title={common}>{common}</small>}
        {links.length > limit && (
          <button type="button" aria-expanded={open} onClick={() => { setExpanded(!open); setQuery('') }}>
            {open ? '접기' : `전체 ${links.length}개`}<AppIcon name="chevronDown" size={14} />
          </button>
        )}
      </div>
      {open && <input autoFocus type="search" aria-label="앞 단계 값 검색" placeholder="단계 이름 또는 항목 검색" value={query} onChange={e => setQuery(e.target.value)} />}
      <div className="fl-field-links-list" data-open={open}>
        {visible.map(link => {
          const { label, key, source, token } = link
          const title = label === key ? key : `${label} · ${key}`
          return (
            <button key={token} type="button" title={`${source} · ${title} 연결`} aria-label={`${title} 연결 (${source})`}
              onClick={() => connect(link)}>
              <AppIcon name="plus" size={14} />
              <span>{label}{key !== label && <code> · {key}</code>}</span>
              {!common && <small>{source}</small>}
            </button>
          )
        })}
        {!visible.length && <span role="status">일치하는 항목이 없습니다.</span>}
      </div>
    </div>
  )
}

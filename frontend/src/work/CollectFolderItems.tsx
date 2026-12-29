import { useState } from 'react'
import { Modal } from '../components/Modal'
import { AppIcon } from '../components/AppIcon'
import { byName, matchesCatalog } from '../lib/catalog'
import './mock-folders.css'

interface Candidate {
  id: string
  name: string
  detail: string
  kind?: string
}

/** 같은 공간의 기존 항목만 이동한다. 검색이 바뀌더라도 선택 개수와 현재 위치는 숨기지 않는다. */
export function CollectFolderItems({ type, destination, items, busy, error, onMove, onClose }: {
  type: '워크플로' | 'Mock'
  destination: string
  items: Candidate[]
  busy: boolean
  error?: string
  onMove: (ids: string[]) => void
  onClose: () => void
}) {
  const title = type + ' 옮겨오기'
  const [picked, setPicked] = useState(new Set<string>())
  const [search, setSearch] = useState('')
  const list = items.filter(m => matchesCatalog(search, [m.name, m.detail, m.kind])).sort(byName)
  const selected = items.filter(m => picked.has(m.id)).map(m => m.id)
  const hidden = selected.length - list.filter(item => picked.has(item.id)).length
  const all = !!list.length && list.every(m => picked.has(m.id))
  const toggle = (rows: Candidate[], checked: boolean) => {
    const next = new Set(picked)
    rows.forEach(m => { if (checked) next.add(m.id); else next.delete(m.id) })
    setPicked(next)
  }

  return <Modal ariaLabel={title} onClose={() => { if (!busy) onClose() }} width={510} card={{ padding: 24 }}>
    <div className="mf-dialog mf-collect">
      <h2>{title}</h2>
      <div className="mf-destination"><AppIcon name="folder" size={16}/><span>이동할 곳 · {destination}</span></div>
      <input type="search" autoFocus aria-label={'이동할 ' + type + ' 검색'}
        placeholder={type === 'Mock' ? '이름, 주소, 현재 폴더 검색' : '워크플로 이름, 현재 폴더 검색'}
        disabled={busy} value={search} onChange={e => setSearch(e.target.value)}/>
      <label className="mf-check"><input type="checkbox" disabled={busy || !list.length} checked={all}
        onChange={e => toggle(list, e.target.checked)}/>{search.trim() ? '검색 결과 전체 선택' : '전체 선택'} ({list.length})</label>
      <div className="mf-candidates">
        {list.map(m => <label className="mf-check" key={m.id}>
          <input type="checkbox" disabled={busy} checked={picked.has(m.id)} onChange={e => toggle([m], e.target.checked)}/>
          <span><strong>{m.name}</strong><small>{m.detail}</small></span>
          {m.kind && <small>{m.kind}</small>}
        </label>)}
        {!list.length && <p role="status">{items.length ? '검색 결과가 없습니다.' : '이동할 수 있는 항목이 없습니다.'}</p>}
      </div>
      {error && <div role="alert">{error}</div>}
      <div className="wk-actions">
        {hidden > 0 && <small role="status">검색 결과 밖 {hidden}개 포함</small>}
        <button type="button" className="wk-btn" disabled={busy} onClick={onClose}>취소</button>
        <button type="button" className="wk-btn primary" disabled={busy || !selected.length} onClick={() => onMove(selected)}>
          {busy ? '이동 중…' : selected.length ? selected.length + '개 이동' : '여기로 이동'}
        </button>
      </div>
    </div>
  </Modal>
}

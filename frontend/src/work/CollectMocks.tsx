import { useState } from 'react'
import { Modal } from '../components/Modal'
import { AppIcon } from '../components/AppIcon'
import type { MockFleetServer } from '../api/types'
import { byName } from '../lib/catalog'
import { matches } from './model'
import type { MockFolderPickerState } from './useMockFolders'

export function CollectMocks({ group, target, items, busy, onMove, onClose }: {
  group: MockFolderPickerState['groups'][number]
  target: string
  items: MockFleetServer[]
  busy: boolean
  onMove: (ids: string[]) => void
  onClose: () => void
}) {
  const [picked, setPicked] = useState(new Set<string>())
  const [search, setSearch] = useState('')
  const location = (m: MockFleetServer) => m.folderId ? group.paths.get(m.folderId)?.label ?? '폴더 확인 필요' : '미분류'
  const list = items.filter(m => matches([m.name, m.slug, location(m)].join(' '), search.trim())).sort(byName)
  const selected = items.filter(m => picked.has(m.id)).map(m => m.id)
  const all = !!list.length && list.every(m => picked.has(m.id))
  const toggle = (items: MockFleetServer[], checked: boolean) => {
    const next = new Set(picked)
    items.forEach(m => { if (checked) next.add(m.id); else next.delete(m.id) })
    setPicked(next)
  }

  return <Modal ariaLabel="기존 Mock 가져오기" onClose={()=>{ if (!busy) onClose() }} width={510} card={{padding:24}}>
    <div className="mf-dialog mf-collect">
      <h2>기존 Mock 가져오기</h2>
      <div className="mf-destination"><AppIcon name="folder" size={16}/><span>{group.ws.name} · {group.paths.get(target)?.label}</span></div>
      <input type="search" autoFocus aria-label="이동할 Mock 검색" placeholder="이름, 주소, 현재 폴더 검색" disabled={busy} value={search} onChange={e=>setSearch(e.target.value)}/>
      <label className="mf-check"><input type="checkbox" disabled={busy || !list.length} checked={all}
        onChange={e=>toggle(list,e.target.checked)}/>{search.trim()?'검색 결과 전체 선택':'전체 선택'} ({list.length})</label>
      <div className="mf-candidates">
        {list.map(m=><label className="mf-check" key={m.id}>
          <input type="checkbox" disabled={busy} checked={picked.has(m.id)} onChange={e=>toggle([m],e.target.checked)}/>
          <span><strong>{m.name}</strong><small>{location(m)} · {m.slug}</small></span>
          <small>{m.kind}</small>
        </label>)}
        {!list.length && <p role="status">{items.length?'일치하는 Mock이 없습니다.':'이동할 수 있는 Mock이 없습니다.'}</p>}
      </div>
      <div className="wk-actions">
        <button type="button" className="wk-btn" disabled={busy} onClick={onClose}>취소</button>
        <button type="button" className="wk-btn primary" disabled={busy || !selected.length} onClick={()=>onMove(selected)}>
          {busy?'이동 중…':selected.length ? selected.length+'개 이동' : '여기로 이동'}
        </button>
      </div>
    </div>
  </Modal>
}

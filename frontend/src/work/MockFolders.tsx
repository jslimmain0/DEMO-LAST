import { createPortal } from 'react-dom'
import { toast } from '../components/toast'
import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { FolderSummary, MockFleetServer, MockFleetWorkspace } from '../api/types'
import { useWorkspace } from '../app/WorkspaceContext'
import { AppIcon } from '../components/AppIcon'
import { AskDialog, type AskSpec } from '../components/AskDialog'
import { Modal } from '../components/Modal'
import { apiErrorMessage } from '../lib/apiError'
import { mockLocation } from '../lib/mockCatalog'
import { DeliveryButton } from './Delivery'
import { useTargetFolders } from './targetFolders'
import { at, folderFlowCounts } from './model'
import { FolderViews } from './FolderViews'
import type { MockFolderPickerState } from './useMockFolders'
import './mock-folders.css'

type Target = { workspace: string; folder: FolderSummary }

export function MockFolders({ picker, servers, canEdit, select, onCollect }: {
  picker: MockFolderPickerState; servers: MockFleetServer[]; canEdit: boolean; select: (value: string) => void; onCollect?: () => void
}) {
  const { workspaces, current: active, agentApi } = useWorkspace()
  const qc = useQueryClient()
  const [ask, setAsk] = useState<AskSpec>()
  const [more, setMore] = useState(false)
  const [creating, setCreating] = useState(false)
  const { groups, group, current, value } = picker
  const source = workspaces.find(w => w.origin + ':' + w.id === group?.ws.id)
  const writable = groups.map(g => g.ws).filter(w => canEdit && (w.myRole === 'OWNER' || w.myRole === 'EDITOR'))
  const chosen = value && value !== 'none' ? current && writable.find(w => w.id === group?.ws.id) : writable.find(w => w.id === active.origin + ':' + active.id) ?? writable[0]
  const errors = groups.filter(g => g.query.isError)
  const canManage = !!(current && source && chosen?.id === group?.ws.id)
  const modify = async (name?: string) => {
    if (!canManage || !current || !source || !group) return
    const api = agentApi(source.origin, source.id).foldersApi
    setMore(false)
    try {
      if (name) await api.rename(current.id, name)
      else await api.remove(current.id)
      if (!name) select(current.parentId ? group.ws.id + ':' + current.parentId : '')
      for (const key of ['folders', 'mock-fleet', 'delivery', 'flows']) void qc.invalidateQueries({ queryKey: [key] })
      toast(name ? '폴더 이름을 바꿨습니다.' : '폴더를 삭제했습니다. 안의 항목은 유지됩니다.', 'ok')
    } catch (e) { toast(apiErrorMessage(e), 'error') }
  }
  const counts = new Map<string, number>()
  for (const server of servers) {
    if (!server.readable) continue
    if (!server.folderId) { counts.set('none', (counts.get('none') ?? 0) + 1); continue }
    const ws = groups.find(g => g.ws.id === server.workspaceId)
    for (const id of ws?.paths.get(server.folderId)?.ids ?? []) {
      const key = server.workspaceId + ':' + id
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  const children = groups.flatMap(g => g.folders.flatMap(item => {
    if (value ? !current || group !== g || item.parentId !== current.id : !!item.parentId) return []
    const key = g.ws.id + ':' + item.id
    const count = counts.get(key) ?? 0
    if (!value && !count) return []
    return [{ key, name: item.name, path: g.paths.get(item.id)?.label, count, ws:g.ws.name }]
  }))
  return <div className="mf-bar" role="group" aria-label="Mock 폴더">
    <label className="mf-path"><AppIcon name="folder" size={17}/>
      <select aria-label="Mock 폴더 보기" value={value} onChange={e => select(e.target.value)}>
        <option value="">전체 폴더</option>
        <option value="none">미분류 ({counts.get('none') ?? 0})</option>
        {!!value && value !== 'none' && !current && <option value={value}>{group?.query.isPending ? '폴더 불러오는 중…' : '폴더를 찾을 수 없습니다'}</option>}
        {groups.map(({ws, paths}) => <optgroup key={ws.id} label={ws.name}>
          {[...paths].map(([id, path]) => {
            const key = ws.id + ':' + id
            return <option value={key} key={id}>{groups.length > 1 ? ws.name + ' · ' : ''}{path.label} ({counts.get(key) ?? 0})</option>
          })}
        </optgroup>)}
      </select>
    </label>
    {current?.parentId && group
      ? <button type="button" className="mf-action" onClick={() => select(group.ws.id + ':' + current.parentId)}><AppIcon name="arrowLeft" size={14}/>상위 폴더</button>
      : value && <button type="button" className="mf-action" onClick={() => select('')}><AppIcon name="close" size={14}/>전체 보기</button>}
    {current && source && group && <FolderViews active="mocks" flowCount={folderFlowCounts(group.folders, group.paths).get(current.id) ?? 0} mockCount={counts.get(value) ?? 0}
      otherHref={at('/flows?folder='+encodeURIComponent(current.id), source)}/>}
    {chosen && <button className="mf-action" type="button" onClick={() => setCreating(true)}><AppIcon name="plus" size={15}/>새 폴더</button>}
    {current && source && canManage && <>
      {onCollect && <button type="button" className="mf-action" onClick={()=>{setMore(false);onCollect()}}><AppIcon name="folder" size={14}/>기존 Mock 가져오기</button>}
      <DeliveryButton showExport folder={current} source={source} onRemoved={()=>select(current.parentId && group ? group.ws.id + ':' + current.parentId : '')}/>
      <button type="button" className="mf-action" aria-label="폴더 관리" title="폴더 관리" aria-expanded={more} onClick={() => setMore(!more)}><AppIcon name="more" size={16}/></button>
      {more && <>
        <button type="button" className="mf-action" onClick={() => setAsk({title:'폴더 이름 변경', input: {initial:current.name}, confirmLabel:'변경', onConfirm:name => void modify(name)})}>이름 변경</button>
        <button type="button" className="mf-action" onClick={() => setAsk({title:current.name+' 폴더 삭제', message:'워크플로와 Mock이 공유하는 폴더입니다. 안의 항목과 하위 폴더는 한 단계 위로 이동합니다.', danger:true, confirmLabel:'폴더만 삭제', onConfirm:() => void modify()})}>폴더 삭제</button>
      </>}
    </>}
    {ask && <AskDialog spec={ask} onClose={() => setAsk(undefined)}/>}
    {children.length > 0 && <div className="mf-children" role="group" aria-label={current ? '하위 폴더' : 'Mock이 있는 폴더'}>
      {children.map(child => <button type="button" key={child.key} title={child.ws+' · '+child.path} onClick={() => select(child.key)}>
        <AppIcon name="folder" size={15}/><span>{groups.length > 1 && !current ? child.ws+' · ' : ''}{child.name}</span><small>{child.count}</small>
      </button>)}
    </div>}
    {!!errors.length && <button type="button" className="mf-action" onClick={() => errors.forEach(e => void e.query.refetch())}>폴더 다시 불러오기</button>}
    {chosen && creating && <NewMockFolder spaces={writable} workspace={chosen.id} parent={chosen.id === group?.ws.id ? current?.id : undefined}
      close={() => setCreating(false)} created={target => select(target.workspace + ':' + target.folder.id)}/>}
  </div>
}

export function NewMockFolder({ spaces, workspace, parent, close, created, moving }: {
  spaces?: MockFleetWorkspace[]; workspace: string; parent?: string; close: () => void; created: (target: Target) => void; moving?: boolean
}) {
  const { agentApi } = useWorkspace()
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [dest, setDest] = useState(workspace)
  const [parentId, setParent] = useState(parent ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  const location = mockLocation(dest)
  const folders = useTargetFolders(location.origin, location.id)
  const allowed = !spaces || spaces.some(w => w.id === dest)
  const ready = !!name.trim() && allowed && !!folders.data && (!parentId || folders.data.has(parentId))
  const submit = async () => {
    if (!ready || locked.current) return
    locked.current = true
    setBusy(true)
    try {
      const folder = await agentApi(location.origin, location.id).foldersApi.create(name.trim(), parentId || null, location.id)
      await qc.invalidateQueries({ queryKey: ['folders'] })
      created({ workspace: dest, folder })
      close()
    } catch (e) { setError(apiErrorMessage(e)); setBusy(false); locked.current = false }
  }
  return <Modal ariaLabel="새 Mock 폴더" width={422} maxWidth="100%" card={{padding: 24}} onClose={() => { if (!locked.current) close() }}>
    <form className="mf-dialog" onSubmit={e => { e.preventDefault(); void submit() }}>
      <h2>새 폴더</h2>
      <label>폴더 이름<input autoFocus required maxLength={255} placeholder="예시 · 결제 승인" value={name} disabled={busy} onChange={e => setName(e.target.value)}/></label>
      {spaces && spaces.length > 1 && <label>워크스페이스<select value={dest} disabled={busy} onChange={e => { setDest(e.target.value); setParent('') }}>
        {spaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>}
      <label>상위 폴더<select value={parentId} disabled={busy || !folders.data} onChange={e => setParent(e.target.value)}>
        <option value="">최상위</option>
        {Array.from(folders.data ?? [], ([id, p]) => <option key={id} value={id}>{p.label}</option>)}
      </select></label>
      {(error || folders.isError || !allowed) && <span role="alert">{error || (!allowed ? '워크스페이스를 다시 선택하세요.' : '상위 폴더를 불러오지 못했습니다.')}</span>}
      <div className="wk-actions"><button className="wk-btn" type="button" disabled={busy} onClick={close}>취소</button>
        <button className="wk-btn primary" disabled={busy || !ready} type="submit">{busy ? '만드는 중…' : moving ? '만들고 이동' : '만들기'}</button></div>
    </form>
  </Modal>
}

export function MockFolderSelect({ workspace, value, onChange, disabled, label, rootLabel = '미분류' }: {
  workspace: string; value: string; onChange: (v: string) => void; disabled?: boolean; label: string; rootLabel?: string
}) {
  const { origin, id } = mockLocation(workspace)
  const folders = useTargetFolders(origin, id)
  return <select className="mf-select" aria-label={label} value={value} disabled={!folders.data || disabled} onChange={e => onChange(e.target.value)}>
    {value === 'pick' && <option disabled value="pick">폴더 선택</option>}
    <option value="">{folders.isError ? '폴더 조회 실패' : rootLabel}</option>
    {Array.from(folders.data ?? [], ([id, p]) => <option key={id} value={id}>{p.label}</option>)}
  </select>
}

export function BulkMockFolder({ workspace, count, disabled, apply }: {
  workspace: string; count: number; disabled: boolean; apply: (folderId: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [folder, setFolder] = useState<string>()
  return <>
    <button type="button" className="mf-action" disabled={disabled} onClick={() => setOpen(true)}><AppIcon name="folder" size={15}/>폴더로 이동</button>
    {open && !creating && <Modal ariaLabel="Mock 폴더로 이동" onClose={() => setOpen(false)} width={405} card={{padding:24}}>
      <div className="mf-dialog">
        <h2>Mock {count}개 이동</h2>
        <label>대상 폴더<MockFolderSelect label="대상 폴더" workspace={workspace} value={folder ?? 'pick'} onChange={setFolder}/></label>
        <button className="mf-action" onClick={() => setCreating(true)}><AppIcon name="plus" size={14}/>새 폴더</button>
        <div className="wk-actions"><button className="wk-btn" onClick={() => setOpen(false)}>취소</button>
          <button className="wk-btn primary" disabled={disabled || folder == null} onClick={() => { if (folder != null) apply(folder); setOpen(false) }}>이동</button></div>
      </div>
    </Modal>}
    {creating && <NewMockFolder workspace={workspace} moving close={() => setCreating(false)}
      created={target => { apply(target.folder.id); setOpen(false) }}/>}
  </>
}

export function MockFolderPicker({server}:{server:MockFleetServer}) {
  const {agentApi}=useWorkspace()
  const qc=useQueryClient()
  const location=mockLocation(server.workspaceId)
  const folders=useTargetFolders(location.origin,location.id)
  const [busy,setBusy]=useState(false)
  const [creating,setCreating]=useState(false)
  const [error,setError]=useState('')
  const save=async (folderId:string)=>{
    setBusy(true)
    setError('')
    try {
      await agentApi(location.origin,location.id).foldersApi.assignMock(mockLocation(server.id).id,folderId || null)
      await qc.invalidateQueries({queryKey:['mock-fleet']})
      void qc.invalidateQueries({queryKey:['delivery']})
      void qc.invalidateQueries({queryKey:['folders'], refetchType:'none'})
      toast(folderId ? '폴더로 옮겼습니다.' : '미분류로 옮겼습니다.', 'ok')
    } catch(e) {setError(apiErrorMessage(e))}
    finally {setBusy(false)}
  }
  return <span className="wk-mock-folder" onClick={e=>e.stopPropagation()}>
    <AppIcon name="folder" size={13}/>
    <select title={folders.data?.get(server.folderId ?? '')?.label ?? '폴더로 이동'} aria-label={server.name+' 폴더'} disabled={busy||!folders.data}
      value={server.folderId||''} onChange={e=>e.target.value==='new' ? setCreating(true) : void save(e.target.value)}>
      <option value="">{folders.isError?'폴더 조회 실패':'미분류'}</option>
      {Array.from(folders.data??[],([id,f])=><option key={id} value={id}>{f.label}</option>)}
      <option value="new">＋ 새 폴더에 넣기</option>
    </select>
    {creating && createPortal(<NewMockFolder moving workspace={server.workspaceId} close={()=>setCreating(false)}
      created={target=>void save(target.folder.id)}/>,document.body)}
    {!!error && <span role="alert">{error}</span>}
  </span>
}

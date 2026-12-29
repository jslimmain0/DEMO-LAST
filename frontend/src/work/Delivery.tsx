import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { FolderSummary } from '../api/types'
import { useWorkspace, type WorkspaceRef } from '../app/WorkspaceContext'
import { Modal } from '../components/Modal'
import { SettingsDialog } from '../components/SettingsDialog'
import { AppIcon } from '../components/AppIcon'
import { apiErrorMessage } from '../lib/apiError'
import { at, spaceName } from './model'
import { downloadFolder } from './folderFile'
import { useTargetFolders } from './targetFolders'

const keyOf = (w: WorkspaceRef) => w.origin + ':' + w.id
type DeliveryProps = {folder:FolderSummary; source?:WorkspaceRef; onRemoved?:()=>void}

export function DeliveryButton({folder,source,onRemoved,showExport}:DeliveryProps & {showExport?:boolean}) {
  const {current:activeSpace,remoteKey}=useWorkspace()
  const current=source ?? activeSpace
  const [open,setOpen]=useState<'transfer'|'export'|null>(null)
  const label=current.origin==='local'?'서버로 보내기':'복사·이동'
  return <>
    <button type="button" className="wk-deliver" aria-label={folder.name+' '+label} onClick={()=>setOpen('transfer')}>
      <AppIcon name={current.origin==='local'?'upload':'folder'} size={14}/>{label}
    </button>
    {showExport && <button type="button" className="wk-deliver" aria-label={folder.name+' 폴더 내보내기'} title="워크플로와 Mock을 한 파일로 저장" onClick={()=>setOpen('export')}>
      <AppIcon name="download" size={14}/>내보내기
    </button>}
    {open && createPortal(<Delivery exporting={open==='export'} key={remoteKey+keyOf(current)+folder.id} folder={folder} source={source} onRemoved={onRemoved} onClose={()=>setOpen(null)}/>,document.body)}
  </>
}

function Delivery({folder,onClose,source,onRemoved,exporting}:DeliveryProps & {onClose:()=>void;exporting:boolean}) {
  const {current:activeSpace,workspaces,remoteLoading,agentApi,connected,remoteKey}=useWorkspace()
  const current=source ?? activeSpace
  const api=agentApi(current.origin,current.id)
  const folderUrl=(id:string,dest:WorkspaceRef)=>at(source ? '/mocks?mockFolder='+encodeURIComponent(keyOf(dest)+':'+id) : '/flows?folder='+id,dest)
  const qc=useQueryClient()
  const options=workspaces.filter(w=>w.myRole!=='VIEWER' && (current.origin==='server'||w.origin==='server'))
  const [key,setKey]=useState('')
  const target=key?options.find(w=>keyOf(w)===key):options.find(w=>keyOf(w)!==keyOf(current))??options[0]
  const same=!!target && keyOf(current)===keyOf(target)
  const [parent,setParent]=useState('')
  const [move,setMove]=useState(false)
  const [approved,setApproved]=useState(false)
  const [settings,setSettings]=useState(false)
  const [busy,setBusy]=useState('')
  const [error,setError]=useState('')
  const [result,setResult]=useState<{to:string;destination:string;message:string;notes:string[];removed?:boolean}>()
  const locked=useRef(false)
  const active=useRef(true)
  useEffect(()=>{active.current=true;return ()=>{active.current=false}},[])
  const pack=useQuery({queryKey:['delivery',keyOf(current),folder.id,remoteKey],queryFn:()=>api.workspacesApi.pack(folder.id),
    staleTime:Infinity, gcTime:0, retry:false, enabled:!result && !busy && !error})
  const data=pack.data?.data
  const folders=useTargetFolders(target?.origin??'server',exporting ? undefined : target?.id)
  const selectedSameParent=same && move && (folder.parentId||'')===parent
  const finish=()=> {
    if (result || error) {
      // 닫는 중인 전송 창이 이미 이동한 원본 폴더를 다시 요청하지 않게 한다.
      void qc.invalidateQueries({queryKey:['delivery'],refetchType:'none'})
      for(const k of ['folders','flows','mock-fleet']) void qc.invalidateQueries({queryKey:[k]})
    }
    onClose()
  }
  const dismiss=()=>{
    if (locked.current) return
    if (result?.removed) onRemoved?.()
    finish()
  }
  const transfer=async()=>{
    if (locked.current || !target || !pack.data || !data || (move && !same && !approved)) return
    locked.current=true
    setError('')
    let cleaning=false
    try {
      const dest=agentApi(target.origin,target.id)
      const destination = spaceName(target) + ' / ' + (folders.data?.get(parent)?.label ?? '최상위')
      if (same && move) {
        setBusy('이동 중…')
        await dest.foldersApi.move(folder.id,parent||null)
        setResult({destination,to:folderUrl(folder.id,target),message:'폴더를 이동했습니다.',notes:[]})
        return
      }
      setBusy('복사 중…')
      const receipt=await dest.workspacesApi.receive(data,parent||null)
      setBusy('저장 확인 중…')
      const check=(await dest.workspacesApi.pack(receipt.id)).data
      if (['folders','flows','mocks'].some(k=>{
        const kind=k as 'folders'|'flows'|'mocks'
        return data[kind].length!==receipt[kind] || check[kind].length!==receipt[kind]
      })) throw new Error('저장된 항목 수가 다릅니다.')
      const notes=receipt.warnings.slice()
      let message='복사를 완료했습니다.'
      let removed=false
      if (move && active.current && !notes.length) {
        setBusy('원본 정리 중…')
        cleaning=true
        try {
          const removal=await api.workspacesApi.finish(folder.id,pack.data.revision)
          if(!removal.removed) throw new Error('원본 정리를 확인하지 못했습니다.')
          removed=true
          message='이동을 완료했습니다.'
        } catch(e) {
          notes.push(apiErrorMessage(e), '원본 폴더의 상태를 확인하세요.')
        }
      } else if (move) notes.unshift('연결 확인이 필요해 원본을 유지했습니다.')
      setResult({destination,to:folderUrl(receipt.id,target),message,notes,removed})
    } catch(e) {
      setError(apiErrorMessage(e)+' '+(cleaning || same && move?'원본과 대상을 확인하세요.':'원본을 유지했습니다. 다시 보내기 전에 대상 폴더를 확인하세요.'))
    } finally {setBusy('');locked.current=false}
  }
  if(exporting) return <Modal ariaLabel="폴더 내보내기" onClose={finish} card={{padding:24,overflowY:'auto'}}>
    <div className="wk-delivery">
      <h2 className="wk-sub">{folder.name} 내보내기</h2>
      {pack.isPending && <p role="status">폴더를 확인하는 중…</p>}
      {pack.error && <div role="alert">{apiErrorMessage(pack.error)}</div>}
      {data && <>
        <p>{spaceName(current)} · 폴더 {data.folders.length}개 · 워크플로 {data.flows.length}개 · Mock {data.mocks.length}개</p>
        <div>직접 입력한 값은 파일에 포함됩니다. 환경 변수와 시크릿 저장소는 제외됩니다.</div>
      </>}
      <div className="wk-actions">
        <button type="button" className="wk-btn" onClick={finish}>취소</button>
        {pack.error ? <button type="button" className="wk-btn" onClick={()=>void pack.refetch()}>다시 시도</button> :
          <button type="button" className="wk-btn primary" disabled={!data} onClick={()=>{if(data){downloadFolder(data);finish()}}}>JSON 저장</button>}
      </div>
    </div>
  </Modal>
  if(settings) return <SettingsDialog initialTab="connection" onClose={onClose}/>
  return <Modal ariaLabel="폴더 전송" onClose={dismiss} card={{padding:26,overflowY:'auto'}}>
    <div className="wk-delivery">
      <h2 className="wk-sub">{result?result.message:folder.name}</h2>
      {data && <p>{result ? result.destination : spaceName(current)} · 폴더 {data.folders.length}개 · 워크플로 {data.flows.length}개 · Mock {data.mocks.length}개</p>}
      {data && !result && <div className="wk-export-folder">
        <button type="button" className="wk-btn" disabled={!!busy} onClick={()=>downloadFolder(data)}>JSON 저장</button>
        <small>직접 입력한 값도 파일에 포함됩니다.</small>
      </div>}
      {result ? <>
        {result.notes.map(n=><div key={n} role="status">{n}</div>)}
        <div className="wk-actions">
          <button className="wk-btn" onClick={dismiss}>닫기</button>
          <Link className="wk-btn primary" to={result.to} replace={!!source && result.removed} onClick={finish}>대상 폴더 열기</Link>
        </div>
      </> : !target ? <>
        <div>{remoteLoading?'워크스페이스 확인 중…':!connected?'서버 연결이 필요합니다.':'쓸 수 있는 워크스페이스가 없습니다.'}</div>
        <div className="wk-actions"><button className="wk-btn" onClick={finish}>취소</button>
          {!connected && <button className="wk-btn primary" onClick={()=>setSettings(true)}>서버 연결</button>}
        </div>
      </> : <>
        <fieldset disabled={!!busy || !!error}>
          <label>보낼 곳
            <select className="wk-select" value={keyOf(target)} onChange={e=>{setKey(e.target.value);setParent('');setApproved(false)}}>
              {options.map(w=><option key={keyOf(w)} value={keyOf(w)}>{w.origin==='server'?'서버 · ':''}{spaceName(w)}</option>)}
            </select>
          </label>
          <label>대상 폴더
            <select className="wk-select" value={parent} onChange={e=>{setParent(e.target.value);setApproved(false)}}>
              <option value="">최상위</option>
              {Array.from(folders.data??[],([id,f])=>
                same && f.ids.has(folder.id)?null:<option key={id} value={id}>{f.label}</option>)}
            </select>
          </label>
          <div className="wk-actions" role="group" aria-label="전송 방식">
            <label><input type="radio" name="method" checked={!move} onChange={()=>{setMove(false);setApproved(false)}}/>복사</label>
            <label><input type="radio" name="method" checked={move} onChange={()=>setMove(true)}/>이동</label>
          </div>
          {same && move ? selectedSameParent && <p>현재 위치와 다른 폴더를 선택하세요.</p> :
            <p>최신 버전만 보냅니다. 환경 변수, 시크릿 저장소, 실행 기록과 자동 실행 설정은 제외됩니다. 직접 입력한 값은 포함됩니다.</p>}
          {!same && move && <label className="wk-approve"><input type="checkbox" checked={approved} onChange={e=>setApproved(e.target.checked)}/>저장 확인 후 원본 폴더와 Mock을 삭제하고 워크플로를 보관합니다.</label>}
        </fieldset>
        {(error||pack.error||folders.error) && <div role="alert">{error||apiErrorMessage(pack.error||folders.error)}</div>}
        <div className="wk-actions">
          <button className="wk-btn" disabled={!!busy} onClick={finish}>{error?'닫기':'취소'}</button>
          {!error && <button className="wk-btn primary" disabled={!!busy || !data || !folders.data || selectedSameParent || (move&&!same&&!approved)}
            onClick={()=>void transfer()}>{busy || (move?'이동하기':'복사하기')}</button>}
        </div>
      </>}
    </div>
  </Modal>
}

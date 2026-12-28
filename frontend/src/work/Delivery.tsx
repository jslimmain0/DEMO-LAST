import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { FolderSummary, MockFleetServer } from '../api/types'
import { useWorkspace, type WorkspaceRef } from '../app/WorkspaceContext'
import { Modal } from '../components/Modal'
import { SettingsDialog } from '../components/SettingsDialog'
import { AppIcon } from '../components/AppIcon'
import { apiErrorMessage } from '../lib/apiError'
import { mockLocation } from '../lib/mockCatalog'
import { at, foldersById, spaceName } from './model'

const keyOf = (w: WorkspaceRef) => w.origin + ':' + w.id
function useTargetFolders(origin:'local'|'server', id?:string) {
  const {agentApi,remoteKey} = useWorkspace()
  return useQuery({
    queryKey:['folders','delivery',origin,id,origin==='server'?remoteKey:'pc'],
    queryFn:()=>agentApi(origin,id).foldersApi.list(), enabled:!!id, staleTime:30000, retry:false,
  })
}

export function MockFolderPicker({server}:{server:MockFleetServer}) {
  const {agentApi}=useWorkspace()
  const qc=useQueryClient()
  const location=mockLocation(server.workspaceId)
  const folders=useTargetFolders(location.origin,location.id)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const save=async (folderId:string)=>{
    setBusy(true)
    setError('')
    try {
      await agentApi(location.origin,location.id).foldersApi.assignMock(mockLocation(server.id).id,folderId || null)
      await qc.invalidateQueries({queryKey:['mock-fleet']})
    } catch(e) {setError(apiErrorMessage(e))}
    finally {setBusy(false)}
  }
  return <span className="wk-mock-folder" onClick={e=>e.stopPropagation()}>
    <AppIcon name="folder" size={13}/>
    <select aria-label={server.name+' 폴더'} disabled={busy||!folders.data}
      value={server.folderId||''} onChange={e=>void save(e.target.value)}>
      <option value="">{folders.isError?'폴더 조회 실패':'미분류'}</option>
      {Array.from(foldersById(folders.data??[]),([id,f])=><option key={id} value={id}>{f.label}</option>)}
    </select>
    {!!error && <span role="alert">{error}</span>}
  </span>
}

export function DeliveryButton({folder}:{folder:FolderSummary}) {
  const {current,remoteKey}=useWorkspace()
  const [open,setOpen]=useState(false)
  const label=current.origin==='local'?'서버로 보내기':'복사·이동'
  return <>
    <button type="button" className="wk-deliver" aria-label={folder.name+' '+label} onClick={()=>setOpen(true)}>
      <AppIcon name={current.origin==='local'?'upload':'folder'} size={14}/>{label}
    </button>
    {open && createPortal(<Delivery key={remoteKey} folder={folder} onClose={()=>setOpen(false)}/>,document.body)}
  </>
}

function Delivery({folder,onClose}:{folder:FolderSummary;onClose:()=>void}) {
  const {current,workspaces,remoteLoading,agentApi,connected,api}=useWorkspace()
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
  const [result,setResult]=useState<{to:string;message:string;notes:string[]}>()
  const locked=useRef(false)
  const active=useRef(true)
  useEffect(()=>{active.current=true;return ()=>{active.current=false}},[])
  const pack=useQuery({queryKey:['delivery',current.id,folder.id],queryFn:()=>api.workspacesApi.pack(folder.id),
    staleTime:Infinity, gcTime:0, retry:false})
  const data=pack.data?.data
  const folders=useTargetFolders(target?.origin??'server',target?.id)
  const selectedSameParent=same && move && (folder.parentId||'')===parent
  const finish=()=> {
    for(const k of ['folders','flows','mock-fleet','delivery']) void qc.invalidateQueries({queryKey:[k]})
    onClose()
  }
  const transfer=async()=>{
    if (locked.current || !target || !pack.data || !data || (move && !same && !approved)) return
    locked.current=true
    setError('')
    let cleaning=false
    try {
      const dest=agentApi(target.origin,target.id)
      if (same && move) {
        setBusy('이동 중…')
        await dest.foldersApi.move(folder.id,parent||null)
        setResult({to:at('/flows?folder='+folder.id,target),message:'폴더를 이동했습니다.',notes:[]})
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
      if (move && active.current && !notes.length) {
        setBusy('원본 정리 중…')
        cleaning=true
        try {
          const removal=await api.workspacesApi.finish(folder.id,pack.data.revision)
          if(!removal.removed) throw new Error('원본 정리를 확인하지 못했습니다.')
          message='이동을 완료했습니다.'
        } catch(e) {
          notes.push(apiErrorMessage(e), '원본 폴더의 상태를 확인하세요.')
        }
      } else if (move) notes.unshift('연결 확인이 필요해 원본을 유지했습니다.')
      setResult({to:at('/flows?folder='+receipt.id,target),message,notes})
    } catch(e) {
      setError(apiErrorMessage(e)+' '+(cleaning || same && move?'원본과 대상을 확인하세요.':'원본을 유지했습니다. 다시 보내기 전에 대상 폴더를 확인하세요.'))
    } finally {setBusy('');locked.current=false}
  }
  if(settings) return <SettingsDialog initialTab="connection" onClose={onClose}/>
  return <Modal ariaLabel="폴더 전송" onClose={()=>{if(!locked.current)finish()}} card={{padding:26,overflowY:'auto'}}>
    <div className="wk-delivery">
      <h2 className="wk-sub">{result?result.message:folder.name}</h2>
      {data && <p>{spaceName(current)} · 폴더 {data.folders.length}개 · 워크플로 {data.flows.length}개 · Mock {data.mocks.length}개</p>}
      {result ? <>
        {result.notes.map(n=><div key={n} role="status">{n}</div>)}
        <div className="wk-actions">
          <button className="wk-btn" onClick={finish}>닫기</button>
          <Link className="wk-btn primary" to={result.to} onClick={finish}>대상 폴더 열기</Link>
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
              {Array.from(foldersById(folders.data??[]),([id,f])=>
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

import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useWorkspace } from '../app/WorkspaceContext'
import { apiErrorMessage } from '../lib/apiError'
import { AppIcon } from '../components/AppIcon'
import { Modal } from '../components/Modal'
import { at, parseWorkflow, screenOf, spaceName } from './model'
import { parseFolderFile, readJsonFile, type FolderFile } from './folderFile'
import { reportImport } from './reportImport'
import { FolderFileSummary } from './FolderFileSummary'
import type { FlowGraph } from '../api/types'

export function ImportButton({folderId}: {folderId?:string}) {
  const input=useRef<HTMLInputElement>(null)
  const {api,current}=useWorkspace()
  const qc=useQueryClient()
  const navigate=useNavigate()
  const [draft,setDraft]=useState<FlowGraph>()
  const [folder,setFolder]=useState<FolderFile>()
  const [error,setError]=useState('')
  const [saving,setSaving]=useState(false)
  const turn=useRef(0)
  const read=async (file:File) => {
    const id=++turn.current
    setError('')
    setDraft(undefined)
    setFolder(undefined)
    try {
      const text=await readJsonFile(file)
      if (id!==turn.current) return
      const bundle=parseFolderFile(text)
      if (bundle) setFolder(bundle)
      else setDraft(parseWorkflow(text))
    } catch(e){ if (id===turn.current) setError(apiErrorMessage(e)) }
  }
  const close=()=>{if (!saving){ setError(''); setDraft(undefined); setFolder(undefined) }}
  const save=async()=>{
    if (saving || (!draft && !folder)) return
    setSaving(true);setError('')
    try {
      if (folder) {
        const receipt=await api.workspacesApi.receive(folder,folderId??null)
        setFolder(undefined)
        reportImport(receipt)
        void qc.invalidateQueries({queryKey:['mock-fleet']})
        void qc.invalidateQueries({queryKey:['mock-servers']})
        void qc.invalidateQueries({queryKey:['delivery']})
        navigate(at('/flows?folder='+receipt.id,current))
        return
      }
      if (!draft) return
      const flow=await api.flowsApi.importFlow({...draft,workspaceId:current.id})
      if (folderId) {
        try { await api.flowsApi.move(flow.id,folderId) }
        catch { setDraft(undefined);setError('워크플로는 기본 폴더에 저장했습니다. 폴더 이동만 다시 시도하세요.');return }
      }
      navigate(at('/flows/'+flow.id,current))
    } catch(e) {setError(apiErrorMessage(e))}
    finally {
      setSaving(false)
      void qc.invalidateQueries({queryKey:['flows']})
      void qc.invalidateQueries({queryKey:['folders']})
    }
  }
  const front=draft && screenOf(draft)
  const title=folder?'폴더 가져오기':'워크플로 가져오기'
  return <>
    <input type="file" hidden ref={input} accept=".json,application/json" onChange={e=>{
      const file=e.currentTarget.files?.[0]; e.currentTarget.value=''
      if(file) void read(file)
    }} />
    <button className="wk-btn" type="button" aria-label="워크플로 JSON 가져오기" title="워크플로 또는 폴더 JSON 가져오기" onClick={()=>input.current?.click()}><AppIcon name="upload" size={16}/>JSON 파일</button>
    {(draft || folder || error) && <Modal onClose={close} ariaLabel={title} card={{padding:26,overflowY:'auto'}}>
      <h2 className="wk-sub">{title}</h2>
      {folder && <><p className="wk-muted">{spaceName(current)} · {folderId?'현재 폴더 안에':'최상위에'} 추가</p><FolderFileSummary data={folder}/></>}
      {draft && <div className="wk-import"><b>{draft.name}</b><span>노드 {draft.nodes.length}개 · 연결 {draft.edges.length}개{front && ' · 실행 화면 포함'}</span></div>}
      {error && <p role="alert">{error}</p>}
      <div className="wk-actions"><button className="wk-btn" disabled={saving} onClick={close}>취소</button>
      {draft || folder ? <button className="wk-btn primary" disabled={saving} onClick={()=>void save()}>{saving?'저장 중…':folder?'폴더 가져오기':'새 워크플로로 만들기'}</button> :
        <button className="wk-btn primary" onClick={()=>input.current?.click()}>파일 다시 선택</button>}</div>
    </Modal>}
  </>
}

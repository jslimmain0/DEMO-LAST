import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useWorkspace } from '../app/WorkspaceContext'
import { apiErrorMessage } from '../lib/apiError'
import { AppIcon } from '../components/AppIcon'
import { Modal } from '../components/Modal'
import { at, parseWorkflow, screenOf } from './model'
import type { FlowGraph } from '../api/types'

export function ImportButton({folderId}: {folderId?:string}) {
  const input=useRef<HTMLInputElement>(null)
  const {api,current}=useWorkspace()
  const qc=useQueryClient()
  const navigate=useNavigate()
  const [draft,setDraft]=useState<FlowGraph>()
  const [error,setError]=useState('')
  const [saving,setSaving]=useState(false)
  const turn=useRef(0)
  const read=async (file:File) => {
    const id=++turn.current
    setError('')
    setDraft(undefined)
    try {
      if (file.size>16*1024*1024) throw new Error('16MB 이하의 JSON 파일을 선택하세요.')
      const graph=parseWorkflow(await file.text())
      if (id===turn.current) setDraft(graph)
    } catch(e){ if (id===turn.current) setError(apiErrorMessage(e)) }
  }
  const close=()=>{if (!saving){ setError(''); setDraft(undefined) }}
  const save=async()=>{
    if (saving || !draft) return
    setSaving(true);setError('')
    try {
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
  return <>
    <input type="file" hidden ref={input} accept=".json,application/json" onChange={e=>{
      const file=e.currentTarget.files?.[0]; e.currentTarget.value=''
      if(file) void read(file)
    }} />
    <button className="wk-btn" type="button" aria-label="워크플로 JSON 가져오기" onClick={()=>input.current?.click()}><AppIcon name="upload" size={16}/>JSON 파일</button>
    {(draft || error) && <Modal onClose={close} ariaLabel="워크플로 가져오기" card={{padding:26,overflowY:'auto'}}>
      <h2 className="wk-sub">워크플로 가져오기</h2>
      {draft && <div className="wk-import"><b>{draft.name}</b><span>노드 {draft.nodes.length}개 · 연결 {draft.edges.length}개{front && ' · 실행 화면 포함'}</span></div>}
      {error && <p role="alert">{error}</p>}
      <div className="wk-actions"><button className="wk-btn" disabled={saving} onClick={close}>취소</button>
      {draft ? <button className="wk-btn primary" disabled={saving} onClick={()=>void save()}>{saving?'저장 중…':'새 워크플로로 만들기'}</button> :
        <button className="wk-btn primary" onClick={()=>input.current?.click()}>파일 다시 선택</button>}</div>
    </Modal>}
  </>
}

import { useState } from 'react'
import type { WorkScreen, WorkField, FlowGraph } from '../api/types'
import { useWorkspace } from '../app/WorkspaceContext'
import { AppIcon } from '../components/AppIcon'
import { Modal } from '../components/Modal'
import { useEditorStore } from '../store/editorStore'
import { at, keysFor, screenOf } from './model'
import { apiErrorMessage } from '../lib/apiError'

function initial(graph:FlowGraph):WorkScreen {
  const keys=keysFor(graph.nodes,'input')
  return {title:graph.name||'새 업무',submit:'실행',description:'',fields:keys.map(key=>({key,label:key,kind:'text'})),results:[]}
}
export function ScreenBuilder({save,disabled,navigateSaved}:{navigateSaved:(to:string)=>void;save:()=>Promise<unknown>; disabled:boolean}) {
  const store=useEditorStore
  const start=store(s=>s.nodes.find(n=>n.data.type==='start'))
  const flowId=store(s=>s.flowId)
  const dirty=store(s=>s.dirty)
  const {current}=useWorkspace()
  const [draft,setDraft]=useState<WorkScreen>()
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  if(!start || !flowId)return null
  const graph=store.getState().getGraph()
  const attached=!!start.data.workScreen
  const steps=graph.nodes.filter(n=>!['start','end','note','group'].includes(n.type))
  const edit=()=>{
    setError('')
    try {setDraft(screenOf(graph) ?? initial(graph))}catch {setDraft(initial(graph))}
  }
  const open=()=>navigateSaved(at('/task/'+flowId,current))
  const apply=async(launch:boolean)=>{
    if (!draft || disabled || saving) return
    try {
      setError('')
      const screen={...draft,title:draft.title.trim(),fields:draft.fields.map(f=>({...f,label:f.label.trim(),key:f.key.trim(),
          options:f.kind==='select'?f.options?.map(v=>v.trim()).filter(Boolean):undefined}))}
      screenOf({nodes:[{type:'start',id:start.id,workScreen:screen}],edges:[]})
      if ((screen.results||[]).some(r=>!steps.some(n=>n.id===r.node)))throw new Error('결과를 가져올 노드를 확인하세요.')
      setSaving(true)
      store.getState().updateNodeData(start.id,{workScreen:screen})
      await save()
      if(store.getState().flowId!==flowId)return
      setDraft(undefined)
      if(launch && !store.getState().dirty)open()
    }catch(e){setError(apiErrorMessage(e))}
    finally{setSaving(false)}
  }
  const field=(i:number,patch:Partial<WorkField>)=>draft && setDraft({...draft,fields:draft.fields.map((f,j)=>i===j?{...f,...patch}:f)})
  type Result=NonNullable<WorkScreen['results']>[number]
  const result=(i:number,patch:Partial<Result>)=>draft && setDraft({...draft,results:draft.results?.map((f,j)=>i===j?{...f,...patch}:f)})
  const close=()=>{if(!saving)setDraft(undefined)}
  return <>
    <div className="wk-builder-actions">
      <button type="button" className="wk-btn" disabled={disabled || !steps.length} onClick={edit}><AppIcon name="file" size={15}/>{attached?'화면 편집':'화면 만들기'}</button>
      {attached && <button className="wk-btn" disabled={disabled} onClick={async()=>{
        try { if(dirty)await save(); if(!store.getState().dirty && store.getState().flowId===flowId)open() } catch { /* save handler reports the error */ }
      }}>{dirty?'저장 후 열기':'열기'}<AppIcon name="arrowRight" size={15}/></button>}
    </div>
    {draft && <Modal ariaLabel="실행 화면 편집" onClose={close} closeOnBackdrop={false} width={800} card={{overflowY:'auto',padding:24}}>
      <div className="wk-build">
        <div className="wk-card-top"><h2 className="wk-sub">실행 화면</h2><button type="button" aria-label="닫기" className="wk-icon" onClick={close}><AppIcon name="close"/></button></div>
        <div className="wk-buildrow">
          <label>업무 이름<input value={draft.title} maxLength={120} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
          <label>버튼 이름<input value={draft.submit || ''} maxLength={40} placeholder="실행" onChange={e=>setDraft({...draft,submit:e.target.value})}/></label>
        </div>
        <label>안내 문구 (선택)<input value={draft.description || ''} onChange={e=>setDraft({...draft,description:e.target.value})}/></label>
        <div className="wk-section"><b>입력 항목</b>
          <button type="button" className="wk-link" onClick={()=>setDraft({...draft,fields:[...draft.fields,{key:'',label:'',kind:'text'}]})}><AppIcon name="plus" size={15}/>항목 추가</button></div>
        {draft.fields.map((f,i)=><div key={i} className="wk-buildrow">
          <label>표시 이름<input value={f.label} placeholder="요청 부서" onChange={e=>field(i,{label:e.target.value})}/></label>
          <label>입력 키<input value={f.key} placeholder="team" onChange={e=>field(i,{key:e.target.value})}/></label>
          <label>입력 방식<select value={f.kind} onChange={e=>field(i,{kind:e.target.value as WorkField['kind']})}>
            <option value="text">텍스트</option><option value="number">숫자</option><option value="select">선택 목록</option><option value="date">날짜</option>
          </select></label>
          {f.kind==='select' && <label>선택지 (쉼표 구분)<input value={f.options?.join(',') ?? ''} onChange={e=>field(i,{options:e.target.value.split(',')})}/></label>}
          <button className="wk-icon" aria-label={(i+1)+'번 입력 삭제'} onClick={()=>setDraft({...draft,fields:draft.fields.filter((_,j)=>i!==j)})}><AppIcon name="close" size={16}/></button>
        </div>)}
        <small>워크플로에서 <code>{'{{ '+(draft.fields[0]?.key || 'team')+'@input }}'}</code> 형태로 입력값을 사용합니다.</small>
        <div className="wk-section"><b>실행 결과</b>
          <button type="button" className="wk-link" onClick={()=>setDraft({...draft,results:[...draft.results||[],{node:steps[0]?.id || '',label:'',key:''}]})}><AppIcon name="plus" size={15}/>결과 추가</button></div>
        {draft.results?.map((r,i)=><div key={i} className="wk-buildrow">
          <label>표시 이름<input value={r.label} onChange={e=>result(i,{label:e.target.value})}/></label>
          <label>노드<select value={r.node} onChange={e=>result(i,{node:e.target.value})}>
            {steps.map(n=><option key={n.id} value={n.id}>{n.name || n.id}</option>)}
          </select></label>
          <label>출력 키<input value={r.key} onChange={e=>result(i,{key:e.target.value})}/></label>
          <button className="wk-icon" aria-label={(i+1)+'번 결과 삭제'} onClick={()=>setDraft({...draft,results:draft.results?.filter((_,j)=>i!==j)})}><AppIcon name="close" size={16}/></button>
        </div>)}
        {error && <p role="alert">{error}</p>}
        <div className="wk-actions"><button onClick={close} className="wk-btn" disabled={saving}>취소</button>
          <button className="wk-btn" disabled={disabled||saving} onClick={()=>void apply(false)}>저장</button>
          <button className="wk-btn primary" disabled={disabled||saving} onClick={()=>void apply(true)}>저장 후 열기<AppIcon name="arrowRight" size={16}/></button></div>
      </div>
    </Modal>}
  </>
}

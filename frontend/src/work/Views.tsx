import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { usePermissions } from '../auth/AuthContext'
import type { ExecutionDetail, ExecutionSummary, ResumeRequest, WorkScreen } from '../api/types'
import { useWorkspace } from '../app/WorkspaceContext'
import { AppIcon } from '../components/AppIcon'
import { InputPromptDialog } from '../components/InputPromptDialog'
import { openFormPopup } from '../lib/popup'
import { apiErrorMessage } from '../lib/apiError'
import { at, keysFor, matches, openStatus, screenOf, statusNames, titleOf, validId } from './model'
import { useLaunch } from './Launch'
import { callClientRequest } from '../routes/Editor'

function Back({history=false}:{history?:boolean}) {
  const {current}=useWorkspace()
  return <Link className="wk-back" to={at(history?'/activity':'/overview',current)}><AppIcon name="arrowLeft" size={16}/>{history?'실행 기록':'업무 홈'}</Link>
}
const stamp=(iso:string|null)=>iso ? new Date(iso).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}):'—'
export function Task() {
  const {id=''}=useParams()
  const {api,current}=useWorkspace()
  const launch=useLaunch()
  const can=usePermissions().canEdit && current.myRole!=='VIEWER'
  const detail=useQuery({queryKey:['work-flow',id],queryFn:()=>api.flowsApi.get(id),retry:false})
  const f=detail.data
  if(detail.isPending) return <p>불러오는 중…</p>
  if(!f || detail.isError || (f.workspaceId ?? 'public')!==current.id) return <><Back/><p role="alert">이 공간에서 업무를 열 수 없습니다.</p></>
  let screen:WorkScreen | undefined
  try {screen=screenOf(f.graph)}catch{return <><Back/><p role="alert">실행 화면에 오류가 있습니다. 제작실에서 확인하세요.</p></>}
  const fields=screen?.fields ?? keysFor(f.graph.nodes,'input').map(key=>({key,label:key,kind:'text' as const,required:true,options:[] as string[]}))
  return <section className="wk-narrow"><Back/>
    <div className="wk-card">
      <div className="wk-card-top"><span className="wk-glyph form"><AppIcon name="file" size={21}/></span>
        {can && <Link to={at('/flows/'+f.id,current)} className="wk-link"><AppIcon name="pencil" size={14}/>제작실에서 편집</Link>}</div>
      <h1>{screen?.title || f.name}</h1>
      {(screen?.description || f.description) && <p className="wk-muted">{screen?.description || f.description}</p>}
      <form className="fa-form" autoComplete="off" onSubmit={e=>{
        e.preventDefault()
        if(!can || launch.pending || detail.isFetching)return
        const data=new FormData(e.currentTarget)
        const values=Object.fromEntries(fields.filter(f=>data.get(f.key)!=='').map(f=>[f.key,f.kind==='number'?Number(data.get(f.key)):data.get(f.key)]))
        void launch.start(f,f,values)
      }}>
        <fieldset disabled={!!launch.pending || !can} className="wk-fields">
          {fields.map(field=><label key={field.key}>{field.label}{field.required===false && <span> (선택)</span>}
            {field.kind==='select' ? <select aria-label={field.label} name={field.key} required={field.required!==false} defaultValue="">
              <option value="" disabled={field.required!==false}>선택하세요</option>{field.options?.map(item=><option key={item}>{item}</option>)}
            </select>: <input aria-label={field.label} name={field.key} type={field.kind} required={field.required!==false} step={field.kind==='number'?'any':undefined}/>}
          </label>)}
        </fieldset>
        <div className="wk-actions">
          <Link to={at('/activity?flow='+id,current)} className="wk-link"><AppIcon name="clock" size={16}/>실행 기록</Link>
          {can?<button className="wk-btn primary" disabled={!!launch.pending || detail.isFetching} type="submit"><AppIcon name="play" size={15}/>{launch.pending?'준비 중…':screen?.submit || '실행'}</button>:<small>읽기 전용</small>}
        </div>
      </form>
    </div>
    {launch.views}
  </section>
}

type Filter={term:string;flow:string;status:string;y:number}
export function Activity() {
  const {api,current}=useWorkspace()
  const {search}=useLocation()
  const qc=useQueryClient()
  const [visit]=useState(()=>qc.getQueryData<Filter>(['work-log-visit']))
  const preset=new URLSearchParams(search).get('flow')
  const [term,setTerm]=useState(preset?'':visit?.term || '')
  const [flow,setFlow]=useState(preset || visit?.flow || '')
  const [status,setStatus]=useState(preset?'':visit?.status || '')
  const id=validId(term.trim())?term.trim():undefined
  const tasks=useQuery({queryKey:['flows',current.id],queryFn:()=>api.flowsApi.list(current.id)})
  const rows=useInfiniteQuery({queryKey:['executions','activity',current.id,flow,status,id],initialPageParam:0,
    queryFn:({pageParam})=>api.runsApi.list({workspaceId:current.id,offset:pageParam,limit:21,executionId:id,flowId:flow||undefined,status:status||undefined}),
    getNextPageParam:(page,_all,prev)=>page.length>20?prev+20:undefined,retry:false,staleTime:10000})
  const found=new Map<string,ExecutionSummary>()
  for(const page of rows.data?.pages || [])for(const r of page.slice(0,20))found.set(r.id,r)
  const shown=[...found.values()].filter(x=>id || matches([x.flowName,x.triggeredBy,x.id].join(' '),term))
  const restored=useRef(false)
  useEffect(()=>{
    if(rows.data && !restored.current && visit && !preset){restored.current=true;window.scrollTo(0,visit.y)}
  },[rows.data,visit,preset])
  return <>
    <div className="wk-title"><h1>실행 기록</h1><div className="wk-search"><AppIcon name="search" size={17}/>
      <input type="search" value={term} aria-label="기록 검색" placeholder="업무명, 실행자, 실행 ID" onChange={e=>setTerm(e.target.value)}/></div></div>
    <div className="wk-filters log">
      <select aria-label="업무 필터" value={flow} onChange={e=>setFlow(e.target.value)}><option value="">전체 업무</option>
      {tasks.data?.map(f=><option key={f.id} value={f.id}>{titleOf(f)}</option>)}</select>
      <select aria-label="실행 상태" value={status} onChange={e=>setStatus(e.target.value)}><option value="">전체 상태</option>
        {Object.entries(statusNames).map(([s,name])=><option key={s} value={s}>{name}</option>)}</select>
      <button className="wk-icon" aria-label="기록 새로고침" onClick={()=>void rows.refetch()}><AppIcon name="refresh" size={17}/></button>
    </div>
    {rows.isPending && <p role="status">기록을 불러오는 중…</p>}
    {term && !id && rows.hasNextPage && <p className="wk-muted">현재 불러온 {found.size}건에서 검색했습니다. 이전 기록은 업무를 선택하거나 전체 실행 ID를 입력하세요.</p>}
    <div className="wk-list">
      {shown.map(r=><Link key={r.id} className="wk-log" to={at('/result/'+r.id,current)} state={{from:'history'}} onClick={()=>qc.setQueryData(['work-log-visit'],{term,flow,status,y:window.scrollY})}>
        <span className={'wk-status '+r.status}>{statusNames[r.status]}</span>
        <div><strong>{r.flowName || '이름 없는 워크플로'}</strong><small>{r.triggeredBy || '직접 실행'} · {r.id.slice(0,8)}</small></div>
        <time>{stamp(r.startedAt)}</time><AppIcon name="chevronRight" size={17}/></Link>)}
      {!shown.length && rows.isSuccess && <div className="wk-empty">조건에 맞는 실행 기록이 없습니다.</div>}
    </div>
    {rows.isError ? <div role="alert" className="wk-actions">기록을 불러오지 못했습니다.<button className="wk-btn" onClick={()=>void (rows.isFetchNextPageError?rows.fetchNextPage():rows.refetch())}>다시 시도</button></div>
     : rows.hasNextPage && <button className="wk-btn wk-more" disabled={rows.isFetching} onClick={()=>void rows.fetchNextPage()}>이전 기록 더 보기</button>}
  </>
}

export function Result() {
  const {id=''}=useParams()
  const {state}=useLocation()
  const {api,current}=useWorkspace()
  const qc=useQueryClient()
  const can=usePermissions().canEdit && current.myRole!=='VIEWER'
  const [cutoff,setCutoff]=useState(()=>Date.now()+900000)
  const [dialog,setDialog]=useState(false)
  const [problem,setProblem]=useState('')
  const [busy,setBusy]=useState(false)
  const locked=useRef(false)
  const [paused,setPaused]=useState(false)
  const key=['work-record',current.id,id]
  const check=useQuery({queryKey:['record-access',current.id,id],queryFn:()=>api.runsApi.list({executionId:id,workspaceId:current.id,limit:1}),
    enabled:validId(id),retry:false})
  const record=useQuery({queryKey:key,queryFn:()=>api.runsApi.get(id),enabled:check.data?.[0]?.id===id, retry:1,
    refetchInterval:q=>{
      const x=q.state.data
      if(!x || !openStatus(x.status) || q.state.status==='error' || Date.now()>=cutoff || paused)return false
      if(x.waitDeadline && Date.parse(x.waitDeadline)+4000<Date.now())return false
      return x.pendingInput || x.pendingWait || x.pendingForm || x.pendingClient?2000:x.pendingAgent?1250:700
    }})
  const x=record.data
  const flow=useQuery({queryKey:['work-flow',x?.flowId],queryFn:()=>api.flowsApi.get(x!.flowId),enabled:!!x && check.data?.[0]?.flowId===x.flowId,retry:false})
  const run=qc.getQueryData<{origin:string;name:string|null;source:string}>(['work-origin',id])
  const working=openStatus(x?.status)
  useEffect(()=>{
    if(!x?.id)return
    if (!working) {void qc.invalidateQueries({queryKey:['executions']});return}
    const until=x.waitDeadline ? Math.min(cutoff,Date.parse(x.waitDeadline)+4000):cutoff
    const timer=setTimeout(()=>setPaused(true),Math.max(0,until-Date.now()))
    return ()=>clearTimeout(timer)
  },[working,x?.id,x?.waitDeadline,cutoff,qc])
  const goBack=<Back history={state?.from==='history'}/>
  if(!validId(id) || check.isError || (check.isSuccess && check.data?.[0]?.id!==id) || (!x && record.isError))return <>{goBack}<p role="alert">이 공간에서 기록을 확인할 수 없습니다.</p>
    {validId(id) && <button className="wk-btn" onClick={()=>void (check.data?.length?record:check).refetch()}>다시 시도</button>}</>
  if(!x || check.isPending)return <p role="status">실행 결과 확인 중…</p>
  let screen:WorkScreen|undefined
  if(flow.data)try {screen=screenOf(flow.data.graph)}catch{/* keep the status accessible */}
  const resume=async (request:ResumeRequest | (()=>Promise<ResumeRequest>))=>{
    if(!can || locked.current)return
    locked.current=true;setBusy(true);setProblem('');setDialog(false)
    try {
      const body=typeof request==='function'?await request():request
      await qc.cancelQueries({queryKey:key})
      const next=await api.runsApi.resume(x.id,body)
      await qc.cancelQueries({queryKey:key})
      qc.setQueryData(key,next)
    }catch(e){ setProblem(apiErrorMessage(e)+' 실행 기록을 먼저 확인하세요.') }
    finally{setBusy(false);locked.current=false}
  }
  const node=x.pendingInput || x.pendingWait || x.pendingClient || x.pendingForm || x.pendingAgent
  const manual=!!(x.pendingInput || x.pendingClient || x.pendingForm)
  const confirm=()=>{
    if(x.pendingInput)setDialog(true)
    else if(x.pendingClient) void resume(()=>callClientRequest(x.pendingClient!))
    else if(x.pendingForm){
      const error=openFormPopup(x.pendingForm)
      void resume({nodeId:x.pendingForm.nodeId,popupOpened:!error,error:error||undefined})
    }
  }
  const output=(n:ExecutionDetail['nodes'][number]|undefined,k:string)=>{
    const data=n?.output
    if (!data || typeof data!=='object' || !Object.hasOwn(data,k))return '—'
    const v=(data as Record<string,unknown>)[k]
    return v==null?'—':typeof v==='object'?JSON.stringify(v):String(v)
  }
  const passed=x.status==='SUCCEEDED'
  return <section className="wk-narrow">{goBack}
    <article className="wk-card fa-result" data-state={passed?'success':working?'running':'ended'}>
      <div className="wk-card-top"><span className={'wk-status '+x.status}>{statusNames[x.status]}</span><small>{stamp(x.startedAt)}</small></div>
      <h1>{screen?.title || flow.data?.name || check.data?.[0]?.flowName || '실행 결과'}</h1>
      {working && <p role="status">{node?.nodeName || '실행 중'} {x.waitDeadline && ' · '+stamp(x.waitDeadline)+'까지'}</p>}
      {x.error && <p role="alert">{x.error}</p>}
      {passed && !!screen?.results?.length && <dl className="wk-data">{screen.results.map((r,i)=><div key={i}><dt>{r.label}</dt><dd>{output(x.nodes.find(n=>n.nodeId===r.node),r.key)}</dd></div>)}</dl>}
      {!screen && <div className="wk-data">{x.nodes.filter(n=>!['start','end'].includes(n.nodeType||'')).map(n=><div key={n.id}>
        <b>{n.nodeName || n.nodeId}</b><span>{n.httpStatus ? 'HTTP '+n.httpStatus+' · ':''}{n.status==='SUCCEEDED'?'성공':n.status==='FAILED'?'실패':n.status==='SKIPPED'?'건너뜀':'대기 중'}</span></div>)}</div>}
      {(paused || record.isError || problem) && working && <p role="alert">{problem || '자동 조회가 중단됐습니다.'} <button className="wk-link" onClick={()=>{setProblem('');setPaused(false);setCutoff(Date.now()+900000); void record.refetch()}}>다시 조회</button></p>}
      {working && !paused && can && node && <div className="wk-actions">
        <button className="wk-btn" disabled={busy} onClick={()=>void resume({nodeId:node.nodeId,aborted:true,error:'사용자 중단'})}>중단</button>
        {manual && <button disabled={busy} className="wk-btn primary" onClick={confirm}>{x.pendingInput?'입력하기':x.pendingForm?'폼 열기':'브라우저 요청 보내기'}</button>}</div>}
      {run && <p className="wk-muted">{run.origin==='local'?'내 PC':'서버'} · {run.name || '환경 없음'}</p>}
      <div className="wk-actions">
        <Link className="wk-link" to={at('/activity?flow='+x.flowId,current)}>실행 기록 보기</Link>
        <Link className="wk-btn" to={at('/overview',current)}>업무 홈<AppIcon name="arrowRight" size={15}/></Link>
      </div>
      <details className="wk-meta"><summary>상세 정보</summary><p>실행 ID　{id}</p>
        <p>실행자　{x.triggeredBy||'—'}</p>
        {can && <Link className="wk-link" to={at('/executions?executionId='+id,current)}>제작실에서 보기</Link>}
      </details>
    </article>
    {dialog && x.pendingInput && working && !paused && <InputPromptDialog input={x.pendingInput}
      onConfirm={formValues=>void resume({nodeId:x.pendingInput!.nodeId,formValues})} onCancel={()=>setDialog(false)}/>}
  </section>
}

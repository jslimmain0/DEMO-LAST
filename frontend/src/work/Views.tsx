import { catalogReturnLink } from '../lib/catalogNavigation'
import { reachableNodes } from '../lib/reachable'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { usePermissions } from '../auth/AuthContext'
import type { ExecutionDetail, ExecutionSummary, FlowDetail, ResumeRequest, WorkScreen } from '../api/types'
import { useWorkspace } from '../app/WorkspaceContext'
import { AppIcon } from '../components/AppIcon'
import { AppHandoff } from './AppHandoff'
import { InputStage, StepHeading } from './InputStage'
import { NodeInputForm } from '../components/NodeInputForm'
import { inputSteps, pageFailure } from './inputSteps'
import { openFormPopup } from '../lib/popup'
import { apiErrorMessage } from '../lib/apiError'
import { at, byTaskTitle, keysFor, matches, openStatus, screenOf, statusNames, titleOf, validId } from './model'
import { useLaunch } from './Launch'
import { TaskFields } from './TaskFields'
import { TaskResults } from './TaskResults'
import { resultOutputs } from './resultOutputs'
import { taskValues } from './taskValues'
import { callClientRequest } from '../routes/Editor'

function Back({history=false}:{history?:boolean}) {
  const {current}=useWorkspace()
  return <Link className="wk-back" to={at(history?'/activity':'/flows',current)}><AppIcon name="arrowLeft" size={16}/>{history?'실행 기록':'제작실'}</Link>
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
  const fields=screen?.fields ?? keysFor(reachableNodes(f.graph),'input').map(key=>({key,label:key,kind:'text' as const,required:true,options:[] as string[]}))
  const pages = inputSteps(f.graph)
  const first = fields.length === 0 && pages.direct
  if (first) return <section className="wk-narrow">
    <div className="ip-context"><strong>{screen?.title || f.name}</strong>
      {can && <Link className="wk-link" to={at('/flows/' + f.id + '?view=page', current)}><AppIcon name="pencil" size={14}/>페이지 편집</Link>}
    </div>
    <article className="wk-card ip-stage">
      <StepHeading number={1} total={pages.branching ? undefined : pages.steps.length}
        title={first.node.name || '사용자 입력'} message={first.node.waitMsg || screen?.description}/>
      <NodeInputForm key={f.id + '/' + f.currentVersion} input={first.request}
        disabled={!!launch.pending || !can || detail.isFetching}
        submit={launch.pending ? '준비 중…' : screen?.submit || '실행'}
        onConfirm={can ? values => void launch.start(f, f, {}, { request: first.request, values }) : undefined}/>
      {!can && <small>읽기 전용</small>}
    </article>
    {launch.views}
  </section>
  return <section className="wk-narrow">
    <div className="wk-card">
      <div className="wk-card-top"><span className="wk-glyph form"><AppIcon name="file" size={21}/></span>
        {can && <Link to={at('/flows/'+f.id+(screen ? '?view=page' : ''),current)} className="wk-link"><AppIcon name="pencil" size={14}/>{screen ? '페이지 편집' : '제작실에서 편집'}</Link>}</div>
      <h1>{screen?.title || f.name}</h1>
      {(screen?.description || f.description) && <p className="wk-muted">{screen?.description || f.description}</p>}
      <form className="fa-form" autoComplete="off" onSubmit={e=>{
        e.preventDefault()
        if(!can || launch.pending || detail.isFetching)return
        void launch.start(f,f,taskValues(e.currentTarget,fields))
      }}>
        <TaskFields key={f.id} fields={fields} disabled={!!launch.pending || !can}/>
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
  const tasks=useQuery({queryKey:['flows',current.id],queryFn:()=>api.flowsApi.list(current.id),select:list=>[...list].sort(byTaskTitle)})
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
  const scope = useWorkspace()
  const {api,current}=scope
  const listing = catalogReturnLink(state,'flows',scope)
  const qc=useQueryClient()
  const can=usePermissions().canEdit && current.myRole!=='VIEWER'
  const [cutoff,setCutoff]=useState(()=>Date.now()+900000)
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
      if(!x || !openStatus(x.status) || q.state.status==='error' || Date.now()>=cutoff || paused || problem || busy)return false
      if (x.pendingInput && can) return false
      if(x.waitDeadline && Date.parse(x.waitDeadline)+4000<Date.now())return false
      return x.pendingInput || x.pendingWait || x.pendingForm || x.pendingClient?2000:x.pendingAgent?1250:700
    }})
  const x=record.data
  const flow=useQuery({queryKey:['work-flow',x?.flowId],queryFn:()=>api.flowsApi.get(x!.flowId),enabled:!!x && check.data?.[0]?.flowId===x.flowId,retry:false})
  const run=qc.getQueryData<{origin:string;name:string|null;source:string}>(['work-origin',id])
  const working=openStatus(x?.status)
  const awaiting = can && x?.pendingInput?.nodeId
  const refetch = record.refetch
  useEffect(()=>{
    if(!x?.id)return
    if (!working) {void qc.invalidateQueries({queryKey:['executions']});return}
    if (paused) return
    const deadline = Date.parse(x.waitDeadline ?? '')
    if (awaiting) {
      // 내 입력을 기다리는 동안에는 주기적으로 요청하지 않는다. 서버의 마감 처리만 확인한다.
      const remaining = Number.isFinite(deadline) ? deadline - Date.now() : 300_000
      const timers = [300, 1800].map(ms => window.setTimeout(() => {
        if (!locked.current) void refetch()
      }, Math.max(0, remaining) + ms))
      const pause = window.setTimeout(() => setPaused(true), Math.max(0, remaining) + 4000)
      return () => { timers.forEach(timer => window.clearTimeout(timer)); window.clearTimeout(pause) }
    }
    const until = Number.isFinite(deadline) ? Math.min(cutoff, deadline + 4000) : cutoff
    const timer=setTimeout(()=>setPaused(true),Math.max(0,until-Date.now()))
    return ()=>clearTimeout(timer)
  },[working,x?.id,x?.waitDeadline,cutoff,qc,awaiting,paused,refetch])
  const goBack=state?.from === 'history' ? <Back history/> : state?.from === 'catalog'
    ? <Link className="wk-back" {...listing}><AppIcon name="arrowLeft" size={16}/>워크플로 목록</Link> : null
  if(!validId(id) || check.isError || (check.isSuccess && check.data?.[0]?.id!==id) || (!x && record.isError))return <>{goBack}<p role="alert">이 공간에서 기록을 확인할 수 없습니다.</p>
    {validId(id) && <button className="wk-btn" onClick={()=>void (check.data?.length?record:check).refetch()}>다시 시도</button>}</>
  if(!x || check.isPending)return <p role="status">실행 결과 확인 중…</p>
  let screen:WorkScreen|undefined
  const versionChanged = !!flow.data?.currentVersionId && flow.data.currentVersionId !== x.flowVersionId
  if(flow.data && !versionChanged)try {screen=screenOf(flow.data.graph)}catch{/* keep the status accessible */}
  const resume=async (request:ResumeRequest | (()=>Promise<ResumeRequest>))=>{
    if(!can || locked.current || paused || problem || record.isError)return
    locked.current=true;setBusy(true);setProblem('')
    try {
      const body=typeof request==='function'?await request():request
      await qc.cancelQueries({queryKey:key})
      const next=await api.runsApi.resume(x.id,body)
      await qc.cancelQueries({queryKey:key})
      if (next.id !== x.id || next.flowId !== x.flowId) throw new Error('입력 결과의 실행 정보가 다릅니다.')
      setCutoff(Date.now() + 900_000)
      qc.setQueryData(key,next)
    }catch(e){ setProblem(apiErrorMessage(e)+' 실행 기록을 먼저 확인하세요.') }
    finally{setBusy(false);locked.current=false}
  }
  const node=x.pendingInput || x.pendingWait || x.pendingClient || x.pendingForm || x.pendingAgent
  const manual=!!(x.pendingClient || x.pendingForm)
  const confirm=()=>{
    if (locked.current || problem || paused || record.isError || record.isFetching) return
    if(x.pendingClient) void resume(()=>callClientRequest(x.pendingClient!))
    else if(x.pendingForm){
      const error=openFormPopup(x.pendingForm)
      void resume({nodeId:x.pendingForm.nodeId,popupOpened:!error,error:error||undefined})
    }
  }
  const passed=x.status==='SUCCEEDED'
  const outputs = resultOutputs(flow.data, x, can)
  const failedNode = can && x.status === 'FAILED' && flow.data?.currentVersionId && !versionChanged
    ? x.nodes.find(row => row.status === 'FAILED' && flow.data?.graph.nodes.some(n => n.id === row.nodeId))?.nodeId
    : undefined
  if (x.pendingInput && working && can && !paused && !problem && !record.isError) {
    const input = x.pendingInput
    const graph = flow.data?.graph ?? {nodes: [], edges: []}
    return <section className="wk-narrow">{goBack}
      <div className="ip-context"><strong>{screen?.title || flow.data?.name || check.data?.[0]?.flowName}</strong></div>
      <AppHandoff nodes={graph.nodes} execution={x}/>
      <InputStage key={x.id + '/' + input.nodeId} input={input} execution={x} busy={busy}
        pages={inputSteps(graph)} startFields={!!(screen ? screen.fields.length : keysFor(reachableNodes(graph), 'input').length)}
        onConfirm={formValues => void resume({ nodeId: input.nodeId, formValues })}
        onCancel={() => void resume({ nodeId: input.nodeId, aborted: true, error: '사용자 중단' })}/>
    </section>
  }
  return <section className="wk-narrow">{goBack}
    <article className="wk-card fa-result" data-state={passed?'success':working?'running':'ended'}>
      <div className="wk-card-top"><span className={'wk-status '+x.status}>{statusNames[x.status]}</span><small>{stamp(x.startedAt)}</small></div>
      <h1>{screen?.title || flow.data?.name || check.data?.[0]?.flowName || '실행 결과'}</h1>
      {versionChanged && !working && <small>이전 버전의 실행 기록</small>}
      {working && <p role="status">{node?.nodeName || '실행 중'} {x.waitDeadline && ' · '+stamp(x.waitDeadline)+'까지'}</p>}
      {pageFailure(x) && <p role="alert">{pageFailure(x)}</p>}
      <AppHandoff nodes={flow.data?.graph.nodes ?? []} execution={x}/>
      {passed && screen?.results?.length ? <TaskResults results={screen.results} steps={flow.data?.graph.nodes ?? []} execution={x}/> :
        <div className="wk-data">{x.nodes.filter(n=>!['start','end'].includes(n.nodeType||'')).map(n=><div key={n.id}>
        <b>{n.nodeName || n.nodeId}</b><span>{n.httpStatus ? 'HTTP '+n.httpStatus+' · ':''}{n.status==='SUCCEEDED'?'성공':n.status==='FAILED'?'실패':n.status==='SKIPPED'?'건너뜀':'대기 중'}</span></div>)}</div>}
      {!!outputs.length && flow.data && <AvailableResults key={x.id} sources={outputs} flow={flow.data} execution={x}/>}
      {(paused || record.isError || problem) && working && <p role="alert">{problem || '자동 조회가 중단됐습니다.'} <button className="wk-link" disabled={record.isFetching} onClick={async ()=>{
        const fresh = await record.refetch()
        if (!fresh.isSuccess) return
        setProblem('');setPaused(false);setCutoff(Date.now()+900000)
      }}>다시 조회</button></p>}
      {working && !paused && !problem && !record.isError && can && node && <div className="wk-actions">
        <button className="wk-btn" disabled={busy} onClick={()=>void resume({nodeId:node.nodeId,aborted:true,error:'사용자 중단'})}>중단</button>
        {manual && <button disabled={busy || record.isFetching} className="wk-btn primary" onClick={confirm}>{x.pendingForm?'폼 열기':'브라우저 요청 보내기'}</button>}</div>}
      {run && <p className="wk-muted">{run.origin === 'local' ? '내 PC' : '서버'} 워크플로 · {run.name
        ? `${run.source === 'server' ? '서버' : '내 PC'} 환경 ${run.name}`
        : (run.source === 'server' ? '서버' : '내 PC') + ' · 공통 환경'}</p>}
      <div className="wk-actions">
        <Link className="wk-link" to={at('/activity?flow='+x.flowId,current)}>실행 기록 보기</Link>
        {(state?.from === 'catalog' || failedNode) && can
          ? <Link className="wk-btn" to={at('/flows/'+encodeURIComponent(x.flowId)+'?execution='+encodeURIComponent(x.id),current)}
            state={failedNode ? { ...state, failedNode } : state} title="워크플로에서 단계별 실행 로그 확인">
            {failedNode ? '실패 단계와 로그 보기' : '실행 로그 보기'}<AppIcon name="arrowRight" size={15}/></Link>
          : <Link className="wk-btn" {...listing}>제작실<AppIcon name="arrowRight" size={15}/></Link>}
      </div>
      <details className="wk-meta"><summary>상세 정보</summary><p>실행 ID　{id}</p>
        <p>실행자　{x.triggeredBy||'—'}</p>
        {can && <Link className="wk-link" to={at('/executions?executionId='+id,current)}>제작실에서 보기</Link>}
      </details>
    </article>
  </section>
}

function AvailableResults({ sources, flow, execution }: {
  sources: ReturnType<typeof resultOutputs>
  flow: FlowDetail
  execution: ExecutionDetail
}) {
  const [open, setOpen] = useState(false)
  const { state } = useLocation()
  const { current } = useWorkspace()
  const count = sources.reduce((total, item) => total + item.fields.length, 0)
  return <section className="wk-outputs" aria-label="응답 값">
    <button type="button" className="wk-link" aria-expanded={open} onClick={() => setOpen(!open)}>
      <AppIcon name={open ? 'chevronDown' : 'chevronRight'} size={16}/>응답 값 {count}개 {open ? '접기' : '보기'}
    </button>
    {open && sources.map(source => <div key={source.id}>
      <div className="wk-card-top">{sources.length > 1 && <strong>{source.title}</strong>}
        <Link className="wk-link" title={source.title + '에서 페이지에 표시할 항목 선택'}
          to={at('/flows/' + encodeURIComponent(flow.id) + '?view=page&execution=' + encodeURIComponent(execution.id), current)}
          state={{ ...state, resultSource: { execution: execution.id, node: source.id } }}>
          페이지 결과 설정<AppIcon name="arrowRight" size={15}/>
        </Link>
      </div>
      <TaskResults steps={flow.graph.nodes} results={source.fields} execution={execution}/>
    </div>)}
  </section>
}

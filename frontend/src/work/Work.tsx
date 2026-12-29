import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth, usePermissions } from '../auth/AuthContext'
import { useWorkspace } from '../app/WorkspaceContext'
import { AppIcon } from '../components/AppIcon'
import { EnvSwitcher } from '../components/EnvSwitcher'
import { SettingsDialog } from '../components/SettingsDialog'
import { toggleTheme, getTheme } from '../design/theme'
import { relTime } from '../lib/format'
import { at, byTaskTitle, favorites, foldersById, matches, spaceName, statusNames, titleOf } from './model'
import { useLaunch } from './Launch'
import { ImportButton } from './ImportButton'
import { Activity, Result, Task } from './Views'
import './work.css'

export function Work() {
  const {current, workspaces, connected, select, loading, refresh} = useWorkspace()
  const {desktop}=useAuth()
  const {pathname,key}=useLocation()
  const [settings,setSettings]=useState(false)
  const [theme,setTheme]=useState(getTheme)
  const isHistory=pathname==='/activity'
  const qc=useQueryClient()
  const studio=qc.getQueryData<{to:string;state?:unknown}>(['last-studio']) ?? {to:at('/flows', current)}
  const allowed=workspaces.some(w=>w.id===current.id && w.origin===current.origin)
  useLayoutEffect(()=>{window.scrollTo(0,0)},[key])
  return <div className="wk">
    <a className="wk-skip" href="#main">본문 바로가기</a>
    <header className="wk-top"><div className="wk-bar">
      <Link to={at('/overview',current)} className="wk-brand"><span><AppIcon name="flow" size={21}/></span>FlowLink</Link>
      <div className="wk-ws"><AppIcon name={current.origin==='local'?'monitor':'workspace'} size={16}/>
        <select aria-label="워크스페이스" value={current.origin+':'+current.id} onChange={e=>{
          const w=workspaces.find(s=>s.origin+':'+s.id===e.target.value); if(w) select(w.id,w.origin)
        }}>{workspaces.map(w=><option key={w.origin+w.id} value={w.origin+':'+w.id}>{spaceName(w)}{w.myRole==='VIEWER'?' · 조회':''}</option>)}</select>
      </div>
      <nav aria-label="업무">
        <Link to={at('/overview',current)} aria-current={!isHistory?'page':undefined} onClick={()=>{qc.removeQueries({queryKey:['work-visit']})}}>업무</Link>
        <Link to={at('/activity',current)} aria-current={isHistory?'page':undefined}>실행 기록</Link>
      </nav>
      <div className="wk-tools">
        <EnvSwitcher compact/>
        <Link className="wk-btn" {...studio}><AppIcon name="grid" size={15}/>제작실</Link>
        {!connected && desktop && <button type="button" className="wk-link" onClick={()=>setSettings(true)}>서버 연결</button>}
        <button type="button" className="wk-icon" aria-label={theme==='light'?'다크 모드':'라이트 모드'} onClick={()=>setTheme(toggleTheme())}><AppIcon name={theme==='light'?'moon':'sun'} size={17}/></button>
        <button type="button" className="wk-icon" aria-label="설정" onClick={()=>setSettings(true)}><AppIcon name="settings" size={17}/></button>
      </div>
    </div></header>
    <main id="main" key={key} className="wk-main">
      {loading ? <p role="status">불러오는 중…</p> : !allowed ? <div className="wk-empty">
        <b>워크스페이스를 열 수 없습니다.</b><button className="wk-btn" onClick={refresh}>다시 확인</button></div>
        : pathname.startsWith('/task/') ? <Task/> : pathname.startsWith('/result/') ? <Result/> : isHistory ? <Activity/> : <Queue/>}
    </main>
    {settings && <SettingsDialog initialTab="connection" onClose={()=>setSettings(false)} />}
  </div>
}

type Visit = {term:string;folder:string;saved:boolean;limit:number;y:number;focus?:string}
function Queue() {
  const {current, api, scopeKey}=useWorkspace()
  const can=usePermissions().canEdit && current.myRole!=='VIEWER'
  const qc=useQueryClient()
  const {key}=useLocation()
  const navigate=useNavigate()
  const [visit]=useState(()=>qc.getQueryData<Visit>(['work-visit']))
  const [term,setTerm]=useState(visit?.term || '')
  const [folder,setFolder]=useState(visit?.folder || '')
  const [saved,setSaved]=useState(visit?.saved || false)
  const [limit,setLimit]=useState(visit?.limit || 12)
  const [pins,setPins]=useState(()=>favorites('fl:favorites:'+scopeKey))
  const q=useRef<HTMLInputElement>(null)
  const launch=useLaunch()
  const tasks=useQuery({queryKey:['flows',current.id],queryFn:()=>api.flowsApi.list(current.id)})
  const folders=useQuery({queryKey:['folders',current.id],queryFn:()=>api.foldersApi.list(current.id)})
  const last=useQuery({queryKey:['executions','latest',current.id],queryFn:({signal})=>api.runsApi.latest(signal)})
  const states=new Map((last.data||[]).map(x=>[x.flowId,x]))
  const tree=useMemo(()=>foldersById(folders.data||[]),[folders.data])
  const full=(tasks.data||[]).filter(f=>(f.nodeCount ?? 0)>1)
  const counts=new Map<string,number>()
  for (const f of full) for (const id of tree.get(f.folderId||'')?.ids||[]) counts.set(id,(counts.get(id)||0)+1)
  const pinned=new Set(pins)
  const rows=full.filter(f=>(!folder || tree.get(f.folderId||'')?.ids.has(folder)) &&
    (!saved || pinned.has(f.id)) && matches([f.name,titleOf(f),tree.get(f.folderId||'')?.label].join(' '),term))
    .sort((a,b)=>Number(pinned.has(b.id))-Number(pinned.has(a.id)) ||
      byTaskTitle(a,b))
  const remember=()=>{
    const el=document.activeElement
    const focus=el?.matches(':focus-visible')?el.closest<HTMLElement>('[data-task]')?.dataset.task:undefined
    qc.setQueryData<Visit>(['work-visit'],{term,folder,saved,limit,y:window.scrollY,focus})
  }
  const ready=!tasks.isPending && !folders.isPending && !last.isPending
  const restored=useRef(false)
  useEffect(()=>{
    if(!ready || restored.current || !visit)return
    restored.current=true
    window.scrollTo(0,visit.y)
    if(visit.focus) document.querySelector<HTMLElement>('[data-task="'+CSS.escape(visit.focus)+'"] .wk-name')?.focus({preventScroll:true})
  },[ready,visit])
  useLayoutEffect(()=>{
    const record=(e:MouseEvent)=>{ if((e.target as Element).closest('a')) remember() }
    document.addEventListener('click',record,true)
    return ()=>document.removeEventListener('click',record,true)
  })
  useEffect(()=>{
    const find=(e:KeyboardEvent)=>{
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='k' && !document.querySelector('[role="dialog"]')) {
        e.preventDefault();q.current?.focus();q.current?.select()
      }
    }
    window.addEventListener('keydown',find)
    return ()=>window.removeEventListener('keydown',find)
  },[key])
  const reset=()=>{setFolder('');setSaved(false);setTerm('');setLimit(12);q.current?.focus()}
  const star=(id:string)=>{
    const next=pinned.has(id)?pins.filter(x=>x!==id):[id,...pins]
    setPins(next)
    try{localStorage.setItem('fl:favorites:'+scopeKey,JSON.stringify(next))}catch{/* private session */}
  }
  return <>
    <div className="wk-title"><h1>업무 홈</h1>
    {!!full.length && <div className="wk-search"><AppIcon name="search" size={18}/>
      <input ref={q} type="search" aria-label="업무 검색" placeholder="업무 또는 폴더 검색" value={term}
        onChange={e=>{setTerm(e.target.value);setLimit(12)}}
        onKeyDown={e=>{
          if(e.nativeEvent.isComposing || e.nativeEvent.keyCode===229)return
          if(e.key==='Escape') setTerm('')
          if(e.key==='Enter' && rows.length===1) {remember();navigate(at('/task/'+rows[0].id,current))}
          if(e.key==='ArrowDown'){e.preventDefault();document.querySelector<HTMLElement>('.wk-name')?.focus()}
        }}/><kbd>Ctrl K</kbd></div>}
      {!!full.length && can && <ImportButton/>}
    </div>
    {tasks.isError ? <div className="wk-empty" role="alert">업무를 불러오지 못했습니다.<button className="wk-btn" onClick={()=>void tasks.refetch()}>다시 시도</button></div> :
      tasks.isPending ? <p role="status">업무를 불러오는 중…</p> : !full.length ? <div className="wk-empty">
      <span className="wk-symbol"><AppIcon name="flow" size={27}/></span>
      <h2>{tasks.data?.length?'실행할 수 있는 업무가 없습니다':'아직 등록된 업무가 없습니다'}</h2>
      {can && <div className="wk-actions"><ImportButton/><Link className="wk-btn primary" to={at('/flows',current)}><AppIcon name="plus" size={17}/>워크플로 만들기</Link></div>}
      </div> : <>
      <div className="wk-filters">
        <div className="wk-tabs"><button aria-pressed={!saved} onClick={()=>{setSaved(false);setLimit(12)}}>전체 업무 <span>{full.length}</span></button>
          <button aria-pressed={saved} onClick={()=>{setSaved(true);setLimit(12)}}><AppIcon name="star" size={15}/>즐겨찾기 <span>{full.filter(f=>pinned.has(f.id)).length}</span></button></div>
        {!!tree.size && <div className="wk-select"><AppIcon name="folder" size={16}/><select aria-label="업무 폴더" value={folder} onChange={e=>{setFolder(e.target.value);setLimit(12)}}>
          <option value="">전체 폴더</option>{Array.from(tree).map(([id,f])=><option key={id} value={id}>{f.label} ({counts.get(id)||0})</option>)}
        </select></div>}
      </div>
      {(last.isError || folders.isError) && <p role="alert">{last.isError?'지난 결과':'폴더'}를 불러오지 못했습니다. <button className="wk-link" onClick={()=>void (last.isError?last:folders).refetch()}>다시 시도</button></p>}
      <div className="wk-list">{rows.length===0 ? <div className="wk-empty"><b>조건에 맞는 업무가 없습니다.</b>
        <button className="wk-btn" onClick={reset}>전체 업무 보기</button></div> :
        rows.slice(0,limit).map(f=>{
          const prev=states.get(f.id)
          const name=titleOf(f)
          const needs=!!f.inputCount
          return <article className="wk-row" data-task={f.id} key={f.id}>
            <button type="button" className="wk-icon wk-star" aria-label={name+' 즐겨찾기'} aria-pressed={pinned.has(f.id)} onClick={()=>star(f.id)}><AppIcon name="star" size={17}/></button>
            <span className={'wk-glyph'+(needs?' form':'')}><AppIcon name={needs?'file':'flow'} size={21}/></span>
            <Link className="wk-name" to={at('/task/'+f.id,current)}><strong>{name}</strong>
            <small>{tree.get(f.folderId||'')?.label || '기본 폴더'}{f.inputCount?' · 입력 '+f.inputCount+'개':''}</small></Link>
            {prev?<Link className="wk-last" aria-label={name+' '+statusNames[prev.status]+' 결과'} to={at('/result/'+prev.id,current)}>
              <span className={'wk-status '+prev.status}>{statusNames[prev.status]}</span><small>{relTime(prev.startedAt)}</small></Link>
              : <span className="wk-last"><small>{last.isPending?'조회 중':last.isError?'확인 필요':'실행 전'}</small></span>}
            {can && !needs?<button className="wk-btn primary" disabled={!!launch.pending}
              aria-busy={launch.pending===f.id} aria-label={name+' 실행'} onClick={()=>{remember();void launch.start(f)}}>
              <AppIcon name="play" size={15}/>{launch.pending===f.id?'준비 중':'실행'}</button> :
              <Link aria-label={name+' 열기'} className="wk-btn" to={at('/task/'+f.id,current)}>열기<AppIcon name="arrowRight" size={15}/></Link>}
          </article>
        })}
      </div>
      {rows.length>limit && <button className="wk-btn wk-more" onClick={()=>setLimit(limit+20)}>업무 더 보기 · {rows.length-limit}개 남음</button>}
      </>}
    {launch.views}
  </>
}

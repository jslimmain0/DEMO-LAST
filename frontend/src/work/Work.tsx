import { useLayoutEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { useWorkspace } from '../app/WorkspaceContext'
import { AppIcon } from '../components/AppIcon'
import { EnvSwitcher } from '../components/EnvSwitcher'
import { SettingsDialog } from '../components/SettingsDialog'
import { toggleTheme, getTheme } from '../design/theme'
import { catalogReturnLink } from '../lib/catalogNavigation'
import { at, spaceName } from './model'
import { Activity, Result, Task } from './Views'
import './work.css'

export function Work() {
  const scope = useWorkspace()
  const {current, workspaces, connected, select, loading, refresh} = scope
  const {desktop}=useAuth()
  const {pathname,key,state}=useLocation()
  const listing = catalogReturnLink(state,'flows',scope)
  const [settings,setSettings]=useState(false)
  const [theme,setTheme]=useState(getTheme)
  const isHistory=pathname==='/activity'
  const allowed=workspaces.some(w=>w.id===current.id && w.origin===current.origin)
  useLayoutEffect(()=>{window.scrollTo(0,0)},[key])
  return <div className={isHistory ? 'wk' : 'wk wk-shared'}>
    <a className="wk-skip" href="#main">본문 바로가기</a>
    <header className="wk-top"><div className="wk-bar">
      <Link {...listing} className="wk-brand"><span><AppIcon name="flow" size={21}/></span>FlowLink</Link>
      <div className="wk-ws"><AppIcon name={current.origin==='local'?'monitor':'workspace'} size={16}/>
        <select aria-label="워크스페이스" value={current.origin+':'+current.id} onChange={e=>{
          const w=workspaces.find(s=>s.origin+':'+s.id===e.target.value); if(w) select(w.id,w.origin)
        }}>{workspaces.map(w=><option key={w.origin+w.id} value={w.origin+':'+w.id}>{spaceName(w)}{w.myRole==='VIEWER'?' · 조회':''}</option>)}</select>
      </div>
      <nav aria-label="공유 링크">
        <Link {...listing}>제작실</Link>
        <Link to={at('/activity',current)} aria-current={isHistory?'page':undefined}>실행 기록</Link>
      </nav>
      <div className="wk-tools">
        {!pathname.startsWith('/result/') && <EnvSwitcher compact/>}
        {!connected && desktop && <button type="button" className="wk-link" onClick={()=>setSettings(true)}>서버 연결</button>}
        <button type="button" className="wk-icon" aria-label={theme==='light'?'다크 모드':'라이트 모드'} onClick={()=>setTheme(toggleTheme())}><AppIcon name={theme==='light'?'moon':'sun'} size={17}/></button>
        <button type="button" className="wk-icon" aria-label="설정" onClick={()=>setSettings(true)}><AppIcon name="settings" size={17}/></button>
      </div>
    </div></header>
    <main id="main" key={key} className="wk-main">
      {loading ? <p role="status">불러오는 중…</p> : !allowed ? <div className="wk-empty">
        <b>워크스페이스를 열 수 없습니다.</b><button className="wk-btn" onClick={refresh}>다시 확인</button></div>
        : pathname.startsWith('/task/') ? <Task/> : pathname.startsWith('/result/') ? <Result/> : <Activity/>}
    </main>
    {settings && <SettingsDialog initialTab="connection" onClose={()=>setSettings(false)} />}
  </div>
}

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { FlowDetail, GraphNode, MockFleetServer } from '../api/types'
import { useWorkspace } from '../app/WorkspaceContext'
import { useAuth } from '../auth/AuthContext'
import { nodeAgent } from '../components/AgentSettings'
import { AppIcon } from '../components/AppIcon'
import { Modal } from '../components/Modal'
import { apiErrorMessage } from '../lib/apiError'
import { useEditorStore } from '../store/editorStore'
import { useTargetFolders } from './targetFolders'
import { canStartMock, checkedMock, checkMockDetail, mockChoices, fixedRoute, mockPatch } from './mockTarget'
import './node-mock-target.css'

type Props = { node: GraphNode; disabled: boolean; update: (patch: Partial<GraphNode>) => void }

export function NodeMockTarget(props: Props) {
  const [open, setOpen] = useState(false)
  const {node, disabled} = props
  if (disabled || (node.type === 'http' && node.reqMode === 'client')) return null
  return <>
    <button type="button" className="fl-target-link" onClick={()=>setOpen(true)}>
      <AppIcon name="folder" size={14}/>{node.agentMock ? 'Mock 변경' : 'Mock 연결'}
    </button>
    {open && createPortal(<ChooseMock {...props} close={()=>setOpen(false)}/>, document.body)}
  </>
}

// 노드가 실행될 공간의 목록만 제시한다. 연결 화면을 열었을 때만 조회한다.
export function ChooseMock({node, update, close, creating, disabled}: Props & {close:()=>void; creating?:boolean}) {
  const scope = useWorkspace()
  const {desktop, me} = useAuth()
  const {id} = useParams()
  const local = scope.workspaces.find(w=>w.origin === 'local')
  const agent = nodeAgent(node, scope.current.origin)
  const workspace = agent === 'local' ? local?.id :
    node.agentWorkspaceId || (scope.current.origin === 'server' ? scope.current.id : 'public')
  const available = (agent === 'local' ? !!desktop : scope.connected) && !!workspace
  const destination = scope.workspaces.find(w=>w.origin===agent && w.id===workspace)
  const api = scope.agentApi(agent, workspace)
  const owner = scope.current.origin === agent && scope.current.id === workspace
  const qc = useQueryClient()
  const flow = qc.getQueryData<FlowDetail>(['flow', id])
  const [folder,setFolder] = useState('')
  const [search,setSearch] = useState('')
  const [expanded,expand] = useState('')
  const [route,setRoute] = useState('')
  const [error,setError] = useState('')
  const [busy,setBusy] = useState('')
  const pending = useRef(false)
  const live = useRef(true)
  const context = JSON.stringify([scope.scopeKey, scope.remoteKey, me?.username, id, node.id, node.type,
    node.reqMode, node.agentMock, node.path, node.method, agent, workspace, destination?.myRole, available, disabled])
  const [openedFor] = useState(context)
  useEffect(()=>{
    live.current = openedFor === context
    return ()=>{ live.current = false }
  },[context,openedFor])
  useEffect(()=>{ if (openedFor !== context) close() },[context,openedFor,close])
  const dismiss = () => { live.current = false; close() }
  const selectMock = (key:string) => { expand(key); setRoute(''); setError('') }

  const fleetKey = ['mock-fleet',agent,agent==='server' ? scope.remoteKey : workspace]
  const fleet = useQuery({queryKey:fleetKey, staleTime:5000, refetchOnWindowFocus:true,
    queryFn:scope.agentApi(agent, agent === 'server' ? 'public' : workspace).mocksApi.fleet, enabled:available, retry:false})
  const folders = useTargetFolders(agent, available ? workspace : undefined)
  const space = fleet.data?.workspaces.find(w=>w.id===workspace)
  const choices = mockChoices(fleet.data?.servers ?? [],workspace ?? '',node.type,folders.data,
    owner ? flow?.folderId : undefined,folder,search)
  const current = choices.find(item=>item.mock.id===expanded)?.mock
  const routes = useQuery({queryKey:['mock-target-routes',agent,scope.remoteKey,workspace,current?.id,current?.currentVersion],
    queryFn:async ()=>{
      const detail = await api.mocksApi.get(current!.id)
      checkMockDetail(detail,current!,agent)
      return detail.spec.routes?.map(item=>(item.method || 'ANY').toUpperCase()+' '+(item.path || '/')) ?? []
    }, enabled:available && !!current, retry:false, gcTime:0})

  const tcp = node.type === 'tcp'
  const hasPath = !tcp && !!node.path?.trim()
  const savedRoute = hasPath ? (node.method ?? 'GET') + ' ' + node.path : undefined
  const replacing = tcp ? node.tcpHost || node.tcpPort || node.tcpPortEnvKey : node.baseUrl || node.baseUrlBound
  // 호출부의 disabled는 흐름 편집 권한이다. Mock은 다른 공간에 있을 수 있다.
  const canStart = (mock:MockFleetServer, source = fleet.data) => !disabled && destination?.myRole !== 'VIEWER' &&
    canStartMock(mock,agent,source?.workspaces.find(w=>w.id===workspace)?.myRole) &&
    (tcp ? !!mock.tcpPort && mock.tcpEnabled !== false : node.type==='http' && node.reqMode!=='client')
  const refresh = () => {
    selectMock('')
    void fleet.refetch()
    void folders.refetch()
  }

  // 라우트가 다시 그려지기 전에도 바뀐 편집기에 이전 응답을 적용하지 않는다.
  const checkEditor = () => {
    const editor = useEditorStore.getState()
    if (editor.readOnly || editor.flowId !== id || !creating && (editor.selectedId !== node.id ||
        !editor.nodes.some(item=>item.id===node.id && Object.is(item.data,node)))) {
      throw new Error('편집 중인 단계가 바뀌었습니다. 다시 선택하세요.')
    }
  }
  const reload = async () => {
    const result = await fleet.refetch({throwOnError:true})
    if (!result.data || result.isError) throw new Error('Mock 상태를 확인하지 못했습니다.')
    return result.data
  }
  const startMock = async (mock:MockFleetServer) => {
    const detail = await api.mocksApi.get(mock.id)
    if (!live.current) return
    checkEditor()
    checkMockDetail(detail,mock,agent)
    if (tcp && !detail.spec.tcp?.protocolId?.trim()) throw new Error('Mock에서 TCP 프로토콜을 먼저 지정하세요.')
    if (detail.enabled) return
    try {
      const saved = await api.mocksApi.update(mock.id,{enabled:true})
      checkMockDetail(saved,mock,agent)
      if (!saved.enabled || saved.listener && saved.listener.state !== 'LISTENING') {
        throw new Error(saved.listener?.error || 'Mock 수신 상태를 확인하세요.')
      }
    } catch (e) {
      if (live.current) void fleet.refetch()
      throw e
    } finally {
      for (const key of ['mock-servers','mock-explorer','delivery']) void qc.invalidateQueries({queryKey:[key]})
      void qc.invalidateQueries({queryKey:['mock-server',mock.id]})
      void qc.invalidateQueries({queryKey:fleetKey,refetchType:'none'})
    }
  }

  // 켜기는 별도 버튼에서만 요청한다. 연결 도중 닫거나 실행 대상이 바뀌면 노드에 반영하지 않는다.
  const connect = async (selected:MockFleetServer, label?:string, start = false) => {
    if (pending.current || !live.current || !available || !workspace || disabled || start && !canStart(selected)) return
    pending.current = true
    setBusy(selected.id)
    setError('')
    try {
      let mock = selected
      if (start || fleet.isFetching || fleet.isStale) {
        const fresh = await reload()
        if (!live.current) return
        mock = checkedMock(fresh,selected)
        if (start && !mock.enabled) {
          if (!canStart(mock,fresh)) throw new Error('Mock을 켤 권한과 상태를 확인하세요.')
          await startMock(mock)
          if (!live.current) return
          mock = checkedMock(await reload(),selected)
          if (!live.current) return
        }
      }
      checkEditor()
      const patch = mockPatch(node,agent,workspace,mock,label && label!==savedRoute && fixedRoute(label) ? label : undefined)
      if (!patch) throw new Error(mock.listenError || '연결할 수 없습니다. 실행 위치와 Mock 상태를 확인하세요.')
      update(creating ? {...patch, name:mock.name} : patch)
      dismiss()
    } catch (e) {
      if (live.current) setError(apiErrorMessage(e,'Mock 연결에 실패했습니다.'))
    } finally {
      if (live.current) { pending.current = false; setBusy('') }
    }
  }

  const params = new URLSearchParams({space:agent+':'+workspace})
  if (agent==='server' && workspace) params.set('serverSpace',workspace)
  return <Modal ariaLabel="Mock 연결" onClose={dismiss} width={560} card={{padding:22}}>
    <div className="fl-target-picker" onKeyDown={e=>{ if (e.key === 'Enter') e.stopPropagation() }}>
      <header>
        <h2>Mock 연결</h2>
        <span>{agent==='local' ? '내 PC' : '서버 · '+(space?.name ?? workspace)} · {tcp?'TCP':'HTTP'}</span>
        {available && <button type="button" aria-label="Mock 목록 새로고침" title="목록 새로고침"
          disabled={!!busy || fleet.isFetching} onClick={refresh}><AppIcon name="refresh" size={16}/></button>}
        <button type="button" aria-label="닫기" onClick={dismiss}><AppIcon name="close" size={16}/></button>
      </header>
      <div className="fl-target-search">
        <select aria-label="연결할 Mock 폴더" value={folder} disabled={!!busy} onChange={e=>{setFolder(e.target.value);selectMock('')}}>
          <option value="">전체 폴더</option><option value="none">미분류</option>
          {Array.from(folders.data ?? [],([id,path])=><option value={id} key={id}>{path.label}</option>)}
        </select>
        <input type="search" autoFocus aria-label="연결할 Mock 검색" placeholder="이름, 주소, 폴더 검색" value={search}
          disabled={!!busy} onChange={e=>{setSearch(e.target.value);selectMock('')}}/>
      </div>
      {!!replacing && !node.agentMock && <small>{tcp?'기존 호스트와 포트를 교체합니다.':'기본 주소를 교체합니다. 헤더와 본문은 유지됩니다.'}</small>}
      {available && agent==='server' && choices.some(({mock})=>canStart(mock)) &&
        <small className="fl-target-notice">‘켜고 연결’을 누르면 공유 서버에서 Mock이 켜집니다.</small>}
      {error && <span role="alert">{error}</span>}
      {folders.isError && <button type="button" onClick={()=>void folders.refetch()}>폴더 다시 불러오기</button>}
      <div className="fl-target-list" aria-busy={!!busy}>
        {!available ? <p role="status">{agent==='local'?'PC 앱에서 열거나 실행 위치를 서버로 바꿔 주세요.':'먼저 서버에 연결해 주세요.'}</p>
          : fleet.isError ? <p role="alert">{apiErrorMessage(fleet.error)} <button type="button" onClick={refresh}>다시 시도</button></p>
          : fleet.isPending ? <p role="status">Mock 확인 중…</p>
          : !choices.length ? <p role="status">{search||folder ? '일치하는 Mock이 없습니다.' : '이 공간에 '+(tcp?'TCP':'HTTP')+' Mock이 없습니다.'}</p>
          : choices.map(({mock,path,same})=>{
            const off = !mock.enabled
            const ready = !!workspace && !!mockPatch(node,agent,workspace,mock)
            const start = canStart(mock)
            const first = mock.routeLabels?.[0]
            const quick = !tcp && (!hasPath || savedRoute===first) && mock.routeCount === 1 && first && fixedRoute(first) ? first : undefined
            const more = !tcp && !quick && mock.routeCount > 0
            const pickRoute = more && (start || ready && (creating || !hasPath))
            const chosen = current?.id === mock.id
            const toggle = ()=>selectMock(chosen?'':mock.id)
            const enable = (label?:string) => <button type="button" className="fl-target-start"
              aria-label={mock.name+' 켜고 연결'} aria-description={agent==='server'?'공유 서버에서 Mock을 켭니다.':undefined} disabled={!!busy || more && !label}
              onClick={()=>{if (!more || label) return connect(mock,label,true)}}>{busy===mock.id?'확인 중…':'켜고 연결'}</button>
            const description = <>
              <small><AppIcon name="folder" size={13}/>{path}{same && <b>같은 폴더</b>}</small>
              <strong>{mock.name} {node.agentMock===mock.slug && <b>연결됨</b>}</strong>
              <code>{mock.slug}{mock.tcpPort ? ' · TCP '+mock.tcpPort : ''}</code>
              {quick && <code className="fl-target-route">{quick}</code>}
              {pickRoute && <small>{mock.routeCount}개 경로 · 경로 선택 <AppIcon name="chevronDown" size={14}/></small>}
              {!more && ready && <span className="fl-target-go"><AppIcon name="arrowRight" size={16}/></span>}
            </>
            return <div className="fl-target-item" key={mock.id}>
              <div className="fl-target-main">
                {ready || pickRoute ? <button type="button" className="fl-target-connect" disabled={!!busy || disabled}
                  aria-label={mock.name+(pickRoute?' 경로 선택':' 연결')}
                  aria-description={[path,mock.slug,quick].filter(Boolean).join(' · ')}
                  aria-expanded={pickRoute ? chosen : undefined} onClick={()=>pickRoute ? toggle() : connect(mock,quick)}>
                  {description}
                </button> : <div className="fl-target-connect">{description}</div>}
                {!ready ? <div className="fl-target-state">
                  <small>{off?'꺼짐':'수신 중지'}</small>
                  {start && !more && enable(quick)}
                  {off && (mock.myRole==='VIEWER' || destination?.myRole==='VIEWER' || space?.myRole==='VIEWER') && <small>읽기 전용</small>}
                  {!start && tcp && !mock.tcpPort && <small>포트 미설정</small>}
                </div> : more && !pickRoute &&
                  <button type="button" className="fl-target-link" aria-expanded={chosen} disabled={!!busy}
                    onClick={toggle}>경로 선택 <AppIcon name="chevronDown" size={14}/></button>}
              </div>
              {chosen && more && (start || ready) && <div className="fl-target-routes">
                {routes.isPending ? <small>경로 확인 중…</small> : routes.isError ?
                  <button type="button" onClick={()=>void routes.refetch()}>경로 다시 불러오기</button>
                  : start ? <div className="fl-target-choice">
                    <select aria-label={mock.name+' 연결할 경로'} disabled={!!busy} value={route} onChange={e=>{setRoute(e.target.value);setError('')}}>
                      <option value="">경로 선택</option>
                      {hasPath && <option value="keep">현재 메서드와 경로 유지</option>}
                      {routes.data?.filter(label=>label!==savedRoute).map((label,i)=><option key={i} value={label}>{label}{fixedRoute(label)?'':' · 주소만 연결'}</option>)}
                    </select>
                    {enable(route==='keep' || routes.data?.includes(route) ? route : '')}
                  </div> : routes.data?.map((label,i)=>
                    <button type="button" key={i} disabled={!!busy} onClick={()=>connect(mock,label)}>
                      <code>{label}</code>{!fixedRoute(label) && <small>주소만 연결 · 경로 직접 입력</small>}
                    </button>)}
              </div>}
            </div>
          })}
      </div>
      {available && <footer>
        <small>{hasPath ? '켜진 Mock 이름을 누르면 메서드와 경로를 유지합니다.' : '목록을 변경했다면 새로고침하세요.'}</small>
        <Link to={'/mocks?'+params} target="_blank" rel="noreferrer">Mock 관리 <AppIcon name="external" size={14}/></Link>
      </footer>}
    </div>
  </Modal>
}

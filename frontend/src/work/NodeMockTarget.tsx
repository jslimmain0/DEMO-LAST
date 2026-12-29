import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { FlowDetail, GraphNode, MockFleetServer } from '../api/types'
import { useWorkspace } from '../app/WorkspaceContext'
import { useAuth } from '../auth/AuthContext'
import { nodeAgent } from '../components/AgentSettings'
import { AppIcon } from '../components/AppIcon'
import { Modal } from '../components/Modal'
import { apiErrorMessage } from '../lib/apiError'
import { useTargetFolders } from './targetFolders'
import { mockChoices, fixedRoute, mockPatch } from './mockTarget'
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
    {open && createPortal(<ChooseMock key={node.id} {...props} close={()=>setOpen(false)}/>, document.body)}
  </>
}

// 노드가 실행될 공간의 목록만 제시한다. 연결 화면을 열었을 때만 조회한다.
export function ChooseMock({node, update, close, creating}: Props & {close:()=>void; creating?:boolean}) {
  const scope = useWorkspace()
  const {desktop} = useAuth()
  const {id} = useParams()
  const local = scope.workspaces.find(w=>w.origin === 'local')
  const agent = nodeAgent(node, scope.current.origin)
  const workspace = agent === 'local' ? local?.id :
    node.agentWorkspaceId || (scope.current.origin === 'server' ? scope.current.id : 'public')
  const available = (agent === 'local' ? !!desktop : scope.connected) && !!workspace
  const api = scope.agentApi(agent, workspace)
  const owner = scope.current.origin === agent && scope.current.id === workspace
  const flow = useQueryClient().getQueryData<FlowDetail>(['flow', id])
  const [folder,setFolder] = useState('')
  const [search,setSearch] = useState('')
  const [expanded,expand] = useState('')
  const [error,setError] = useState('')
  const fleet = useQuery({queryKey:['mock-fleet',agent,agent==='server' ? scope.remoteKey : workspace],
    queryFn:scope.agentApi(agent, agent === 'server' ? 'public' : workspace).mocksApi.fleet, enabled:available, retry:false})
  const folders = useTargetFolders(agent, available ? workspace : undefined)
  const space = fleet.data?.workspaces.find(w=>w.id===workspace)
  const choices = mockChoices(fleet.data?.servers ?? [],workspace ?? '',node.type,folders.data,
    owner ? flow?.folderId : undefined,folder,search)
  const current = choices.find(item=>item.mock.id===expanded)?.mock
  const routes = useQuery({queryKey:['mock-target-routes',agent,scope.remoteKey,workspace,current?.id,current?.currentVersion],
    queryFn:()=>api.mocksApi.get(current!.id).then(detail=>detail.spec.routes?.map(item=>item.method+' '+item.path) ?? []),
    enabled:available && !!current, retry:false, gcTime:0})
  const connect = (mock:MockFleetServer, route?:string) => {
    const patch = workspace && available && mockPatch(node,agent,workspace,mock,route)
    if (!patch) return setError('연결할 수 없습니다. 실행 위치와 Mock 상태를 확인하세요.')
    update(creating ? {...patch, name:mock.name} : patch)
    close()
  }
  const tcp = node.type === 'tcp'
  const replacing = tcp ? node.tcpHost || node.tcpPort || node.tcpPortEnvKey : node.baseUrl || node.baseUrlBound
  return <Modal ariaLabel="Mock 연결" onClose={close} width={560} card={{padding:22}}>
    <div className="fl-target-picker" onKeyDown={e=>{ if (e.key === 'Enter') e.stopPropagation() }}>
      <header>
        <h2>Mock 연결</h2>
        <span>{agent==='local' ? '내 PC' : '서버 · '+(space?.name ?? workspace)} · {tcp?'TCP':'HTTP'}</span>
        <button type="button" aria-label="닫기" onClick={close}><AppIcon name="close" size={16}/></button>
      </header>
      <div className="fl-target-search">
        <select aria-label="연결할 Mock 폴더" value={folder} onChange={e=>{setFolder(e.target.value);expand('')}}>
          <option value="">전체 폴더</option><option value="none">미분류</option>
          {Array.from(folders.data ?? [],([id,path])=><option value={id} key={id}>{path.label}</option>)}
        </select>
        <input type="search" autoFocus aria-label="연결할 Mock 검색" placeholder="이름, 주소, 폴더 검색" value={search}
          onChange={e=>setSearch(e.target.value)}/>
      </div>
      {!!replacing && !node.agentMock && <small>{tcp?'기존 호스트와 포트를 교체합니다.':'기본 주소를 교체합니다. 헤더와 본문은 유지됩니다.'}</small>}
      {error && <span role="alert">{error}</span>}
      {folders.isError && <button type="button" onClick={()=>void folders.refetch()}>폴더 다시 불러오기</button>}
      <div className="fl-target-list">
        {!available ? <p role="status">{agent==='local'?'PC 앱에서 열거나 실행 위치를 서버로 바꿔 주세요.':'먼저 서버에 연결해 주세요.'}</p>
          : fleet.isError ? <p role="alert">{apiErrorMessage(fleet.error)} <button type="button" onClick={()=>void fleet.refetch()}>다시 시도</button></p>
          : fleet.isPending ? <p role="status">Mock 확인 중…</p>
          : !choices.length ? <p role="status">{search||folder ? '일치하는 Mock이 없습니다.' : '이 공간의 Mock 메뉴에서 '+(tcp?'TCP':'HTTP')+' Mock을 먼저 만들어 주세요.'}</p>
          : choices.map(({mock,path,same})=>{
            const off = !mock.enabled || (tcp && (!mock.listening || !mock.tcpPort))
            const first = mock.routeLabels?.[0]
            const quick = !tcp && !node.path?.trim() && mock.routeCount === 1 && first && fixedRoute(first) ? first : undefined
            const chosen = current?.id === mock.id
            const more = !tcp && !quick && mock.routeCount > 0
            const pickRoute = creating && more
            return <div className="fl-target-item" key={mock.id}>
              <div className="fl-target-main">
                <button type="button" className="fl-target-connect" disabled={off} aria-label={mock.name+(pickRoute?' 경로 선택':' 연결')} aria-description={[path,mock.slug,quick].filter(Boolean).join(' · ')}
                  aria-expanded={pickRoute ? chosen : undefined} onClick={()=>pickRoute ? expand(chosen?'':mock.id) : connect(mock,quick)}>
                  <small><AppIcon name="folder" size={13}/>{path}{same && <b>같은 폴더</b>}</small>
                  <strong>{mock.name} {node.agentMock===mock.slug && <b>연결됨</b>}</strong>
                  <code>{mock.slug}{tcp && mock.tcpPort ? ' · '+mock.tcpPort : ''}</code>
                  {quick && <code className="fl-target-route">{quick}</code>}
                  {pickRoute && !off && <small>{mock.routeCount}개 경로 <AppIcon name="chevronDown" size={14}/></small>}
                  {!more && !off && <span className="fl-target-go"><AppIcon name="arrowRight" size={16}/></span>}
                </button>
                {off ? <small>{mock.enabled?'수신 중지':'꺼짐'}</small> :
                  more && !pickRoute
                    ? <button type="button" className="fl-target-link" aria-expanded={chosen}
                        onClick={()=>expand(chosen?'':mock.id)}>경로 선택 <AppIcon name="chevronDown" size={14}/></button>
                    : null}
              </div>
              {chosen && <div className="fl-target-routes">
                {routes.isPending ? <small>경로 확인 중…</small> : routes.isError ?
                  <button type="button" onClick={()=>void routes.refetch()}>경로 다시 불러오기</button>
                  : routes.data?.map((label,i)=>
                    <button type="button" key={i} onClick={()=>connect(mock,fixedRoute(label)?label:undefined)}>
                      <code>{label}</code>{!fixedRoute(label) && <small>주소만 연결 · 경로 직접 입력</small>}
                    </button>)}
              </div>}
            </div>
          })}
      </div>
      {!tcp && !!node.path?.trim() && <small>Mock 이름을 누르면 지금 쓰는 메서드와 경로를 유지합니다.</small>}
    </div>
  </Modal>
}

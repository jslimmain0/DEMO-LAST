import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type Context, type ReactNode } from 'react'
import { hashKey, QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate } from 'react-router-dom'
import { createApi, localApi, serverApi, type WorkspaceApi, type WorkspaceView } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import { desktopApi } from '../auth/desktop'
import { initialWorkspace, workspaceLocation } from './routePaths'

export type WorkspaceOrigin = 'local' | 'server'
export interface WorkspaceRef extends WorkspaceView { origin: WorkspaceOrigin }
interface Scope {
  readonly desktop: boolean
  current: WorkspaceRef
  workspaces: WorkspaceRef[]
  api: WorkspaceApi
  scopeKey: string
  remoteKey: string
  resourceIdentity?: { serverUrl: string; login: string | null }
  connected: boolean
  login: string | null
  localStatus: 'checking' | 'ready' | 'unavailable'
  connectionStatus: 'checking' | 'error' | 'unconfigured' | 'signedOut' | 'connected'
  remoteError: boolean
  loading: boolean
  remoteLoading: boolean
  select: (id: string, origin?: WorkspaceOrigin) => void
  refresh: () => void
  agentApi: (origin: WorkspaceOrigin, workspaceId?: string) => WorkspaceApi
}
// 개발 갱신 중 이전 화면과 새 Provider가 서로 다른 context를 읽지 않게 유지한다.
const hotState = import.meta.hot?.data as { workspaceContext?: Context<Scope | null> } | undefined
const WorkspaceContext = hotState?.workspaceContext ?? createContext<Scope | null>(null)
if (hotState) hotState.workspaceContext = WorkspaceContext
const storageKey = 'fl:workspace:selection'
const unavailable = async (): Promise<never> => { throw new Error('내 PC 환경은 Windows 앱에서 사용할 수 있습니다.') }
const unavailableEnvironments: WorkspaceApi['environmentsApi'] = {
  list: unavailable, put: unavailable, rename: unavailable, remove: unavailable,
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const auth = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const desktop = !!auth.desktop
  const connection = useQuery({ queryKey: ['desktop', 'connection'], queryFn: desktopApi.connection, enabled: desktop, refetchInterval: 3000 })
  const session = desktop ? connection.data ?? auth.desktop : undefined
  const connected = !desktop || (!connection.isError && !!session?.connected)
  const serverUrl = session?.serverUrl ?? window.location.origin
  const login = (desktop ? session?.login : auth.me?.username) ?? null
  const account = `${serverUrl}:${login ?? ''}`
  const remoteKey = `${account}:${connected}`
  const local = useMemo(() => createApi(localApi), [])
  const remote = useMemo(() => createApi(desktop ? serverApi : localApi, 'public', serverUrl, desktop ? login : null), [desktop, serverUrl, login])
  const localSpaces = useQuery({ queryKey: ['workspace-catalog', 'local'], queryFn: local.workspacesApi.list, enabled: desktop })
  const remoteSpaces = useQuery({ queryKey: ['workspace-catalog', 'server', serverUrl, login, connected], queryFn: remote.workspacesApi.list, enabled: connected, refetchInterval: 15000, retry: false })
  const workspaces = useMemo<WorkspaceRef[]>(() => [
    ...(desktop ? (localSpaces.data ?? []).map(w => ({ ...w, origin: 'local' as const })) : []),
    ...(connected ? (remoteSpaces.data ?? []).map(w => ({ ...w, origin: 'server' as const })) : []),
  ], [desktop, connected, localSpaces.data, remoteSpaces.data])
  const [selection, setSelection] = useState<{ id: string; origin: WorkspaceOrigin }>(() => {
    let saved: unknown = null
    try { saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') } catch { /* private mode */ }
    // 연결이 끊긴 채 홈을 열 때만 이전 서버 선택을 무시한다. 명시한 공간과 작업 링크는 유지한다.
    const offlineHome = desktop && !connected && ['/', '/overview', '/flows'].includes(location.pathname)
    return initialWorkspace(location.search, desktop, offlineHome ? null : saved)
  })
  const fallback: WorkspaceRef = { id: desktop ? 'local' : 'public', name: desktop ? '개인 공간' : '공용', kind: desktop ? 'PERSONAL' : 'PUBLIC', myRole: 'OWNER', canManage: true, origin: desktop ? 'local' : 'server' }
  const urlSpace = new URLSearchParams(location.search).get('space')?.match(/^(local|server):(.+)$/)
  const chosen = urlSpace ? { origin: urlSpace[1] as WorkspaceOrigin, id: urlSpace[2] } : selection
  // 브라우저에서는 이전 PC 링크와 저장된 PC 선택 모두 첫 렌더부터 서버 공용 공간을 사용한다.
  const requested = !desktop && chosen.origin === 'local' ? { origin: 'server' as const, id: 'public' } : chosen
  const localDefault = workspaces.find(w => w.origin === 'local' && w.kind === 'PERSONAL')
  const current = workspaces.find(w => w.id === requested.id && w.origin === requested.origin)
    ?? (requested.origin === 'local' && requested.id === 'local' ? localDefault : undefined)
    ?? { ...fallback, id: requested.id, origin: requested.origin, name: requested.origin === 'local' ? '개인 공간' : requested.id === 'public' ? '공용' : '워크스페이스 확인 중', myRole: 'VIEWER', canManage: false }
  const scopeKey = `${current.origin}:${current.origin === 'server' ? account : 'pc'}:${current.id}`
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const legacyRuntime = params.has('runtime')
    params.delete('runtime')
    const space = `${current.origin}:${current.id}`
    if (current.origin !== selection.origin || current.id !== selection.id) {
      const committed = { origin: current.origin, id: current.id }
      setSelection(committed)
      try { localStorage.setItem(storageKey, JSON.stringify(committed)) } catch { /* private mode */ }
    }
    if (params.get('space') !== space || legacyRuntime || workspaceLocation(location.pathname, '').pathname !== location.pathname) {
      params.set('space', space)
      navigate(workspaceLocation(location.pathname, params.toString(), location.hash), { replace: true, state: location.state })
    }
  }, [current.origin, current.id, location.pathname, location.search, location.hash, location.state, navigate, selection.origin, selection.id])
  // 로그인·서버 주소 변경은 내 PC 자원의 API 객체와 환경 초안을 바꾸지 않는다.
  const currentTransport = desktop && current.origin === 'server' ? serverApi : localApi
  const currentResourceBase = current.origin === 'server' ? serverUrl : undefined
  const currentLogin = desktop && current.origin === 'server' ? login : null
  const ownedApi = useMemo(() => createApi(currentTransport, current.id, currentResourceBase, currentLogin, !!desktop && current.origin === 'local'), [currentTransport, current.id, currentResourceBase, currentLogin, desktop, current.origin])
  const api = useMemo(() => ({
    ...ownedApi,
    secretsApi: remote.secretsApi,
    protocolsApi: remote.protocolsApi,
    pluginsApi: remote.pluginsApi,
    transformsApi: remote.transformsApi,
    codecsApi: remote.codecsApi,
  }), [ownedApi, remote])
  // Each workspace owns a cache. Old async responses and invalidations cannot reach a newly selected workspace.
  const centralIdentity = useRef(remoteKey)
  centralIdentity.current = remoteKey
  const queryClient = useMemo(() => new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1, queryKeyHashFn: key => hashKey([scopeKey, ...(/^(secret|protocol|plugin|transform|codec)/.test(String(key[0])) ? [centralIdentity.current] : []), ...key]) } } }), [scopeKey])
  const select = (id: string, origin?: WorkspaceOrigin) => {
    const target = workspaces.find(w => w.id === id && (!origin || w.origin === origin))
    const next = { id, origin: target?.origin ?? origin ?? current.origin }
    const section = location.pathname.split('/')[1]
    const destination = ['overview', 'task', 'result', 'activity'].includes(section) ? 'overview' : ['flows', 'mocks', 'protocols', 'plugins', 'executions', 'resources'].includes(section) ? section : 'flows'
    navigate(`/${destination}?space=${encodeURIComponent(`${next.origin}:${next.id}`)}`)
  }
  const agentApi = useCallback((origin: WorkspaceOrigin, workspaceId?: string) => {
    if (origin === 'local') {
      const pc = createApi(localApi, workspaces.find(w => w.origin === 'local')?.id ?? 'local', undefined, null, !!desktop)
      // 웹에서 PC 노드가 포함된 실행 계획을 열어도 서버에 PC 환경을 요청하지 않는다.
      return desktop ? pc : { ...pc, environmentsApi: unavailableEnvironments }
    }
    return createApi(desktop ? serverApi : localApi, workspaceId ?? (current.origin === 'server' ? current.id : 'public'), serverUrl, desktop ? login : null)
  }, [desktop, workspaces, current.origin, current.id, serverUrl, login])
  const resourceIdentity = desktop && !session?.serverUrl ? undefined : { serverUrl, login }
  // 경로용 기본 공간이나 조회 실패 후 남은 캐시로 사용 가능 여부를 판단하지 않는다.
  const localStatus = localSpaces.isPending ? 'checking' : localSpaces.isSuccess && localDefault ? 'ready' : 'unavailable'
  const connectionStatus = desktop && connection.isPending ? 'checking'
    : desktop && connection.isError ? 'error'
    : desktop && !session?.serverUrl ? 'unconfigured'
    : !connected ? 'signedOut'
    : remoteSpaces.isError ? 'error'
    : desktop && !remoteSpaces.isSuccess ? 'checking' : 'connected'
  const value: Scope = { desktop, localStatus, connectionStatus, current, workspaces, api, scopeKey, remoteKey, resourceIdentity, connected, login, remoteError: remoteSpaces.isError, loading: current.origin === 'local' ? localSpaces.isLoading : remoteSpaces.isLoading, remoteLoading: remoteSpaces.isLoading,
    select, refresh: () => { if (desktop) void localSpaces.refetch(); if (connected) void remoteSpaces.refetch() }, agentApi,
  }
  return <WorkspaceContext.Provider value={value}><QueryClientProvider key={scopeKey} client={queryClient}>{children}</QueryClientProvider></WorkspaceContext.Provider>
}

export function useWorkspace() { const scope = useContext(WorkspaceContext); if (!scope) throw new Error('워크스페이스가 준비되지 않았습니다.'); return scope }
export function useApi() { return useWorkspace().api }
export function useCentralApi() {
  const { agentApi } = useWorkspace()
  const central = useMemo(() => agentApi('server', 'public'), [agentApi])
  return central
}

import { useApi, useWorkspace } from '../app/WorkspaceContext'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { CSSProperties, ReactNode } from 'react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { at, foldersById, folderFlowCounts, folderMockCounts, spaceName } from '../work/model'
import { DeliveryButton } from '../work/Delivery'
import { CollectFolderItems } from '../work/CollectFolderItems'
import { FolderViews } from '../work/FolderViews'
import { continueInput, pausedInputKey, type PausedInput } from '../work/runSession'
import { useLaunch } from '../work/Launch'
import { ImportButton } from '../work/ImportButton'
import { EnvSwitcher } from '../components/EnvSwitcher'
import { useEnvironment } from '../lib/environments'
import { useAgentEnvironmentBindings } from '../lib/useAgentEnvironmentBindings'
import { executeSuite, type SuiteTarget } from '../lib/suiteRun'
import type { LastExecution, FlowSummary, FolderSummary } from '../api/types'

import type { SuiteRunItem } from '../api/client'
import { WorkspaceDialog } from '../components/WorkspaceDialog'
import { ResourceLocationBar } from '../components/ResourceLocationBar'
import { AppShellTier1 } from '../app/AppShell'
import { useAuth, usePermissions } from '../auth/AuthContext'
import { AskDialog } from '../components/AskDialog'
import type { AskSpec } from '../components/AskDialog'
import { FlowGhost } from '../components/MiniFlow'
import { AppIcon } from '../components/AppIcon'
import { useAnchoredPopover } from '../components/useAnchoredPopover'
import { StatusBadge } from '../components/StatusBadge'
import { SuiteRunDialog } from '../components/SuiteRunDialog'
import { toast } from '../components/toast'
import { relTime } from '../lib/format'
import { apiErrorMessage } from '../lib/apiError'
import { byName, catalogPage, workflowResults } from '../lib/catalog'
import { requestLabel } from '../lib/requestLocations'
import { CatalogPagination } from '../components/CatalogPagination'
import { useCatalogNavigation } from '../lib/useCatalogNavigation'
import type { CatalogLink } from '../lib/catalogNavigation'
import './dashboard.css'
import { ui } from '../design/ui'

type Sel = 'all' | 'none' | string // 'all' | 'none' | folderId
type Sort = 'recent' | 'name'
type Layout = 'cards' | 'list'

function readLayout(key: string): Layout {
  try { return localStorage.getItem(key) === 'list' ? 'list' : 'cards' } catch { return 'cards' }
}

export function Dashboard() {
  const { flowsApi, foldersApi, runsApi } = useApi()

  const qc = useQueryClient()
  const navigate = useNavigate()
  const catalog = useCatalogNavigation('flows')
  const scope = useWorkspace()
  const launch = useLaunch((flowId, executionId, browserStep) => {
    const link = catalog.detail(flowId)
    // Browser/form steps keep the existing handoff in the editor. Ordinary runs
    // open on the result, preserving the list, search, filter and folder on return.
    if (browserStep) navigate(link.to + '&execution=' + encodeURIComponent(executionId), { state: link.state })
    else navigate(at('/result/' + encodeURIComponent(executionId), scope.current), {
      state: { ...link.state, from: 'catalog' },
    })
  }, (flowId, executionId) => {
    const link = catalog.detail(flowId)
    const next = executionId ? '&execution=' + encodeURIComponent(executionId) : ''
    navigate(link.to + '&view=run' + next, { state: link.state })
  })
  const { canEdit: canEditGlobal } = usePermissions()
  const { desktop } = useAuth()
  const runtime = { kind: scope.current.origin }
  const wsId = scope.current.id

  // ---- 워크스페이스(폴더 위 최상위 스코프) ----
  const { agentApi } = scope
  const serverAdminApi = useMemo(() => agentApi('server', 'public').adminApi, [agentApi])
  const adminMe = useQuery({ queryKey: ['server-admin', scope.remoteKey], queryFn: serverAdminApi.me, enabled: scope.connected, staleTime: 30_000 })
  const currentWs = scope.current
  const wsRole = currentWs?.myRole ?? 'EDITOR'
  const canEdit = canEditGlobal && wsRole !== 'VIEWER' // VIEWER 롤은 조회만
  const accessLabel = scope.loading ? '권한 확인 중' : !canEdit ? '읽기 전용'
    : currentWs.origin === 'local' ? '개인 공간' : currentWs.kind === 'PUBLIC' ? '공용 편집' : currentWs.canManage ? '팀 관리' : '편집 가능'
  const [wsDialog, setWsDialog] = useState(false)
  // 팀 생성 가능 여부 — 개인 워크스페이스 부재 = 게스트/승인 대기(백엔드 403 대신 옵션 자체를 숨김)
  const canCreateWs = scope.connected && (desktop || runtime.kind === 'server') && adminMe.data?.myStatus === 'APPROVED'

  const flows = useQuery({ queryKey: ['flows', wsId], queryFn: () => flowsApi.list(wsId) })
  const folders = useQuery({ queryKey: ['folders', wsId], queryFn: () => foldersApi.list(wsId) })
  // 최근 실행도 현재 워크스페이스 스코프 — 무스코프 조회가 타 ws 실행을 유출/배지 창을 잠식하던 갭
  const runs = useQuery({ queryKey: ['executions', 'latest', wsId], queryFn: ({signal}) => runsApi.latest(signal) })

  // 현재 위치(홈/폴더)는 URL(?folder=id)이 진실원 — 에디터에서 ←/브라우저 뒤로가기로 돌아와도
  // 보고 있던 폴더가 유지된다. 폴더 이동은 history 를 쌓아 탐색기처럼 뒤로가기로 상위 복귀 가능.
  const [params] = useSearchParams()
  const sel: Sel = params.get('folder') ?? 'all'
  const workspace = useRef<HTMLDivElement>(null)
  const keyboardFolder = useRef<Sel | null>(null)
  useLayoutEffect(() => {
    if (keyboardFolder.current !== sel || !workspace.current || flows.isLoading || folders.isLoading) return
    keyboardFolder.current = null
    const first = workspace.current.querySelector<HTMLElement>('.fl-folder-open, .fl-flow-open')
    ;(first ?? workspace.current.querySelector<HTMLElement>('[data-create-flow]'))?.focus()
  }, [sel, flows.isLoading, folders.isLoading])
  const setSel = (s: Sel, keyboard = false, keepQuery = false) => {
    keyboardFolder.current = keyboard && sel !== s ? s : null
    const next = new URLSearchParams(params)
    if (s === 'all') next.delete('folder'); else next.set('folder', s)
    catalog.update({ page: 1, search: keepQuery ? catalog.view.search : '' }, next.toString(), false)
  }
  // 워크스페이스 전환 — 위치/검색/선택 초기화 + localStorage 지속
  const setWsId = (id: string) => {
    scope.select(id)
    setSelectMode(false)
    setSelectedIds(new Set())
  }
  const search = catalog.view.search
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const focusSearch = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey || e.key !== '/') return
      if (document.querySelector('[role="dialog"], dialog[open]') ||
        (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable],[role="textbox"],[role="combobox"]'))) return
      e.preventDefault()
      searchRef.current?.focus()
      searchRef.current?.select()
    }
    document.addEventListener('keydown', focusSearch)
    return () => document.removeEventListener('keydown', focusSearch)
  }, [])
  const sort = catalog.view.sort as Sort
  const setSearch = (search: string) => catalog.update({ search, page: 1 })
  const setSort = (sort: Sort) => catalog.update({ sort, page: 1 })
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const selectAllRef = useRef<HTMLInputElement>(null)
  // 보기는 사용자 선호이며 검색/페이지/선택 집합과 독립적이다.
  const layoutKey = `fl:flows:layout:${scope.scopeKey}`
  const [layoutPreference, setLayoutPreference] = useState(() => ({ key: layoutKey, value: readLayout(layoutKey) }))
  const layout = layoutPreference.key === layoutKey ? layoutPreference.value : readLayout(layoutKey)
  const setLayout = (value: Layout) => {
    setLayoutPreference({ key: layoutKey, value })
    try { localStorage.setItem(layoutKey, value) } catch { /* 프라이빗 모드 */ }
  }
  const [expandedFolderScope, setExpandedFolderScope] = useState<string | null>(null)

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['flows'] })
    qc.invalidateQueries({ queryKey: ['folders'] })
  }

  // URL 의 folder 가 삭제된/없는 폴더면 홈으로 정리(브레드크럼·필터가 빈 화면이 되는 것 방지)
  useEffect(() => {
    if (folders.data && !folders.isFetching && !folders.isError && isFolderId(sel) && !folders.data.some((f) => f.id === sel)) {
      const next = new URLSearchParams(params)
      next.delete('folder')
      catalog.update({ page: 1 }, next.toString())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folders.data, folders.isFetching, folders.isError, sel])

  const createFlow = useMutation({
    mutationFn: () => flowsApi.create({ name: '새 워크플로', folderId: isFolderId(sel) ? sel : null, workspaceId: wsId === 'public' ? null : wsId }),
    onSuccess: invalidate,
  })
  // 호출별 콜백은 화면이 살아 있을 때만 실행된다. 공간 전환 후 늦은 응답이 현재 화면을 옮기지 않게 한다.
  const newFlow = () => createFlow.mutate(undefined, { onSuccess: flow => { const link = catalog.detail(flow.id); navigate(link.to, { state: link.state }) } })
  const removeFlow = useMutation({ mutationFn: (id: string) => flowsApi.remove(id), onSuccess: invalidate })
  const duplicateFlow = useMutation({
    mutationFn: async (f: FlowSummary) => {
      const detail = await flowsApi.get(f.id)
      const created = await flowsApi.importFlow({ ...detail.graph, name: `${f.name} 복제본`, workspaceId: wsId === 'public' ? undefined : wsId })
      // 폴더 안에서 복제하면 같은 폴더에 복제본이 생긴다(탐색기 규칙)
      if (f.folderId) await flowsApi.move(created.id, f.folderId)
      return created
    },
    onSuccess: invalidate,
  })
  // 같은 공간의 여러 워크플로는 한 번에 모두 옮긴다. 개별 이동은 기존 서버도 지원한다.
  const [collecting, setCollecting] = useState('')
  const collectionKey = JSON.stringify([scope.scopeKey, sel])
  const collectingHere = collecting === collectionKey
  const moveFlow = useMutation({
    mutationFn: ({ ids, folderId }: { ids: string[]; folderId: string | null }) =>
      ids.length === 1 ? flowsApi.move(ids[0], folderId) : foldersApi.assignFlows(ids, folderId),
    onSuccess: () => { invalidate(); void qc.invalidateQueries({ queryKey: ['delivery'] }) },
    onError: error => {
      if (!collectingHere) toast(apiErrorMessage(error, '이동하지 못했습니다. 공간과 편집 권한을 확인하세요.'), 'error')
      invalidate()
    },
  })
  const moveToFolder = (ids: string[], folderId: string | null) => {
    if (!ids.length || moveFlow.isPending || !canEdit || !scopeReady) return
    const destination = folderId ? folderPaths.get(folderId)?.label : '미분류'
    if (!destination) return
    moveFlow.mutate({ ids, folderId }, { onSuccess: () => {
      setCollecting('')
      exitSelect()
      toast('워크플로 ' + ids.length + '개를 ‘' + destination + '’로 옮겼습니다.', 'ok')
    } })
  }
  const moveFolder = useMutation({ mutationFn: (v: { id: string; parentId: string | null }) => foldersApi.move(v.id, v.parentId), onSuccess: invalidate, onError: error => toast(apiErrorMessage(error, '폴더를 이동하지 못했습니다. 접근 권한과 연결 상태를 확인하세요.'), 'error') })
  const createFolder = useMutation({
    mutationFn: (v: { name: string; parentId: string | null }) => foldersApi.create(v.name, v.parentId, wsId),
    onSuccess: folder => {
      // 새 경로로 이동할 때 직전 폴더 목록으로 '없는 폴더' 판정을 내리지 않는다.
      qc.setQueryData<FolderSummary[]>(['folders', wsId], old =>
        !old || old.some(item => item.id === folder.id) ? old : [...old, folder])
      invalidate()
    },
    onError: error => toast(apiErrorMessage(error, '폴더를 만들지 못했습니다.'), 'error'),
  })
  const renameFolder = useMutation({ mutationFn: (v: { id: string; name: string }) => foldersApi.rename(v.id, v.name), onSuccess: invalidate })
  const removeFolder = useMutation({ mutationFn: (id: string) => foldersApi.remove(id), onSuccess: () => {
    invalidate()
    void qc.invalidateQueries({ queryKey: ['mock-fleet'] })
    void qc.invalidateQueries({ queryKey: ['delivery'] })
  } })
  const renameFlow = useMutation({ mutationFn: (v: { id: string; name: string }) => flowsApi.updateMeta(v.id, { name: v.name }), onSuccess: invalidate })
  // 앱 다이얼로그(prompt/confirm 대체)
  const [ask, setAsk] = useState<AskSpec | null>(null)

  // 즐겨찾기도 서버 주소·계정·워크스페이스별로 분리한다.
  const favKey = `fl:favorites:${scope.scopeKey}`
  const [favorites, setFavorites] = useState<string[]>([])
  useEffect(() => {
    try {
      const raw = localStorage.getItem(favKey)
      setFavorites(raw ? (JSON.parse(raw) as string[]) : [])
    } catch { setFavorites([]) }
  }, [favKey])
  const toggleFav = (id: string) => setFavorites((prev) => {
    const next = prev.includes(id) ? prev.filter((x) => x !== id) : [id, ...prev]
    try { localStorage.setItem(favKey, JSON.stringify(next)) } catch { /* 프라이빗 모드 */ }
    return next
  })

  // 렌더마다 새 [] 가 만들어져 useMemo 의존성이 매번 갈리는 것 방지
  const folderList: FolderSummary[] = useMemo(() => [...(folders.data ?? [])].sort(byName), [folders.data])
  const allFlows: FlowSummary[] = useMemo(() => [...(flows.data ?? [])].sort(sort === 'recent'
    ? (a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') || byName(a, b)
    : byName), [flows.data, sort])

  // ---- 폴더 트리(중첩) ----
  const childFolders = (parentId: string | null) => folderList.filter((f) => (f.parentId ?? null) === parentId)
  const folderPaths = useMemo(() => foldersById(folderList), [folderList])
  const { visible: matches, scopeFolders } = useMemo(() => workflowResults(allFlows, folderList, folderPaths, sel, search),
    [allFlows, folderList, folderPaths, sel, search])
  // 즐겨찾기도 한 번만 표시한다. 각 그룹 안에서는 현재 정렬 순서를 유지한다.
  const visible = useMemo(() => {
    if (sel !== 'all' || search.trim() || !favorites.length) return matches
    const pinned = new Set(favorites)
    return [...matches.filter(f => pinned.has(f.id)), ...matches.filter(f => !pinned.has(f.id))]
  }, [matches, favorites, sel, search])
  const folderScopeKey = `${scope.scopeKey}:${sel}:${search.trim()}`
  const showAllFolders = expandedFolderScope === folderScopeKey
  const shownFolders = showAllFolders ? scopeFolders : scopeFolders.slice(0, 8)
  // URL 의 folder 가 이 워크스페이스에 실재할 때만 폴더 컨텍스트 액션 허용 — ws 전환 직후/뒤로가기로
  // 타 ws 폴더가 sel 에 남아 그 안에 생성·실행하는 교차 배치 방지(백엔드 400 방어와 이중)
  const scopeReady = !scope.loading && (!isFolderId(sel) || (folders.data?.some((f) => f.id === sel) ?? false))
  const environment = useEnvironment()
  const bindings = useAgentEnvironmentBindings()
  const [suiteItems, setSuiteItems] = useState<SuiteRunItem[] | null>(null)
  const [approval, setApproval] = useState<{ key: string; message: string; resolve: (ok: boolean) => void } | null>(null)
  const suiteReady = canEdit && scopeReady && bindings.ready && !bindings.error
  const suiteKey = JSON.stringify([scope.scopeKey, scope.remoteKey, scope.remoteError, suiteReady, sel,
    environment.origin, environment.activeEnvName(), bindings.bindings, selectMode, [...selectedIds]])
  const latestSuite = useRef(suiteKey)
  useLayoutEffect(() => { latestSuite.current = suiteKey; return () => { latestSuite.current = '' } }, [suiteKey])
  useEffect(() => {
    if (approval && approval.key !== suiteKey) setApproval(null)
    return () => { approval?.resolve(false) }
  }, [approval, suiteKey])
  const runSuite = useMutation({
    retry: false, networkMode: 'always',
    mutationFn: (target: SuiteTarget) => executeSuite(target, {
      scope, desktop: !!desktop, environment, agentEnvironments: bindings.bindings,
      isCurrent: () => suiteReady && latestSuite.current === suiteKey,
      confirmTransfer: message => new Promise(resolve => setApproval({ key: suiteKey, message, resolve })),
    }),
    onSuccess: items => {
      if (!items) return
      if (!items.length) toast('실행할 워크플로가 없습니다.', 'error')
      else setSuiteItems(items)
    },
    onError: error => toast(error instanceof Error && !('isAxiosError' in error)
      ? error.message : '일괄 실행을 확인하지 못했습니다. 실행 이력과 연결 상태를 확인하세요.', 'error'),
  })
  const suiteDisabled = !suiteReady || runSuite.isPending
  // 브레드크럼 경로(루트→현재). 데이터 오염(사이클)에도 멈추도록 가드.
  const folderPath = useMemo(() => {
    if (!isFolderId(sel)) return [] as FolderSummary[]
    const byId = new Map(folderList.map((f) => [f.id, f]))
    const path: FolderSummary[] = []
    let cur = byId.get(sel)
    let guard = 0
    while (cur && guard++ < 30) {
      path.unshift(cur)
      cur = cur.parentId ? byId.get(cur.parentId) : undefined
    }
    return path
  }, [sel, folderList])
  // 이동 select 용 평탄화(트리 순서 + 깊이)
  const flatFolders = useMemo(() => {
    const out: Array<{ f: FolderSummary; depth: number }> = []
    const walk = (parentId: string | null, depth: number) => {
      if (depth > 30) return
      for (const f of folderList.filter((x) => (x.parentId ?? null) === parentId)) {
        out.push({ f, depth })
        walk(f.id, depth + 1)
      }
    }
    walk(null, 0)
    return out
  }, [folderList])
  const subtreeCounts = useMemo(() => folderFlowCounts(folderList, folderPaths), [folderList, folderPaths])
  const mockCounts = useMemo(() => folderMockCounts(folderList, folderPaths), [folderList, folderPaths])
  const mockFolderHref = (id: string) => at('/mocks?mockFolder=' + encodeURIComponent(scope.current.origin + ':' + scope.current.id + ':' + id), scope.current)
  const flowFolderLabel = (flow: FlowSummary) => flow.folderId ? folderPaths.get(flow.folderId)?.label ?? '폴더 정보 없음' : '홈 · 미분류'

  const createWs = useMutation({
    mutationFn: (name: string) => scope.agentApi('server').workspacesApi.create(name),
    onSuccess: (ws) => { scope.refresh(); toast(`워크스페이스 "${ws.name}" 생성됨`, 'ok') },
    onError: (e) => toast((e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? '워크스페이스 생성에 실패했습니다.', 'error'),
  })
  const newTeamWs = () => setAsk({ title: '새 팀 워크스페이스', input: { label: '워크스페이스 이름', placeholder: '예: 결제팀' }, confirmLabel: '만들기', onConfirm: (name) => createWs.mutate(name, { onSuccess: ws => scope.select(ws.id, 'server') }) })

  const currentFolder = folderPath.at(-1)
  const directCount = currentFolder ? allFlows.filter(flow => flow.folderId === currentFolder.id).length : 0
  const canCollect = !!currentFolder && canEdit && scopeReady && allFlows.length > directCount && !selectMode && !search.trim()
  const collect = canCollect ? () => { moveFlow.reset(); setCollecting(collectionKey) } : undefined
  const newFolderIn = (parentId: string | null) => {
    setAsk({ title: parentId ? '새 하위 폴더' : '새 폴더', message: parentId ? folderPaths.get(parentId)?.label : undefined, input: { label: '폴더 이름', placeholder: '폴더 이름' }, confirmLabel: '만들기', onConfirm: (name) => createFolder.mutate({ name, parentId }, {
      onSuccess: folder => setSel(folder.id),
    }) })
  }
  const askRenameFolder = (f: FolderSummary) => setAsk({ title: '폴더 이름 변경', input: { label: '폴더 이름', initial: f.name }, onConfirm: (name) => renameFolder.mutate({ id: f.id, name }) })
  const askRenameFlow = (f: FlowSummary) => setAsk({ title: '워크플로 이름 변경', input: { label: '이름', initial: f.name }, onConfirm: (name) => renameFlow.mutate({ id: f.id, name }) })

  // ---- 드래그&드롭 (탐색기) ----
  // 같은 창 안 드래그라 dataTransfer 대신 ref 로 페이로드를 들고 다닌다(드래그오버 중에도 검증 가능).
  const dragRef = useRef<{ kind: 'flows'; ids: string[] } | { kind: 'folder'; id: string } | null>(null)
  const [dragging, setDragging] = useState(false) // 드롭 가능한 타깃 하이라이트용

  const isDescendantOf = (candidateId: string, ancestorId: string) =>
    !!folderPaths.get(candidateId)?.ids.has(ancestorId)
  /** 지금 끌고 있는 것을 folderId(null=루트/미분류)에 놓을 수 있는가 — 폴더는 자기/자기 하위 금지. */
  const canDropInto = (folderId: string | null): boolean => {
    if (!canEdit) return false
    const d = dragRef.current
    if (!d) return false
    if (d.kind === 'flows') return true
    if (folderId == null) return (folderList.find((f) => f.id === d.id)?.parentId ?? null) !== null
    return d.id !== folderId && !isDescendantOf(folderId, d.id)
  }
  const performDrop = (folderId: string | null) => {
    const d = dragRef.current
    if (!d || !canDropInto(folderId)) return
    if (d.kind === 'flows') {
      moveToFolder(d.ids, folderId)
    } else {
      moveFolder.mutate({ id: d.id, parentId: folderId })
    }
    dragRef.current = null
    setDragging(false)
  }
  const startFlowDrag = (flowId: string) => {
    // 탐색기 규칙: 선택된 카드를 끌면 선택 전체가 함께 이동
    const ids = selectMode && selectedIds.has(flowId) ? [...selectedIds] : [flowId]
    dragRef.current = { kind: 'flows', ids }
    setDragging(true)
  }
  const startFolderDrag = (folderId: string) => {
    dragRef.current = { kind: 'folder', id: folderId }
    setDragging(true)
  }
  const endDrag = () => {
    dragRef.current = null
    setDragging(false)
  }
  // 일괄 폴더 이동(선택 모드 액션 바)
  const bulkMove = (folderId: string | null) => {
    moveToFolder([...selectedIds], folderId)
  }
  const deleteFolder = (f: FolderSummary) => {
    setAsk({
      title: '폴더 삭제', danger: true, confirmLabel: '폴더만 삭제',
      message: `'${f.name}' 폴더를 삭제할까요? 워크플로와 Mock, 하위 폴더는 한 단계 위로 옮겨집니다.`,
      onConfirm: () => { if (sel === f.id) setSel(f.parentId ?? 'all'); removeFolder.mutate(f.id) },
    })
  }

  // recent() 한 번으로 모든 카드의 '최근 실행'을 확보(카드별 N+1 회피). flowId 별 최신 1건.
  const lastRunByFlow = useMemo(() => {
    const m = new Map<string, LastExecution>()
    for (const e of runs.data ?? []) if (!m.has(e.flowId)) m.set(e.flowId, e) // recent() 는 최신순
    return m
  }, [runs.data])

  const flowPage = catalog.view.page
  const flowPageSize = catalog.view.size
  const setFlowPage = (page: number) => catalog.update({ page })
  const setFlowPageSize = (size: number) => catalog.update({ size, page: 1 })
  const page = catalogPage(visible.length, flowPage, flowPageSize)

  // ---- 다중 선택 + 일괄 삭제 ----
  const visibleIds = visible.map((f) => f.id)
  const inScope = new Set(visibleIds)
  const selectedOutsideScope = [...selectedIds].filter(id => !inScope.has(id)).length
  const includesNested = visible.some(flow => flow.folderId && flow.folderId !== sel)
  const pageIds = new Set(visible.slice(page.start, page.end).map(flow => flow.id))
  const selectedOutsidePage = [...selectedIds].filter(id => !pageIds.has(id)).length
  const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id))
  const someSelected = visibleIds.some((id) => selectedIds.has(id))
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someSelected && !allSelected
  }, [someSelected, allSelected])

  const exitSelect = () => { setSelectMode(false); setSelectedIds(new Set()) }
  const toggleSelectMode = () => { if (selectMode) exitSelect(); else setSelectMode(true) }
  const toggleOne = (id: string) => setSelectedIds((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const toggleAll = () => setSelectedIds((prev) => {
    const next = new Set(prev)
    if (allSelected) visibleIds.forEach((id) => next.delete(id))
    else visibleIds.forEach((id) => next.add(id))
    return next
  })
  const bulkDelete = () => {
    const ids = [...selectedIds]
    if (ids.length === 0) return
    setAsk({
      title: '선택 삭제', danger: true, confirmLabel: '삭제',
      message: `선택한 워크플로 ${ids.length}개를 삭제할까요? ${selectedOutsidePage ? '이 페이지 밖의 ' + selectedOutsidePage + '개도 포함됩니다. ' : ''}되돌릴 수 없습니다.`,
      onConfirm: async () => {
        const result = await Promise.allSettled(ids.map(id => flowsApi.remove(id)))
        const failed = ids.filter((_, index) => result[index].status === 'rejected')
        invalidate()
        if (failed.length) {
          setSelectedIds(new Set(failed))
          toast('워크플로 ' + failed.length + '개를 삭제하지 못했습니다. 해당 항목만 선택해 뒀습니다.', 'error')
        } else exitSelect()
      },
    })
  }

  const noneCount = allFlows.filter((f) => !f.folderId).length
  const scopeName = sel === 'none' ? '미분류 검색' : '검색 결과'

  // 사이드바 폴더 트리 — 들여쓰기로 중첩 표현. 각 항목은 드롭 타깃(워크플로/폴더 이동).
  const dropTo = (folderId: string | null) => ({
    canDrop: () => canDropInto(folderId),
    onDrop: () => performDrop(folderId),
    dragging,
  })
  const renderFolderTree = (parentId: string | null, depth: number): ReactNode =>
    childFolders(parentId).map((f) => (
      <div key={f.id}>
        <SidebarItem
          label={f.name}
          count={subtreeCounts.get(f.id) ?? 0}
          active={sel === f.id}
          onClick={keyboard => setSel(f.id, keyboard)}
          glyph={<AppIcon name="folder" size={15} />}
          indent={depth}
          title={folderPaths.get(f.id)?.label}
          drop={dropTo(f.id)}
        />
        {depth < 30 && renderFolderTree(f.id, depth + 1)}
      </div>
    ))

  const folderNav = (
    <>
      {adminMe.data?.myStatus === 'PENDING' && (
        <div style={{ margin: '0 10px 6px', padding: '7px 10px', borderRadius: 'var(--fl-radius-sm)', background: 'color-mix(in srgb, var(--fl-waiting) 14%, transparent)', fontSize: 12, color: 'var(--fl-text)', lineHeight: 1.5 }}>
          가입 승인 대기 중입니다. 승인되면 팀을 만들 수 있습니다.
        </div>
      )}
      <SidebarItem label="홈" count={allFlows.length} active={sel === 'all'} onClick={() => setSel('all')} glyph={<AppIcon name="flow" size={15} />} />
      {(folderList.length > 0 || sel === 'none') &&
        <SidebarItem label="미분류" count={noneCount} active={sel === 'none'} onClick={keyboard => setSel('none', keyboard)}
          glyph={<AppIcon name="folder" size={15} />} drop={dropTo(null)} />}
      <div className="fl-folder-tree-heading" style={sidebarLabel}>폴더</div>
      {renderFolderTree(null, 0)}
      {canEdit && <button disabled={!scopeReady} onClick={() => newFolderIn(currentFolder?.id ?? null)} style={newFolderBtn}>+ {currentFolder ? '새 하위 폴더' : '새 폴더'}</button>}
    </>
  )

  return (
    <AppShellTier1 sidebarExtra={folderNav}>
      <div ref={workspace} className="fl-flow-workspace">
          <header className="fl-workbench-title">
            <div><h1>제작실</h1></div>
            <div className="fl-library-header-actions">
              <div className="fl-flow-search" style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <AppIcon name="search" size={16} style={{ position: 'absolute', left: 11, color: 'var(--fl-text-muted)', pointerEvents: 'none' }} />
                <input ref={searchRef} value={search} onChange={e => setSearch(e.target.value)}
                  placeholder={isFolderId(sel) ? '이 폴더와 하위 폴더 검색' : sel === 'none' ? '미분류 워크플로 검색' : '폴더·워크플로·노드 검색'}
                  aria-keyshortcuts="/" title="폴더 경로·이름·설명·노드 내용 검색 (/)"
                  aria-label={isFolderId(sel) ? '이 폴더의 워크플로 검색' : sel === 'none' ? '미분류 워크플로 검색' : '전체 워크플로 검색'}
                  style={searchBox} onKeyDown={e => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Escape') { e.stopPropagation(); if (search) setSearch(''); else e.currentTarget.blur() }
                    if (e.key === 'Enter' && search.trim()) {
                      const first = workspace.current?.querySelector<HTMLElement>('.fl-folder-open, .fl-flow-open')
                      if (!selectMode && visible.length + scopeFolders.length === 1) first?.click()
                      else first?.focus()
                    }
                  }} />
                {!search && <kbd aria-hidden className="fl-flow-search-key">/</kbd>}
                {search && <button onClick={() => setSearch('')} aria-label="검색 지우기" title="지우기 (Esc)" style={{ position: 'absolute', right: 6, border: 0, background: 'transparent', color: 'var(--fl-text-muted)', cursor: 'pointer' }}><AppIcon name="close" size={14} /></button>}
              </div>
              <EnvSwitcher compact/>
              {canEdit && scopeReady && <ImportButton folderId={isFolderId(sel)?sel:undefined}/>}
              {canEdit && sel === 'all' && !folderList.length && !search.trim() && <button type="button" onClick={() => newFolderIn(null)} disabled={!scopeReady} style={ghostBtn}><AppIcon name="folder" size={15}/>새 폴더</button>}
              {canEdit && <button data-create-flow onClick={newFlow} disabled={createFlow.isPending || !scopeReady} style={primaryBtn}><AppIcon name="plus" size={17} /> 새 워크플로</button>}
            </div>
          </header>

          <ResourceLocationBar label="저장 공간" actions={<>
            {canCreateWs && <button onClick={newTeamWs} className="fl-workbench-button"><AppIcon name="plus" size={14} /> 팀 공간</button>}
            <button onClick={() => setWsDialog(true)} aria-label="현재 공간 관리" aria-description={accessLabel}
              title={'현재 공간 관리 · ' + accessLabel} className="fl-workbench-button">
              <AppIcon name={canEdit ? 'settings' : 'lock'} size={15}/>{accessLabel}
            </button>
          </>} />

          {/* 툴바 — 폴더 안이면 브레드크럼(전체 › 부모 › 현재)으로 위로 이동 */}
          {(isFolderId(sel) || !!search.trim()) && <div className="fl-flow-toolbar" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div className="fl-folder-breadcrumbs">
              {folderPath.length > 0 ? (
                <nav aria-label="폴더 경로" style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0, flexWrap: 'wrap' }}>
                  <CrumbButton label="홈" onClick={() => setSel('all')} drop={dropTo(null)} />
                  {folderPath.map((p, i) => (
                    <span key={p.id} style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                      <span aria-hidden style={{ color: 'var(--fl-text-muted)', fontSize: 13 }}>›</span>
                      {i === folderPath.length - 1 ? (
                        <h2 style={crumbCurrent}>{p.name}</h2>
                      ) : (
                        <CrumbButton label={p.name} onClick={() => setSel(p.id)} drop={dropTo(p.id)} />
                      )}
                    </span>
                  ))}
                </nav>
              ) : (
                <h2 style={{ fontFamily: 'var(--fl-font-head)', fontSize: 14, fontWeight: 600, letterSpacing: '-.01em', margin: 0 }}>{scopeName}</h2>
              )}
              {currentFolder && !search.trim()
                ? <FolderViews active="flows" flowCount={visible.length} mockCount={currentFolder.mockCount == null ? undefined : mockCounts.get(sel) ?? 0}
                  otherHref={mockFolderHref(sel)}/>
                : <span role="status" className="fl-scope-count">
                    {search.trim() ? '폴더 ' + scopeFolders.length + ' · 워크플로 ' + visible.length
                      : '워크플로 ' + visible.length}
                  </span>}
              {currentFolder && search.trim() && <button type="button" className="wk-deliver" onClick={() => setSel('all', false, true)}>
                <AppIcon name="search" size={14}/>이 공간 전체에서 검색</button>}
              {!scopeFolders.length && !search.trim() && canEdit && scopeReady && sel !== 'none' &&
                <button className="wk-deliver" onClick={() => newFolderIn(currentFolder?.id ?? null)}><AppIcon name="plus" size={14}/>{currentFolder ? '새 하위 폴더' : '새 폴더'}</button>}
              {currentFolder && canEdit && scopeReady && !search.trim() && <div className="fl-current-folder-tools">
                {collect && (visible.length > 0 || scopeFolders.length > 0) &&
                  <button type="button" className="wk-deliver" onClick={collect} disabled={moveFlow.isPending}><AppIcon name="folder" size={14}/>기존 워크플로 가져오기</button>}
                <DeliveryButton folder={currentFolder} showExport onRemoved={() => setSel(currentFolder.parentId ?? 'all')}/>
              </div>}
            </div>
          </div>}

          {sel !== 'none' && (folders.isLoading || folders.isError || scopeFolders.length > 0) && (
            <section className="fl-folder-section" aria-label="하위 폴더">
              <div className="fl-folder-heading">
                <h3>폴더 <span>{scopeFolders.length}</span></h3>
                {canEdit && !search.trim() && <button onClick={() => newFolderIn(isFolderId(sel) ? sel : null)} disabled={!scopeReady} style={ghostBtn}><AppIcon name="plus" size={14} /> {currentFolder ? '새 하위 폴더' : '새 폴더'}</button>}
              </div>
              {folders.isLoading ? <p className="fl-folder-hint">폴더를 불러오는 중…</p>
                : folders.isError ? <p className="fl-folder-hint">폴더를 불러오지 못했습니다. <button onClick={() => folders.refetch()} style={ghostBtn}>다시 시도</button></p>
                : null}
              <div className="fl-folder-strip">
                {shownFolders.map((f) => (
                  <FolderTile
                    key={f.id}
                    folder={f}
                    flowCount={subtreeCounts.get(f.id) ?? 0}
                    parentPath={search.trim() && f.parentId ? folderPaths.get(f.parentId)?.label : undefined}
                    subCount={childFolders(f.id).length}
                    mockCount={mockCounts.get(f.id) ?? 0}
                    mockHref={mockFolderHref(f.id)}
                    onOpen={keyboard => setSel(f.id, keyboard)}
                    drop={dropTo(f.id)}
                    onDragStartSelf={() => startFolderDrag(f.id)}
                    onDragEndSelf={endDrag}
                    onRename={() => askRenameFolder(f)}
                    onDelete={() => deleteFolder(f)}
                    readOnly={!canEdit}
                  />
                ))}
              </div>
              {scopeFolders.length > 8 && <button className="fl-folder-more" aria-expanded={showAllFolders} onClick={() => setExpandedFolderScope(showAllFolders ? null : folderScopeKey)}>{showAllFolders ? '폴더 접기' : `폴더 ${scopeFolders.length - shownFolders.length}개 더 보기`}</button>}
            </section>
          )}

          {(visible.length > 0 || selectMode) && <div className="fl-flow-toolbar-actions">
              <h3>{search.trim() ? '워크플로 검색 결과' : sel === 'all' ? '전체 워크플로' : sel === 'none' ? '미분류' : '워크플로'} <span>{visible.length}</span></h3>
              <div style={seg} role="group" aria-label="정렬">
                <button onClick={() => setSort('name')} aria-pressed={sort === 'name'} style={segBtn(sort === 'name')}>이름순</button>
                <button onClick={() => setSort('recent')} aria-pressed={sort === 'recent'} style={segBtn(sort === 'recent')}>최근순</button>
              </div>
              <div className="fl-flow-view-toggle" style={seg} role="group" aria-label="워크플로 보기">
                <button onClick={() => setLayout('cards')} aria-pressed={layout === 'cards'} style={segBtn(layout === 'cards')}><AppIcon name="workspace" size={15} /> 카드</button>
                <button onClick={() => setLayout('list')} aria-pressed={layout === 'list'} style={segBtn(layout === 'list')}><AppIcon name="list" size={15} /> 목록</button>
              </div>
              {canEdit && isFolderId(sel) && !selectMode && !search.trim() && directCount > 0 && (
                <button onClick={() => runSuite.mutate({ folderId: sel })} disabled={suiteDisabled} title={'이 폴더에 직접 담긴 워크플로 ' + directCount + '개 실행 · 하위 폴더 제외'} style={selectToggleBtn(false)}><AppIcon name="play" size={14} />{scopeFolders.length ? '직속 ' + directCount + '개 실행' : '폴더 실행'}</button>
              )}
              {canEdit && (visible.length > 0 || selectMode) && (
                <button onClick={toggleSelectMode} aria-pressed={selectMode} style={selectToggleBtn(selectMode)}><AppIcon name="check" size={15} />{selectMode ? '선택 완료' : '선택'}</button>
              )}
              {canEdit && !!bindings.error && (selectMode || isFolderId(sel)) && (
                <button onClick={() => void bindings.reload()} style={ghostBtn}>환경 연결 다시 확인</button>
              )}
          </div>}

          {/* 선택 액션 바 */}
          {selectMode && (
            <div className="fl-flow-selection" style={selectBar}>
              <label style={selectAllLabel}>
                <input ref={selectAllRef} type="checkbox" checked={allSelected} onChange={toggleAll} style={{ width: 16, height: 16, accentColor: 'var(--fl-primary)', cursor: 'pointer' }} />
                {search.trim() ? '검색 결과 전체 선택' : '전체 선택'} ({visible.length}){includesNested && ' · 하위 폴더 포함'}
              </label>
              <span style={{ fontSize: 13, color: 'var(--fl-text-muted)', fontVariantNumeric: 'tabular-nums' }}>{selectedIds.size}개 선택됨</span>
              {selectedOutsidePage > 0 && <span className="fl-selection-hidden" role="status" style={{ fontSize: 12, color: 'var(--fl-text-muted)' }}>이 페이지 밖 {selectedOutsidePage}개{selectedOutsideScope > 0 ? ` · 현재 범위 밖 ${selectedOutsideScope}개 포함` : ''}</span>}
              {selectedIds.size > 0 && <button onClick={() => setSelectedIds(new Set())} style={ghostBtn}>선택 해제</button>}
              <select
                aria-label="선택 항목 폴더로 이동"
                value=""
                disabled={moveFlow.isPending || selectedIds.size === 0}
                onChange={(e) => { if (e.target.value) bulkMove(e.target.value === '@none' ? null : e.target.value) }}
                style={bulkMoveSel}
              >
                <option value="">폴더로 이동…</option>
                <option value="@none">미분류</option>
                {flatFolders.map(({ f: fo, depth }) => (
                  <option key={fo.id} value={fo.id}>{'  '.repeat(depth) + (depth > 0 ? '└ ' : '') + fo.name}</option>
                ))}
              </select>
              <button onClick={() => runSuite.mutate({ flowIds: [...selectedIds] })} disabled={selectedIds.size === 0 || suiteDisabled} style={{ ...selectToggleBtn(false), marginLeft: 'auto' }}><AppIcon name="play" size={14} />선택 실행 ({selectedIds.size})</button>
              <button onClick={bulkDelete} disabled={selectedIds.size === 0} style={dangerBtn(selectedIds.size === 0)}>선택 삭제 ({selectedIds.size})</button>
            </div>
          )}

          {/* 그리드 */}
          {flows.isLoading && <Grid layout={layout}>{[0, 1, 2, 3].map((i) => <CardSkeleton key={i} />)}</Grid>}
          {flows.isError && (
            <div style={errorBox}>
              <div style={{ fontSize: 24 }}>⚠</div>
              <div>
                <div style={{ fontWeight: 600 }}>이 공간의 워크플로를 불러오지 못했습니다.</div>
                <div style={{ fontSize: 13, color: 'var(--fl-text-muted)', marginTop: 4 }}>{scope.current.origin === 'local' ? '트레이에서 FlowLink가 실행 중인지 확인한 뒤 다시 시도하세요.' : '회사 서버 연결과 이 공간의 접근 권한을 확인한 뒤 다시 시도하세요.'}</div>
              </div>
              <button onClick={() => flows.refetch()} style={{ ...ghostBtn, marginLeft: 'auto' }}>다시 시도</button>
            </div>
          )}
          {flows.data && !folders.isLoading && !folders.isError && visible.length === 0 && scopeFolders.length === 0 && (
            <EmptyState mode={search.trim() ? 'search' : sel === 'all' ? 'onboarding' : sel === 'none' ? 'none' : 'folder'} canEdit={canEdit} ready={scopeReady} creating={createFlow.isPending} mockHref={currentFolder ? mockFolderHref(currentFolder.id) : at('/mocks', scope.current)} onCreate={newFlow} onCollect={collect} onClearSearch={() => { setSearch(''); searchRef.current?.focus() }} />
          )}

          {visible.length > 0 && (
            <div>
              {layout === 'list' && !selectMode && !search.trim() && sel !== 'none' && (
                <div className="fl-flow-list-heading"><span>워크플로 이름</span><span>최근 실행</span></div>
              )}
            <Grid layout={layout}>
              {visible.slice(page.start, page.end).map((f) => (
                <FlowCard
                  launch={launch}
                  key={f.id}
                  flow={f}
                  detailLink={catalog.detail(f.id)}
                  lastRun={lastRunByFlow.get(f.id)}
                  runState={runs.isError ? 'error' : runs.isPending ? 'loading' : 'ready'}
                  folderLabel={search.trim() || (f.folderId && f.folderId !== sel) ? flowFolderLabel(f) : undefined}
                  folderOptions={flatFolders}
                  selectMode={selectMode}
                  selected={selectedIds.has(f.id)}
                  onToggleSelect={() => toggleOne(f.id)}
                  pinned={favorites.includes(f.id)}
                  onTogglePin={() => toggleFav(f.id)}
                  onRename={() => askRenameFlow(f)}
                  onDuplicate={() => duplicateFlow.mutate(f)}
                  onDelete={() => setAsk({ title: '워크플로 삭제', danger: true, confirmLabel: '삭제', message: `'${f.name}' 워크플로를 삭제할까요? 되돌릴 수 없습니다.`, onConfirm: () => removeFlow.mutate(f.id) })}
                  onMove={(folderId) => moveToFolder([f.id], folderId)}
                  onDragStartSelf={() => startFlowDrag(f.id)}
                  onDragEndSelf={endDrag}
                  readOnly={!canEdit}
                />
              ))}
            </Grid>
            {visible.length > Math.min(25,flowPageSize) && <CatalogPagination label="워크플로" total={visible.length} page={page.page} size={flowPageSize} onPage={setFlowPage} onSize={setFlowPageSize} />}
            </div>
          )}
        </div>
      {collectingHere && currentFolder && canEdit && scopeReady && <CollectFolderItems
        type="워크플로" destination={spaceName(scope.current) + ' · ' + folderPaths.get(currentFolder.id)?.label}
        items={allFlows.filter(f => f.folderId !== currentFolder.id).map(f => ({ id: f.id, name: f.name, detail: flowFolderLabel(f) }))}
        busy={moveFlow.isPending} error={moveFlow.error ? apiErrorMessage(moveFlow.error, '이동하지 못했습니다. 공간과 편집 권한을 확인하세요.') : undefined}
        onClose={() => setCollecting('')} onMove={ids => moveToFolder(ids, currentFolder.id)}/>}
      {launch.views}
      {ask && <AskDialog spec={ask} onClose={() => setAsk(null)} />}
      {approval && <AskDialog spec={{ title: '내 PC 환경을 서버에 보낼까요?', message: approval.message,
        confirmLabel: '이번만 허용하고 실행', onConfirm: () => approval.resolve(true) }} onClose={() => setApproval(null)} />}
      {suiteItems && <SuiteRunDialog items={suiteItems} onClose={() => setSuiteItems(null)} />}
      {wsDialog && currentWs && (
        <WorkspaceDialog
          current={currentWs}
          onClose={() => setWsDialog(false)}
          onDeleted={() => { setWsDialog(false); scope.refresh(); setWsId('public') }}
        />
      )}
    </AppShellTier1>
  )
}

// ---------- 카드 ----------

function FlowCard({ launch, flow, detailLink, lastRun, runState, folderOptions, folderLabel, selectMode, selected, pinned, onTogglePin, onToggleSelect, onRename, onDuplicate, onDelete, onMove, onDragStartSelf, onDragEndSelf, readOnly }: {
  launch: Pick<ReturnType<typeof useLaunch>, 'start' | 'pending'>
  flow: FlowSummary
  detailLink: CatalogLink
  lastRun?: LastExecution
  runState: 'loading' | 'error' | 'ready'
  folderOptions: Array<{ f: FolderSummary; depth: number }>
  folderLabel?: string
  selectMode: boolean
  selected: boolean
  pinned?: boolean
  onTogglePin: () => void
  onToggleSelect: () => void
  onRename: () => void
  onDuplicate: () => void
  onDelete: () => void
  onMove: (folderId: string | null) => void
  onDragStartSelf: () => void
  onDragEndSelf: () => void
  readOnly?: boolean
}) {
  const navigate = useNavigate()
  const {current,remoteKey}=useWorkspace()
  const paused = useQueryClient().getQueryData<PausedInput>(pausedInputKey(remoteKey, flow.id))
  const resume = continueInput(paused, lastRun)
  const draft = !resume && flow.hasTask === false
  const runLabel = resume ? '입력 계속' : draft ? '이어서 만들기' : '실행'
  const [menu, setMenu] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const firstActionRef = useRef<HTMLButtonElement>(null)
  const anchored = useAnchoredPopover(triggerRef, menu, 224)
  const closeMenu = () => { setMenu(false); triggerRef.current?.focus({ preventScroll: true }) }
  useEffect(() => {
    if (!menu) return
    const onDoc = (event: MouseEvent) => {
      if (!anchored.popupRef.current?.contains(event.target as Node) && !triggerRef.current?.contains(event.target as Node)) setMenu(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setMenu(false); triggerRef.current?.focus({ preventScroll: true }) }
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey) }
  }, [menu, anchored.popupRef])
  useEffect(() => {
    if (menu && anchored.ready) firstActionRef.current?.focus({ preventScroll: true })
  }, [menu, anchored.ready])
  useEffect(() => { if (selectMode || readOnly) setMenu(false) }, [selectMode, readOnly])

  const request = requestLabel(flow.requestAgents)
  const saved = 'v' + flow.currentVersion + ' · ' + new Date(flow.updatedAt).toLocaleString('ko-KR') + ' 저장'
  const cardContent = <>
    <span className="fl-flow-identity">
      <span className="fl-flow-name" title={flow.name}>{flow.name}</span>
      {flow.description && <span className="fl-flow-description" title={flow.description}>{flow.description}</span>}
    </span>
    {folderLabel && <span className="fl-flow-folder" title={folderLabel}><AppIcon name="folder" size={13} /> {folderLabel}</span>}
    <span className="fl-flow-facts" title={saved}>
      {draft ? <span><AppIcon name="pencil" size={14}/>작성 중</span> : <>
        {request && <span title="시작에 연결된 HTTP·TCP 노드의 요청 위치">
          <AppIcon name={request === '내 PC' ? 'monitor' : request === '서버' ? 'server' : request === '브라우저' ? 'globe' : 'arrows'} size={14}/>요청 위치 <b>{request}</b>
        </span>}
        {!!flow.inputStepCount && <span title="분기 포함 · 사용자 입력 노드"><AppIcon name="keyboard" size={14}/>입력 {flow.inputStepCount}단계</span>}
        {flow.nodeCount != null && <span><AppIcon name="flow" size={14}/>노드 {flow.nodeCount}</span>}
      </>}
    </span>
  </>

  return (
    <article
      className="fl-flow-card"
      // 카드 어디를 눌러도 열린다(제목 링크만 클릭되던 문제). 버튼·입력·링크는 각자 동작.
      onClick={(event) => {
        if (!(event.target instanceof Element) || event.target.closest('a, button, input, select, label, [role="dialog"]')) return
        if (selectMode) onToggleSelect()
        else navigate(detailLink.to, { state: detailLink.state })
      }}
      data-selected={selected || undefined}
      aria-label={flow.name}
      draggable={!readOnly}
      onDragStart={(event) => {
        if (readOnly || !(event.target instanceof Element) || event.target.closest('button:not(.fl-flow-open),input,select')) { event.preventDefault(); return }
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', flow.name)
        onDragStartSelf()
      }}
      onDragEnd={onDragEndSelf}
    >
      <div className="fl-flow-card-top">
        {selectMode && <input type="checkbox" checked={selected} onChange={onToggleSelect} aria-label={flow.name + ' 선택'} style={cardCheckbox} />}
        {selectMode
          ? <button className="fl-flow-open" onClick={onToggleSelect} aria-pressed={selected} aria-label={flow.name + ' 선택'}>{cardContent}</button>
          : <Link className="fl-flow-open" to={detailLink.to} state={detailLink.state} draggable={false}>{cardContent}</Link>}
      </div>
      <div className="fl-flow-footer">
        <div className="fl-flow-result">
          {lastRun ? <Link className="wk-link" title={flow.name + ' 최근 실행 결과'} to={at('/result/'+encodeURIComponent(lastRun.id),current)}
            state={{ ...detailLink.state, from: 'catalog' }}>
            <StatusBadge status={lastRun.status} /><span className="fl-last-time" title={lastRun.startedAt ? new Date(lastRun.startedAt).toLocaleString('ko-KR') : undefined}>{relTime(lastRun.startedAt)}</span>
            <span className="fl-last-action">결과 보기<AppIcon name="chevronRight" size={13}/></span>
          </Link>
            : <span title={saved}>{runState === 'loading' ? '최근 실행 확인 중…' : runState === 'error' ? '실행 기록 조회 실패' : <time dateTime={flow.updatedAt}>{relTime(flow.updatedAt)} 저장</time>}</span>}
        </div>
        <div className="fl-flow-card-actions">
          {!selectMode && !readOnly && <button type="button" className="fl-flow-run"
            aria-label={flow.name + ' ' + runLabel} disabled={!!launch.pending} aria-busy={launch.pending === flow.id}
            onClick={() => {
              if (draft) navigate(detailLink.to, { state: detailLink.state })
              else if (resume) navigate(detailLink.to + '&view=run&execution=' + encodeURIComponent(resume), {state:detailLink.state})
              else void launch.start(flow)
            }}>
            <AppIcon name={resume ? 'keyboard' : draft ? 'pencil' : 'play'} size={14}/>{launch.pending === flow.id ? '준비 중' : runLabel}</button>}
          <button onClick={onTogglePin} aria-label={flow.name + ' 즐겨찾기 ' + (pinned ? '해제' : '추가')} aria-pressed={!!pinned} title={pinned ? '즐겨찾기 해제' : '즐겨찾기 추가'} className="fl-flow-favorite" style={iconBtn}><AppIcon name="star" size={15} style={{ fill: pinned ? 'currentColor' : 'none' }} /></button>
          {!selectMode && !readOnly && <button ref={triggerRef} onClick={() => setMenu(value => !value)} aria-label={flow.name + ' 작업 메뉴'} aria-haspopup="dialog" aria-expanded={menu} title="작업" style={iconBtn}><AppIcon name="moreVertical" size={17} /></button>}
        </div>
      </div>
      {menu && createPortal(
        <div ref={anchored.popupRef} role="dialog" aria-label={flow.name + ' 작업'} style={{ ...menuBox, ...anchored.style }}
          onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== triggerRef.current) setMenu(false) }}>
          <button ref={firstActionRef} onClick={() => { closeMenu(); onRename() }} style={menuItem}>이름 바꾸기</button>
          <button onClick={() => { closeMenu(); onDuplicate() }} style={menuItem}><AppIcon name="copy" size={14} /> 복제</button>
          <label style={{ padding: '6px 5px 4px', fontSize: 12, color: 'var(--fl-text-muted)' }}>
            폴더로 이동
            <select aria-label={flow.name + ' 폴더 이동'} value={flow.folderId ?? ''} onChange={event => { onMove(event.target.value || null); closeMenu() }} style={menuSelect}>
              <option value="">미분류</option>
              {folderOptions.map(({ f: folder, depth }) => <option key={folder.id} value={folder.id}>{'  '.repeat(Math.min(depth, 8)) + (depth > 0 ? '└ ' : '') + folder.name}</option>)}
            </select>
          </label>
          <button onClick={() => { closeMenu(); onDelete() }} style={{ ...menuItem, color: 'var(--fl-fail)' }}><AppIcon name="trash" size={14} /> 삭제</button>
        </div>, document.body
      )}
    </article>
  )
}

/** 드롭 타깃 공통 명세 — canDrop 은 드래그오버 중 유효성(사이클 등) 판단, dragging 은 하이라이트 힌트. */
interface DropSpec {
  canDrop: () => boolean
  onDrop: () => void
  dragging: boolean
}

/** 탐색기식 폴더 타일 — 클릭해 들어가고, 드래그로 넣기/재배치, 호버 시 이름변경/삭제. */
function FolderTile({ folder, flowCount, parentPath, subCount, mockCount, mockHref, onOpen, drop, onDragStartSelf, onDragEndSelf, onRename, onDelete, readOnly }: {
  folder: FolderSummary
  flowCount: number
  parentPath?: string
  subCount: number
  mockCount: number
  mockHref: string
  onOpen: (keyboard: boolean) => void
  drop: DropSpec
  onDragStartSelf: () => void
  onDragEndSelf: () => void
  onRename: () => void
  onDelete: () => void
  readOnly?: boolean // viewer — 이름변경/삭제/드래그 숨김
}) {
  const [over, setOver] = useState(false)
  return (
    <article
      className="fl-folder-tile"
      draggable={!readOnly}
      onDragStart={(e) => {
        if (readOnly || !(e.target instanceof Element) || e.target.closest('.fl-folder-actions, .fl-folder-tools')) { e.preventDefault(); return }
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('text/plain', folder.name)
        onDragStartSelf()
      }}
      onDragEnd={() => { setOver(false); onDragEndSelf() }}
      onDragOver={(e) => {
        if (!drop.canDrop()) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); drop.onDrop() }}
      style={{
        ...(over ? dropActive : null),
        ...(drop.dragging && drop.canDrop() && !over ? dropHint : null),
      }}
    >
      <button className="fl-folder-open" onClick={e => onOpen(e.detail === 0)} title={`${folder.name} 폴더 열기`}>
        <AppIcon name="folder" size={28} style={{ fill: 'color-mix(in srgb, currentColor 18%, transparent)' }} />
        <span className="fl-folder-info">
          {parentPath && <span className="fl-folder-parent" title={parentPath}>{parentPath} /</span>}
          <span className="fl-folder-name">{folder.name}</span>
          <span className="fl-folder-count">워크플로 {flowCount}{subCount > 0 ? ` · 폴더 ${subCount}` : ''}</span>
        </span>
        <AppIcon name="chevronRight" size={14} />
      </button>
      {!readOnly && (
        <div className="fl-folder-actions">
          <button onClick={onRename} aria-label={`${folder.name} 이름 변경`} title="이름 변경" style={miniBtn}><AppIcon name="pencil" size={14} /></button>
          <button onClick={onDelete} aria-label={`${folder.name} 삭제`} title="폴더 삭제" style={miniBtn}><AppIcon name="trash" size={14} /></button>
        </div>
      )}
      {(mockCount > 0 || !readOnly) && (
        <div className="fl-folder-tools">
          <Link to={mockHref} draggable={false} aria-label={folder.name + ' Mock ' + (mockCount ? mockCount + '개 보기' : '보기')}
            title={subCount ? '하위 폴더까지 Mock 보기' : '이 폴더의 Mock 보기'}>
            <AppIcon name="server" size={14}/>Mock {mockCount || (folder.mockCount == null ? '보기' : '추가')}
          </Link>
          {!readOnly && <DeliveryButton folder={folder}/>}
        </div>
      )}
    </article>
  )
}

function CardSkeleton() {
  return (
    <div className="fl-flow-card" aria-hidden="true">
      <div style={{ height: 15, width: '55%', background: 'var(--fl-surface-2)', borderRadius: 6 }} />
      <div style={{ height: 9, width: 90, background: 'var(--fl-surface-2)', borderRadius: 6, marginTop: 12 }} />
      <div style={{ height: 20, width: 120, background: 'var(--fl-surface-2)', borderRadius: 'var(--fl-radius-pill)', marginTop: 18 }} />
    </div>
  )
}

// ---------- 빈 상태 ----------

function EmptyState({ mode, canEdit, ready, creating, mockHref, onCreate, onCollect, onClearSearch }: { mode: 'onboarding' | 'folder' | 'none' | 'search'; canEdit: boolean; ready: boolean; creating: boolean; mockHref: string; onCreate: () => void; onCollect?: () => void; onClearSearch: () => void }) {
  if (mode === 'search') {
    return (
      <div style={emptyBox}>
        <div style={{ color: 'var(--fl-text-muted)', fontSize: 14 }}>검색 결과가 없습니다.</div>
        <button onClick={onClearSearch} style={{ ...ghostBtn, marginTop: 14 }}>검색 지우기</button>
      </div>
    )
  }
  if (mode === 'none') return <div style={emptyBox}>미분류 워크플로가 없습니다.</div>
  if (mode === 'folder') {
    return <div style={emptyBox}>
      <div>이 폴더에 워크플로가 없습니다.</div>
      {canEdit && <div className="fl-empty-actions">
        <button onClick={onCreate} disabled={creating || !ready} style={primaryBtn}><AppIcon name="plus" size={16}/>{creating ? '만드는 중…' : '이 폴더에 워크플로 만들기'}</button>
        {onCollect && <button type="button" onClick={onCollect} style={ghostBtn}><AppIcon name="folder" size={15}/>기존 워크플로 가져오기</button>}
      </div>}
    </div>
  }
  return (
    <div style={{ ...emptyBox, padding: '32px 28px', display: 'grid', gap: 16, justifyItems: 'center' }}>
      <FlowGhost />
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontFamily: 'var(--fl-font-head)', fontWeight: 700, fontSize: 18 }}>{canEdit ? '첫 워크플로를 만들어 보세요' : '아직 워크플로가 없습니다'}</div>
        {!canEdit && <div style={{ color: 'var(--fl-text-muted)', fontSize: 14, marginTop: 6 }}>읽기 전용 공간입니다.</div>}
      </div>
      {canEdit && <div className="fl-empty-actions"><button onClick={onCreate} disabled={creating || !ready} style={primaryBtn}><AppIcon name="plus" size={16}/>{creating ? '만드는 중…' : '첫 워크플로 만들기'}</button><Link to={mockHref} className="wk-link"><AppIcon name="server" size={15}/>Mock 보기</Link></div>}
    </div>
  )
}

// ---------- 사이드바 항목 ----------

// 활성 행이 바뀔 때만 목록 안에서 드러낸다. 새로고침이나 직접 스크롤로 포커스를 옮기지 않는다.
function revealActiveFolder(button: HTMLButtonElement | null) {
  const list = button?.closest<HTMLElement>('.fl-sidebar-folders')
  if (!button || !list) return
  const reveal = () => {
    const row = button.getBoundingClientRect()
    const bounds = list.getBoundingClientRect()
    if (row.top < bounds.top + 6) list.scrollTop += row.top - bounds.top - 6
    else if (row.bottom > bounds.bottom - 6) list.scrollTop += row.bottom - bounds.bottom + 6
  }
  if (list.clientHeight) return reveal()
  // 아이콘만 보이는 좁은 창에서 폴더를 선택한 뒤 메뉴를 펼치는 경우.
  const observer = new ResizeObserver(() => {
    if (!list.clientHeight) return
    observer.disconnect()
    reveal()
  })
  observer.observe(list)
  return () => observer.disconnect()
}

function SidebarItem({ label, count, active, onClick, glyph, title, indent = 0, drop }: { label: string; count: number; active: boolean; onClick: (keyboard: boolean) => void; glyph: ReactNode; title?: string; indent?: number; drop?: DropSpec }) {
  const [over, setOver] = useState(false)
  return (
    <div
      onDragOver={drop ? (e) => { if (!drop.canDrop()) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(true) } : undefined}
      onDragLeave={drop ? () => setOver(false) : undefined}
      onDrop={drop ? (e) => { e.preventDefault(); setOver(false); drop.onDrop() } : undefined}
      style={{
        display: 'flex', alignItems: 'center', minWidth: 0, borderRadius: 'var(--fl-radius-sm)',
        background: over ? 'color-mix(in srgb, var(--fl-primary) 14%, var(--fl-surface))' : active ? 'var(--fl-surface-2)' : 'transparent',
        outline: over ? '1.5px dashed var(--fl-primary)' : 'none', outlineOffset: -1,
      }}>
      <button ref={active ? revealActiveFolder : undefined} onClick={e => onClick(e.detail === 0)} title={title ?? label} aria-current={active ? 'page' : undefined} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 6, padding: '8px 6px', paddingLeft: 8 + Math.min(indent, 3) * 8, border: 'none', background: 'transparent', cursor: 'pointer', color: active ? 'var(--fl-text)' : 'var(--fl-text-muted)', fontWeight: active ? 600 : 500, fontSize: 14, textAlign: 'left' }}>
        <span aria-hidden style={{ width: 16, flexShrink: 0, textAlign: 'center' }}>{glyph}</span>
        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
        <span style={{ flexShrink: 0, fontSize: 12, color: 'var(--fl-text-muted)', fontVariantNumeric: 'tabular-nums' }}>{count}</span>
      </button>
    </div>
  )
}

/** 브레드크럼 버튼 — 클릭 이동 + 드롭 타깃(위 폴더/전체로 끌어올리기). */
function CrumbButton({ label, onClick, drop }: { label: string; onClick: () => void; drop: DropSpec }) {
  const [over, setOver] = useState(false)
  return (
    <button
      onClick={onClick}
      onDragOver={(e) => { if (!drop.canDrop()) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); drop.onDrop() }}
      style={{
        ...crumbBtn,
        ...(over ? { color: 'var(--fl-primary)', outline: '1.5px dashed var(--fl-primary)', outlineOffset: 3, borderRadius: 'var(--fl-radius-sm)' } : null),
      }}
    >{label}</button>
  )
}

function Grid({ children, layout }: { children: ReactNode; layout: Layout }) {
  return <div className={layout === 'cards' ? 'fl-dashboard-grid' : 'fl-dashboard-list'}>{children}</div>
}

function isFolderId(s: Sel): s is string {
  return s !== 'all' && s !== 'none'
}

const sidebarLabel: CSSProperties = { fontSize: 12, fontWeight: 600, color: 'var(--fl-text-muted)', margin: '16px 8px 6px' }
const crumbBtn: CSSProperties = { border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', color: 'var(--fl-text-muted)', fontFamily: 'var(--fl-font-head)', fontSize: 'var(--fl-fs-xl)', fontWeight: 500, letterSpacing: '-.01em' }
const crumbCurrent: CSSProperties = { fontFamily: 'var(--fl-font-head)', fontSize: 14, fontWeight: 600, letterSpacing: '-.01em', margin: 0 }
// 드래그 중 드롭 가능한 폴더 힌트(연한 점선) / 드래그오버 중 활성(강조)
const dropHint: CSSProperties = { border: '1px dashed color-mix(in srgb, var(--fl-primary) 45%, var(--fl-border))' }
const dropActive: CSSProperties = { border: '1.5px dashed var(--fl-primary)', background: 'color-mix(in srgb, var(--fl-primary) 10%, var(--fl-surface))', boxShadow: 'var(--fl-shadow-lg)' }
const bulkMoveSel: CSSProperties = { height: 32, padding: '0 8px', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', background: 'var(--fl-surface)', color: 'var(--fl-text)', fontSize: 13, cursor: 'pointer' }
const newFolderBtn: CSSProperties = { ...ui.dashed, width: '100%', marginTop: 8 }
const primaryBtn: CSSProperties = { ...ui.primary }
const ghostBtn: CSSProperties = { ...ui.secondary }
const searchBox: CSSProperties = { padding: '0 12px 0 30px', height: 38, border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', background: 'var(--fl-surface)', color: 'var(--fl-text)', fontSize: 13, width: 240 }
const seg: CSSProperties = { display: 'flex', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', overflow: 'hidden', height: 38 }
const segBtn = (on: boolean): CSSProperties => ({ padding: '0 12px', border: 'none', background: on ? 'var(--fl-surface-2)' : 'transparent', color: on ? 'var(--fl-text)' : 'var(--fl-text-muted)', fontSize: 13, fontWeight: on ? 600 : 500, cursor: 'pointer' })
const cardCheckbox: CSSProperties = { width: 18, height: 18, marginTop: 2, cursor: 'pointer', accentColor: 'var(--fl-primary)', flexShrink: 0 }
const selectToggleBtn = (on: boolean): CSSProperties => ({ display: 'flex', alignItems: 'center', gap: 6, height: 38, padding: '0 14px', borderRadius: 'var(--fl-radius-sm)', border: `1px solid ${on ? 'var(--fl-primary)' : 'var(--fl-border)'}`, background: on ? 'var(--fl-surface-2)' : 'var(--fl-surface)', color: on ? 'var(--fl-text)' : 'var(--fl-text-muted)', fontSize: 13, fontWeight: on ? 600 : 500, cursor: 'pointer' })
const selectBar: CSSProperties = { display: 'flex', alignItems: 'center', gap: 14, padding: '10px 14px', borderRadius: 'var(--fl-radius-sm)', border: '1px solid var(--fl-border)', background: 'var(--fl-surface)' }
const selectAllLabel: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--fl-text)', cursor: 'pointer', userSelect: 'none' }
const dangerBtn = (disabled: boolean): CSSProperties => ({ display: 'flex', alignItems: 'center', gap: 6, background: 'var(--fl-action-danger-bg)', color: 'var(--fl-action-danger-ink)', border: 'none', padding: '8px 14px', borderRadius: 'var(--fl-radius)', fontWeight: 600, fontSize: 13, cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1, height: 36 })
const iconBtn: CSSProperties = { ...ui.icon, width: 30, height: 30 }
const miniBtn: CSSProperties = { ...ui.icon, width: 24, height: 28, flexShrink: 0 }
const menuBox: CSSProperties = { background: 'var(--fl-surface)', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', boxShadow: 'var(--fl-shadow-lg)', padding: 5, zIndex: 100, display: 'grid', gap: 2 }
const menuItem: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '7px 10px', border: 'none', background: 'transparent', color: 'var(--fl-text)', fontSize: 13, cursor: 'pointer', textAlign: 'left', borderRadius: 'var(--fl-radius-sm)' }
const menuSelect: CSSProperties = { width: '100%', padding: '6px 8px', margin: '0 0 2px', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', background: 'var(--fl-surface-2)', color: 'var(--fl-text)', fontSize: 13 }
const emptyBox: CSSProperties = { border: '1.5px dashed var(--fl-border)', borderRadius: 'var(--fl-radius)', padding: 40, textAlign: 'center', color: 'var(--fl-text-muted)', fontSize: 14 }
const errorBox: CSSProperties = { display: 'flex', alignItems: 'center', gap: 14, border: '1px solid var(--fl-fail)', borderRadius: 'var(--fl-radius)', padding: 18, color: 'var(--fl-text)' }

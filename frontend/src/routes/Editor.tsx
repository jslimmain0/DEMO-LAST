import { StepComposer } from '../canvas/StepComposer'
import { addressPrompt, invalidSchemeHint, missingHttpAddress, missingRequiredHttpAddress } from '../lib/httpAddress'
import { useApi, useWorkspace } from '../app/WorkspaceContext'
import './editor.css'
import { usePageDesigner } from '../work/usePageDesigner'
import { runDefaults } from '../work/taskValues'
import { claimBrowserStart, pausedInput, pausedInputKey, type PausedInput } from '../work/runSession'
import { at, validId } from '../work/model'
import { schemeIssue, usesApp } from '../work/appScheme'
import { RunHeader } from '../work/RunHeader'
import { RunFieldsDialog } from '../work/RunFieldsDialog'
import { inputIssue, isInputStep } from '../lib/choiceFields'
import { getReachInfoCached, reachableNodes } from '../lib/reachable'
import { ScreenBuilder } from '../work/ScreenBuilder'
import { TaskResults } from '../work/TaskResults'
import { resultOutputs } from '../work/resultOutputs'
import { AppIcon } from '../components/AppIcon'
import { RequestLocations } from '../components/RequestLocations'
import { ReactFlowProvider, useReactFlow } from '@xyflow/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { CSSProperties } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import type { ExecutionDetail, FlowGraph, GraphNode, FlowVersionSummary, PendingClientRequest, PendingInputRequest, ResumeRequest, RunRequest, WorkScreen } from '../api/types'

import { catColor, typeIcon, typeLabel } from '../canvas/nodeMeta'
import { FlowCanvas } from '../canvas/FlowCanvas'
import { InputPageContext } from '../canvas/inputPageContext'
import { Palette } from '../canvas/Palette'
import { PropertyPanel, type NodeTest } from '../panels/PropertyPanel'
import { RunPanel } from '../panels/RunPanel'
import type { WaitStatus } from '../panels/RunPanel'
import { WorkflowIODialog } from '../openapi/WorkflowIODialog'
import { ImportDialog } from '../openapi/ImportDialog'
import { answerMatches, inputSteps, type FirstAnswer } from '../work/inputSteps'
import { ResizeHandle } from '../components/ResizeHandle'
import { Modal } from '../components/Modal'
import { ConflictDialog } from '../components/ConflictDialog'
import { PresenceAvatars } from '../components/PresenceAvatars'
import { EnvSwitcher } from '../components/EnvSwitcher'
import { VersionHistoryDialog } from '../components/VersionHistoryDialog'
import { RunInputDialog } from '../components/RunInputDialog'
import { TriggersDialog } from '../components/TriggersDialog'
import { SecretsDialog } from '../components/SecretsDialog'
import { editorLayout } from '../lib/editorLayout'
import { useEnvironment } from '../lib/environments'
import { useRunInput, useRunInputActions } from '../lib/runInput'
import { toast } from '../components/toast'
import { useAuth, usePermissions } from '../auth/AuthContext'
import { getAccessToken } from '../auth/auth'
import { devNickname, presence } from '../lib/presence'
import { startCollab, stopCollab } from '../lib/collab'
import { openFormIframe, openFormPopup } from '../lib/popup'
import { computeRunView } from '../lib/runProgress'
import { useEditorStore } from '../store/editorStore'
import { collectIssues } from '../lib/issues'
import { isAxiosError } from 'axios'
import { EditorRunPlan } from '../components/EditorRunPlan'
import { useCatalogReturn } from '../lib/useCatalogNavigation'
import { useUnsavedNavigation } from '../components/UnsavedNavigation'
import { ui } from '../design/ui'

export function Editor() {
  const scope = useWorkspace()
  const qc = useQueryClient()
  const canvasEntry = useRef(false)
  const [planOpen, setPlanOpen] = useState(false)
  const [pageInput, setPageInput] = useState<RunRequest['input']>()
  const [firstAnswer, setFirstAnswer] = useState<FirstAnswer>()
  const closePlan = useCallback(() => { setPlanOpen(false); setPageInput(undefined); setFirstAnswer(undefined) }, [])
  const { loadRunInput, activeInputVars } = useRunInputActions()

  const environment = useEnvironment()
  const { ensureEnvLoaded, prepareForRun, activeEnvVars, activeEnvName, activeEnvSource } = environment
  const runContext = useRef({ environment, remoteKey: scope.remoteKey })
  runContext.current = { environment, remoteKey: scope.remoteKey }

  const { flowsApi, runsApi } = useApi()

  const { id } = useParams()
  const location = useLocation()
  const [routeParams] = useSearchParams()
  const navigate = useNavigate()
  const startFocused = routeParams.get('view') === 'run'
  const resumeExecutionId = routeParams.get('execution')
  const resumedRef = useRef<string | null>(null)
  const flowId = id ?? ''
  const loadGraph = useEditorStore((s) => s.loadGraph)
  const flowName = useEditorStore((s) => s.flowName)
  const setName = useEditorStore((s) => s.setName)
  const untouchedSeed = useEditorStore(s => s.isUntouchedSeed())
  const graphDirty = useEditorStore(s => s.dirty) && !untouchedSeed
  const page = usePageDesigner(flowId, startFocused || routeParams.get('view') === 'page', startFocused)
  const dirty = graphDirty || page.dirty
  const savedInputs = useRunInput()
  const [askFields, setAskFields] = useState<{ flowId: string; screen: WorkScreen; initial: Record<string, unknown> }>()
  const selectedId = useEditorStore((s) => s.selectedId)
  const paletteToggleRef = useRef<HTMLButtonElement>(null)
  const getGraph = useEditorStore((s) => s.getGraph)
  const markSaved = useEditorStore((s) => s.markSaved)
  const addPaletteGroup = useEditorStore((s) => s.addPaletteGroup)
  const importGraph = useEditorStore((s) => s.importGraph)
  const addNodeFromTemplate = useEditorStore((s) => s.addNodeFromTemplate)
  const focusNode = useEditorStore((s) => s.focusNode)

  const { canEdit: canEditGlobal, isViewer: isViewerGlobal } = usePermissions()
  const { me, enabled: authEnabled, isGuest, desktop } = useAuth()

  // presence — 같은 플로우를 연 사람들끼리 커서/편집중/저장 알림(별도 presenceStore, 그래프 불변)
  useEffect(() => {
    // 실행 전용 화면에서 다른 편집자의 수정으로 입력 단계가 바뀌지 않도록 한다.
    if (!id || page.focused || scope.current.origin === 'local') return
    // 이름: 로그인 사용자명, 게스트/dev 는 브라우저별 닉네임(게스트 /me 는 전원 "guest" 라 devNickname 사용)
    const displayName = authEnabled && !isGuest ? (me?.username ?? devNickname()) : devNickname()
    presence.connect(id, displayName, !desktop && authEnabled && !isGuest ? getAccessToken : undefined, !!desktop && scope.current.origin === 'server')
    startCollab() // 실시간 공동 편집(그래프 변경 중계·적용)
    // 선택 노드 변경 → 편집중 신호(속성 패널이 그 노드를 편집 중)
    const unsub = useEditorStore.subscribe((s, prev) => {
      if (s.selectedId !== prev.selectedId) presence.sendEditing(s.selectedId)
    })
    return () => { unsub(); stopCollab(); presence.close() }
  }, [id, me?.username, authEnabled, isGuest, desktop, scope.current.origin, page.focused])

  const [execution, setExecution] = useState<ExecutionDetail | null>(null)
  const [resultGraph, setResultGraph] = useState<FlowGraph>()
  const results = resultGraph?.nodes.find(node => node.type === 'start')?.workScreen?.results
  // 같은 노드를 넓게 편집하거나 다시 도킹해도 테스트를 반복하지 않는다.
  const [nodeTest, setNodeTest] = useState<NodeTest | null>(null)
  useEffect(() => { setNodeTest(null) }, [flowId, scope.scopeKey, scope.remoteKey])
  const [running, setRunning] = useState(false)
  const [runError, setRunError] = useState<{ message: string; phase: 'preparing' | 'tracking' } | null>(null)
  const [showLog, setShowLog] = useState(false)
  const [saveConflict, setSaveConflict] = useState(false)
  const [importTab, setImportTab] = useState<'workflow' | 'openapi' | 'curl' | null>(null)
  const [workflowIO, setWorkflowIO] = useState<'export' | 'import' | null>(null)
  // wait(콜백 대기) 진행 상태 — RunPanel 카운트다운/수신 URL 표시용
  const [waitStatus, setWaitStatus] = useState<WaitStatus | null>(null)
  const stopRef = useRef<AbortController | null>(null)
  const detachedRef = useRef(false)
  useEffect(() => { detachedRef.current = false; return () => { detachedRef.current = true; stopRef.current?.abort() } }, [])
  // 최신 flowId 를 비동기 실행 루프가 참조 — 플로우 전환 후 낡은 실행이 새 화면을 덧칠하지 않게 가드
  const flowIdRef = useRef(flowId)
  flowIdRef.current = flowId
  const isCurrentEditor = () => !detachedRef.current && flowIdRef.current === flowId && useEditorStore.getState().flowId === flowId
  const pendingSaveRef = useRef<{ flowId: string; promise: Promise<{ flowId: string; graph: FlowGraph; version: FlowVersionSummary }> } | null>(null)
  // 현재 단계의 폼만 실행을 재개할 수 있다. 다른 화면을 봐도 같은 대기를 이어간다.
  const [pendingInput, setPendingInput] = useState<PendingInputRequest | null>(null)
  useEffect(() => {
    if (!execution || execution.flowId !== flowId) return
    const key = pausedInputKey(scope.remoteKey, flowId)
    if (pendingInput) {
      const paused = pausedInput(execution)
      if (paused) qc.setQueryData(key, paused)
    } else if (!execution.pendingInput && qc.getQueryData<PausedInput>(key)?.id === execution.id) {
      qc.removeQueries({queryKey:key, exact:true})
    }
  }, [qc, scope.remoteKey, flowId, execution, pendingInput])
  const inputResolverRef = useRef<((values: Record<string, unknown> | null) => void) | null>(null)
  const askInput = (pi: PendingInputRequest): Promise<Record<string, unknown> | null> => {
    page.select(true, undefined, !showingPage || page.focused)
    setShowLog(false)
    setPendingInput(pi)
    return new Promise((resolve) => { inputResolverRef.current = resolve })
  }
  const resolveInput = (values: Record<string, unknown> | null) => {
    inputResolverRef.current?.(values)
    inputResolverRef.current = null
    setPendingInput(null)
  }

  // 패널 크기(좌 팔레트 / 우 속성 / 하 로그) — 드래그로 조절하고 localStorage 에 유지
  const [preferredPaletteW, setPaletteW] = useState(() => loadSize('paletteW', 200, 160, 600))
  const [preferredPropertyW, setPropertyW] = useState(() => loadSize('propertyW', 400, 360))
  const [pageWidth, setPageWidth] = useState(() => loadSize('pageW', 440, 360))
  const [preferredRunH, setRunH] = useState(() => loadSize('runH', 260, 120, 600))
  // 사이드바 접기 + 속성 패널 넓게 편집(모달) (localStorage 지속)
  const [paletteCollapsed, setPaletteCollapsed] = useState(() => localStorage.getItem('fl:editor:palColl') === '1')
  const [floatingPaletteOpen, setFloatingPaletteOpen] = useState(false)
  const [propCollapsed, setPropCollapsed] = useState(() => localStorage.getItem('fl:editor:propColl') === '1')
  const [propModal, setPropModal] = useState(false) // 좁은 사이드 대신 넓은 모달로 편집
  const persistUI = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* 프라이빗 모드 무시 */ } }
  // QoL: 도구 메뉴 + 모달들 + 자동저장
  const [toolsOpen, setToolsOpen] = useState(false)
  // 도구(⋯) 드롭다운 열림 중 Esc = 닫기 (바깥 클릭과 같은 어휘)
  useEffect(() => {
    if (!toolsOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setToolsOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toolsOpen])
  const [jsonOpen, setJsonOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [versionsOpen, setVersionsOpen] = useState(false)
  const [runInputOpen, setRunInputOpen] = useState(false)
  const [triggersOpen, setTriggersOpen] = useState(false)
  const [secretsOpen, setSecretsOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [autosave, setAutosave] = useState(() => localStorage.getItem('fl:editor:autosave') === '1')
  const autoLayout = useEditorStore((s) => s.autoLayout)
  const [layoutTick, setLayoutTick] = useState(0)
  const arrangeCanvas = () => { autoLayout(); setLayoutTick(tick => tick + 1); setToolsOpen(false) }
  const [canvasLocked,setCanvasLocked] = useState(false)
  useEffect(()=>{ setCanvasLocked(false) }, [flowId])
  const setAllCollapsed = useEditorStore((s) => s.setAllCollapsed)
  const nodeCount = useEditorStore((s) => s.nodes.length)
  const hasTask = useEditorStore(s => {
    const { reachable } = getReachInfoCached(s.nodes, s.edges)
    return s.nodes.some(n => reachable.has(n.id) && !['start', 'end', 'note', 'group'].includes(String(n.data.type)))
  })
  const zen = paletteCollapsed && propCollapsed
  const toggleZen = () => {
    const next = !zen
    setPaletteCollapsed(next); persistUI('fl:editor:palColl', next ? '1' : '0')
    setPropCollapsed(next); persistUI('fl:editor:propColl', next ? '1' : '0')
  }
  const resetPanels = () => {
    setPaletteW(200); saveSize('paletteW', 200)
    setPropertyW(400); saveSize('propertyW', 400)
    setPageWidth(440); saveSize('pageW', 440)
    setRunH(260); saveSize('runH', 260)
    setPaletteCollapsed(false); persistUI('fl:editor:palColl', '0')
    setPropCollapsed(false); persistUI('fl:editor:propColl', '0')
  }
  // 노드 선택이 풀리면 넓은 편집기를 닫는다. Esc·초점 관리는 공용 Modal이 담당한다.
  useEffect(() => {
    if (!propModal) return
    const unsub = useEditorStore.subscribe((s, prev) => { if (s.selectedId !== prev.selectedId && !s.selectedId) setPropModal(false) })
    return unsub
  }, [propModal])

  // 로딩 후 마운트되는 편집 영역을 관찰한다. 로그를 포함해 측정해야 드래그 중 상한이 바뀌지 않는다.
  const [bodySize, setBodySize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }))
  const measureBody = useCallback((body: HTMLDivElement | null) => {
    if (!body) return
    const measure = () => {
      const { width, height } = body.getBoundingClientRect()
      setBodySize({ width, height })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(body)
    return () => observer.disconnect()
  }, [])
  const { narrowEditor, propertyDrawer, resizeProperty, paletteW, maxPaletteW, propertyW, maxPropertyW, runH, maxRunH } = editorLayout({
    ...bodySize,
    paletteVisible: !paletteCollapsed,
    property: !selectedId ? 'absent' : propCollapsed ? 'collapsed' : 'open',
    paletteW: preferredPaletteW,
    propertyW: preferredPropertyW,
    runH: preferredRunH,
  })
  const paletteVisible = !paletteCollapsed && (!narrowEditor || floatingPaletteOpen)
  useEffect(() => { if (selectedId || !narrowEditor) setFloatingPaletteOpen(false) }, [selectedId, narrowEditor])

  // 새 워크플로의 빈 버전은 열 때 시작 노드가 생겨 dirty가 된다. 재진입 시 그 캐시로 방금 저장한 버전을 가리지 않는다.
  const flowQuery = useQuery({
    queryKey: ['flow', flowId], queryFn: () => flowsApi.get(flowId), enabled: !!flowId, gcTime: 0,
  })
  const returnToList = useCatalogReturn('flows', flowQuery.data?.folderId)
  // 워크스페이스 롤 합성 — 팀 flow 의 VIEWER 는 에디터도 읽기전용(전역 롤만 보던 갭: 백엔드 403 을 UI 로 선반영)
  const wsViewer = flowQuery.data?.myRole === 'VIEWER'
  const canEdit = canEditGlobal && !wsViewer
  const isViewer = isViewerGlobal || wsViewer
  const showingPage = canEdit && page.open
  const pageActive = useRef(showingPage)
  pageActive.current = showingPage
  const changeView = (open: boolean, requestedId = selectedId) => {
    setToolsOpen(false)
    setFloatingPaletteOpen(false)
    if (open !== showingPage && execution && !running && !runError) setShowLog(!open)
    const target = open && !showingPage && !running && requestedId && getGraph().nodes.find(node => node.id === requestedId && isInputStep(node))
    page.select(open, target ? { id: 'node:' + target.id, run: execution?.id } : undefined)
  }
  const selectPage = page.select
  const openPageResults = useCallback((source:string) => {
    setPropModal(false)
    setFloatingPaletteOpen(false)
    setShowLog(false)
    selectPage(true,{id:'results',run:execution?.id,source},false)
  }, [selectPage, execution?.id])
  const resultKeys = page.results.filter(item=>item?.node===selectedId && typeof item.key==='string').map(item=>item.key.trim())
  // 속성 패널/캔버스 메뉴 등 usePermissions 를 직접 보는 하위 컴포넌트를 위한 전파
  const setReadOnly = useEditorStore((s) => s.setReadOnly)
  useEffect(() => { setReadOnly(!canEdit) }, [canEdit, setReadOnly])

  // 실행 경과 → 캔버스 표시(노드 배지·엣지 애니메이션). 실행 결과는 다음 실행/그래프 로드까지 유지된다.
  useEffect(() => {
    const st = useEditorStore.getState()
    st.setRunView(computeRunView(execution, running && !!execution, st.nodes, st.edges))
  }, [execution, running])

  // 플로우 전환(뒤로가기/다른 플로우 열기) — 이전 플로우의 실행 상태가 새 캔버스에 비치지 않게 정리.
  // 진행 중이던 실행 루프/폴러는 중단 신호로 마감한다(백엔드 실행은 wait 타임아웃/자체 완료로 정리됨).
  useEffect(() => {
    return () => {
      stopRef.current?.abort()
      stopRef.current = null
      canvasEntry.current = false
      resumedRef.current = null
      setExecution(null)
      setResultGraph(undefined)
      setWaitStatus(null)
      setAskFields(undefined)
      inputResolverRef.current = null
      setPendingInput(null)
      closePlan()
      setRunning(false)
      setRunError(null)
    }
  }, [flowId, closePlan])

  // 노드 복사/붙여넣기(Ctrl/Cmd+C·V) — localStorage 클립보드라 다른 워크플로에 가서 붙여넣어도 된다.
  const [copyNote, setCopyNote] = useState<string | null>(null)
  useEffect(() => {
    if (!copyNote) return
    const t = setTimeout(() => setCopyNote(null), 2600)
    return () => clearTimeout(t)
  }, [copyNote])
  // Ctrl+S 저장 — 핸들러([] deps)가 최신 save 뮤테이션을 부를 수 있게 ref 로 연결(아래 save 정의 후 갱신)
  const saveShortcutRef = useRef<() => void>(() => {})
  useEffect(() => {
    // 단축키는 물리 키(e.code) 기준 — 한/영(IME) 한글 모드에서 e.key 가 'ㅊ'/'ㅍ'/'ㅋ' 로 바뀌어
    // Ctrl+C/V/Z 가 죽던 버그 수정(e.key 는 비QWERTY 배열 폴백으로 유지)
    const is = (e: KeyboardEvent, code: string, key: string) =>
      e.code === code || e.key === key || e.key === key.toUpperCase()
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement | null
      // 패널 폭 조절과 환경 선택에 쓴 키가 캔버스의 노드까지 움직이지 않게 한다.
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || tgt?.closest('[role="separator"], [role="dialog"], .fl-env-menu, .fl-env-switcher, .fl-switch-track')) return
      if (pageActive.current) {
        if ((e.ctrlKey || e.metaKey) && !e.altKey && is(e, 'KeyS', 's')) {
          e.preventDefault()
          saveShortcutRef.current()
        }
        return
      }
      const inField = !!(tgt?.isContentEditable || tgt?.closest('input, textarea, select, [role="textbox"], [contenteditable="true"], .cm-editor'))
      // Esc: 선택 해제 (입력 중 아닐 때)
      if (e.key === 'Escape' && !inField && !(e.ctrlKey || e.metaKey)) { useEditorStore.getState().selectNode(null); return }
      // ? : 단축키 도움말
      if (e.key === '?' && !inField && !(e.ctrlKey || e.metaKey)) { e.preventDefault(); setShortcutsOpen(true); return }
      if (canvasLocked && !inField) {
        if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) return
        if ((e.ctrlKey || e.metaKey) && (is(e,'KeyD','d') || is(e,'KeyV','v') || is(e,'KeyY','y') || is(e,'KeyZ','z'))) {
          e.preventDefault()
          return
        }
      }
      // 방향키: 선택 노드 그리드 단위 이동 (Shift=4칸)
      if (!inField && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        if (!useEditorStore.getState().nodes.some((n) => n.selected)) return // 선택 없으면 캔버스 팬에 양보
        e.preventDefault()
        const step = e.shiftKey ? 88 : 22
        useEditorStore.getState().nudgeSelection(
          e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
          e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0,
        )
        return
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      // Ctrl+S 저장 — 입력 필드 안에서도 동작. 브라우저 "페이지 저장" 다이얼로그는 항상 차단
      if (is(e, 'KeyS', 's')) {
        e.preventDefault()
        saveShortcutRef.current()
        return
      }
      if (inField) return
      if (is(e, 'KeyC', 'c')) {
        if (window.getSelection()?.toString()) return // 텍스트 선택 복사 우선
        const n = useEditorStore.getState().copySelection()
        if (n > 0) setCopyNote(`노드 ${n}개 복사됨 — 다른 워크플로에서도 Ctrl+V`)
      } else if (is(e, 'KeyV', 'v')) {
        const n = useEditorStore.getState().pasteClipboard()
        if (n > 0) {
          e.preventDefault()
          setCopyNote(`노드 ${n}개 붙여넣음`)
        }
      } else if (is(e, 'KeyZ', 'z')) {
        e.preventDefault()
        if (e.shiftKey) useEditorStore.getState().redo()
        else useEditorStore.getState().undo()
      } else if (is(e, 'KeyY', 'y')) {
        e.preventDefault()
        useEditorStore.getState().redo()
      } else if (is(e, 'KeyD', 'd')) { // 선택 노드 복제
        e.preventDefault()
        const n = useEditorStore.getState().duplicateSelection()
        if (n > 0) setCopyNote(`노드 ${n}개 복제됨`)
      } else if (is(e, 'KeyF', 'f')) { // 노드 검색
        e.preventDefault()
        setSearchOpen(true)
      } else if (is(e, 'KeyA', 'a')) { // 전체 선택
        e.preventDefault()
        useEditorStore.getState().selectAll()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canvasLocked])
  const canUndo = useEditorStore((s) => s.past.length > 0)
  const canRedo = useEditorStore((s) => s.future.length > 0)
  const undo = useEditorStore((s) => s.undo)
  const redo = useEditorStore((s) => s.redo)

  const hydratedFlowRef = useRef<string | null>(null)
  useEffect(() => {
    if (flowQuery.data) {
      const current = useEditorStore.getState()
      if (hydratedFlowRef.current === flowQuery.data.id && current.flowId === flowQuery.data.id && current.dirty) return
      hydratedFlowRef.current = flowQuery.data.id
      loadGraph(flowQuery.data.id, flowQuery.data.name, flowQuery.data.graph, flowQuery.data.currentVersion)
    }
  }, [flowQuery.data, loadGraph])

  const reloadSavedGraph = async (snapshot: FlowGraph = getGraph()) => {
    const before = JSON.stringify(snapshot)
    const result = await flowQuery.refetch()
    if (!result.data || !isCurrentEditor()) return
    if (useEditorStore.getState().dirty && JSON.stringify(getGraph()) !== before) {
      toast('불러오는 동안 추가한 변경을 유지했습니다. 최신 버전을 불러오려면 다시 선택하세요.', 'info')
      return
    }
    loadGraph(result.data.id, result.data.name, result.data.graph, result.data.currentVersion)
  }

  // 현재 플로우의 저장된 실행 입력을 로드 — {{ 키@input }} 바인딩 소스 + onRun 이 주입
  useEffect(() => { loadRunInput(flowId) }, [flowId, loadRunInput])
  useEffect(() => { void ensureEnvLoaded().catch(() => {}) }, [ensureEnvLoaded])

  // 에이전트 실행은 화면을 닫아도 계속된다. 브라우저의 사용자 입력 대기는 별도로 안내한다.
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (execution?.pendingInput || execution?.pendingForm) { e.preventDefault(); e.returnValue = '' }
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [execution?.pendingInput, execution?.pendingForm])

  const save = useMutation({
    mutationFn: async () => {
      if (!isCurrentEditor()) throw new Error('작업 공간이 변경되었습니다. 현재 워크플로에서 다시 저장하세요.')
      if (pendingSaveRef.current?.flowId === flowId) return pendingSaveRef.current.promise
      const graph = structuredClone(getGraph())
      const promise = flowsApi.saveVersion(flowId, { graph }).then((version) => ({ flowId, graph, version }))
      pendingSaveRef.current = { flowId, promise }
      try { return await promise }
      finally { if (pendingSaveRef.current?.promise === promise) pendingSaveRef.current = null }
    },
    onSuccess: (saved) => {
      if (!isCurrentEditor() || saved.flowId !== flowId) return
      if (JSON.stringify(getGraph()) === JSON.stringify(saved.graph)) markSaved(saved.version.versionNo)
      presence.sendSaved()
    },
    onError: (e) => {
      if (!isCurrentEditor()) return
      if (isAxiosError(e) && e.response?.status === 409) setSaveConflict(true)
      // 서버 메시지(403 "viewer 롤은 조회만 가능합니다" 등)를 그대로 — raw axios 문구만 나오던 갭 수정
      else toast(`저장 실패: ${isAxiosError(e) ? ((e.response?.data as { message?: string })?.message ?? e.message) : e instanceof Error ? e.message : e}`, 'error')
    },
  })
  const { navigateSaved } = useUnsavedNavigation({ dirty, saving: save.isPending, label: '워크플로' })
  const generated = useEditorStore(s => {
    const { reachable } = getReachInfoCached(s.nodes, s.edges)
    return s.nodes.some(n => reachable.has(n.id) && (isInputStep(n.data as unknown as GraphNode) || usesApp(n.data as unknown as GraphNode)))
  })
  const needsPageInput = page.fields.length ? runDefaults(page.fields, savedInputs).needsInput
    : generated && !!inputSteps(getGraph()).direct
  const focused = showingPage && page.focused && generated
  const restoring = !!resumeExecutionId && !execution && !runError && !running && canEdit
  const newPage = showingPage && !page.attached && !generated && (hasTask || page.dirty)
  const manualSave = () => {
    if (!canEdit || save.isPending || planOpen || (showingPage && running) || (!dirty && !newPage)) return
    if (page.apply('save', generated || !hasTask) && useEditorStore.getState().dirty) save.mutate()
  }
  // Ctrl+S 가 최신 상태(dirty/isPending)를 보고 저장하게 매 렌더 갱신 — 저장 버튼과 동일 조건
  useEffect(() => {
    saveShortcutRef.current = manualSave
  })
  // 자동 저장 — 켜져 있으면 dirty 후 1.5초 뒤 저장(연속 편집은 debounce). 편집 권한/저장중 아닐 때만.
  useEffect(() => {
    if (!autosave || !canEdit || !graphDirty || page.dirty || save.isPending) return
    const t = setTimeout(() => { if (useEditorStore.getState().dirty) save.mutate() }, 1500)
    return () => clearTimeout(t)
  }, [autosave, canEdit, graphDirty, page.dirty, save])

  const focusAddress = useCallback((nodeId: string) => {
    focusNode(nodeId)
    setPropCollapsed(false)
    requestAnimationFrame(()=>{
      const state = useEditorStore.getState()
      if (state.flowId!==flowId || state.selectedId!==nodeId || state.readOnly) return
      const field = document.querySelector<HTMLElement>('[data-http-address="'+CSS.escape(nodeId)+'"] [role="textbox"][contenteditable="true"]')
      if (!field || field.closest('[inert]')) return
      field.focus({preventScroll:true})
      field.scrollIntoView({block:'nearest'})
    })
  }, [flowId,focusNode])
  // 목록에서 누른 주소 수정은 해당 버전의 같은 빈 요청으로만 이동한다.
  const addressVisit = useRef<string | undefined>(undefined)
  const requestedAddress = location.state?.missingHttpAddress
  useEffect(()=>{
    if (!canEdit || showingPage || !flowQuery.data || typeof requestedAddress!=='string' || addressVisit.current===location.key) return
    addressVisit.current = location.key
    const node = missingRequiredHttpAddress(getGraph())
    if (node?.id === requestedAddress) focusAddress(node.id)
  }, [canEdit,showingPage,flowQuery.data,requestedAddress,location.key,getGraph,focusAddress])
  const requestReady = () => {
    const node = missingRequiredHttpAddress(getGraph())
    if (!node) return true
    if (showingPage) changeView(false)
    focusAddress(node.id)
    toast((node.name || 'API 호출') + ' · ' + addressPrompt(node),'info')
    return false
  }
  const startPlan = (input?: RunRequest['input'], answer?: FirstAnswer) => {
    if (planOpen || running || !hasTask || !canEdit || !requestReady()) return
    const activeNodes = reachableNodes(getGraph())
    const invalidApp = activeNodes.find(node => schemeIssue(node))
    if (invalidApp) {
      toast(schemeIssue(invalidApp)!, 'error')
      if (showingPage) page.select(true, undefined, false)
      else { focusNode(invalidApp.id); setPropCollapsed(false) }
      return
    }
    const issue = inputIssue(activeNodes)
    if (issue) {
      toast(issue.message, 'error')
      if (showingPage) page.select(true, { id: 'node:' + issue.nodeId, run: execution?.id }, false)
      else {
        focusNode(issue.nodeId)
        setPropCollapsed(false)
      }
      return
    }
    if (!page.apply('run')) return
    setPageInput(input)
    setFirstAnswer(answer)
    setPlanOpen(true)
  }
  const openRunInput = (id: string) => {
    canvasEntry.current = true
    setShowLog(false)
    page.select(true, { id, run: execution?.id }, true)
  }
  const runFromCanvas = (forceInput: boolean) => {
    if (!hasTask || planOpen || running || !canEdit || askFields || !requestReady()) return
    canvasEntry.current = true
    const screen = page.runScreen()
    if (!screen) return
    if (!screen.fields.length) {
      if (forceInput) { setRunInputOpen(true); return }
      const direct = generated && inputSteps(getGraph()).direct
      if (direct) openRunInput('node:' + direct.node.id)
      else startPlan()
      return
    }
    const { needsInput, values } = runDefaults(screen.fields, activeInputVars())
    if (needsInput || forceInput) setAskFields({ flowId, screen, initial: values })
    else startPlan(values)
  }
  const onRun = () => runFromCanvas(false)
  const executeRun = async (existingExecutionId?: string, agentDependencies?: RunRequest['agentDependencies'], agentEnvironments?: RunRequest['agentEnvironments'], submitted?: RunRequest['input'], first?: FirstAnswer) => {
    if (!canEdit || !isCurrentEditor() || stopRef.current) return
    // 페이지에서 보낸 값과 결과는 폼에 남긴다. 상세 실행 로그는 하단에서 펼친다.
    setShowLog(!showingPage || (!existingExecutionId && submitted === undefined))
    resumedRef.current = existingExecutionId ?? null
    setRunning(true)
    setRunError(null)
    setExecution(null)
    setNodeTest(null)
    setWaitStatus(null)
    const stop = new AbortController()
    stopRef.current = stop
    const setWaitingNode = useEditorStore.getState().setWaitingNode
    const canContinue = () => isCurrentEditor() && stopRef.current === stop
    const inspected = runContext.current
    const plannedGraph = JSON.stringify(getGraph())
    const envName = activeEnvName()
    const envSource = activeEnvSource() ?? scope.current.origin
    let started = false
    let errorPhase: 'preparing' | 'tracking' = existingExecutionId ? 'tracking' : 'preparing'
    try {
      if (!existingExecutionId) await prepareForRun()
      if (!canContinue() || stop.signal.aborted) return
      // 이미 진행 중인 저장을 먼저 합류한다. 그 사이 추가 편집은 아래에서 별도로 저장한다.
      if (!existingExecutionId && pendingSaveRef.current?.flowId === flowId) await save.mutateAsync()
      if (!canContinue() || stop.signal.aborted) return
      // 화면에서 확인한 그래프와 같은 버전만 실행한다. 다른 편집자의 최신 저장본을 자동 실행하지 않는다.
      let versionNo: number | undefined
      if (!existingExecutionId) {
        const changed = '실행 준비 중 워크플로가 변경되었습니다. 실행 계획을 다시 확인하세요.'
        if (JSON.stringify(getGraph()) !== plannedGraph) throw new Error(changed)
        if (useEditorStore.getState().dirty) {
          const saved = await save.mutateAsync()
          if (!canContinue() || stop.signal.aborted) return
          if (JSON.stringify(saved.graph) !== plannedGraph || JSON.stringify(getGraph()) !== plannedGraph) throw new Error(changed)
        }
        const state = useEditorStore.getState()
        if (state.dirty || state.savedVersion == null) throw new Error(changed)
        versionNo = state.savedVersion
      }

      // 비동기 실행: POST 는 즉시 RUNNING 을 반환하고, 이 루프가 폴링 드라이버가 된다 —
      // 폴링 스냅샷이 실행 경과 애니메이션(runView)도 함께 구동한다(별도 baseline 폴러 불필요).
      // pending(브라우저 협업 지점)을 만나면 처리 후 resume(즉시 반환) → 다시 폴링으로 다음 상태를 감지.
      // 활성 환경(dev/staging/prod)의 변수 + 실행 입력을 주입 — 백엔드가 `{{ 키@env }}`/`{{ 키@input }}` 로 해석한다.
      if (!existingExecutionId && (inspected.environment !== runContext.current.environment ||
          inspected.remoteKey !== runContext.current.remoteKey || envName !== activeEnvName())) {
        throw new Error('저장 중 계정이나 실행 환경이 바뀌었습니다. 확인 후 다시 실행하세요.')
      }
      const inputVars = submitted ?? activeInputVars()
      const body: RunRequest = {
        agentDependencies, agentEnvironments, versionNo, envSource,
        resourceWorkspaceId: 'public', resourceIdentity: scope.resourceIdentity,
        ...(envSource === 'local' ? { env: activeEnvVars() } : {}),
      }
      if (Object.keys(inputVars).length) body.input = inputVars
      if (envName) body.envName = envName // 시크릿 환경 스코프 선택(공통 위에 오버레이)
      // 사용자가 실행 도중 노드를 편집해도 이미 시작한 실행의 결과 매핑은 그대로 둔다.
      const graph = getGraph()
      errorPhase = 'tracking'
      let detail = existingExecutionId ? await runsApi.get(existingExecutionId) : await runsApi.run(flowId, Object.keys(body).length ? body : undefined)
      if (!canContinue()) return
      if (detail.flowId !== flowId || !detail.id || (existingExecutionId && detail.id !== existingExecutionId)) {
        throw new Error('실행 정보가 이 워크플로와 일치하지 않습니다.')
      }
      started = true
      const id = detail.id
      const fresh = !existingExecutionId || claimBrowserStart(qc, scope.remoteKey, flowId, id)
      const readRun = async () => {
        const next = await runsApi.get(id)
        if (next.id !== id || next.flowId !== flowId) throw new Error('다른 실행의 응답은 처리하지 않습니다.')
        return next
      }
      if (!existingExecutionId && !showingPage && graph.nodes.some(usesApp)) {
        page.select(true, undefined, true)
        setShowLog(false)
      }
      setResultGraph(graph)
      setExecution(detail)
      // 첫 화면에서 입력한 값도 기존 실행의 해당 입력 노드에서만 한 번 재개한다.
      let ready = existingExecutionId ? undefined : first
      // 응답 직후 짧게 같은 대기 스냅샷이 보여도 이미 제출한 단계는 다시 요청하지 않는다.
      const answered = new Set<string>()
      let guard = 0
      let waitBannerNode: string | null = null
      let pollFailures = 0 // 연속 폴링 실패(백엔드 재시작 등 일시 장애) — 임계까지는 추적 유지(P2 내구성)
      // 중단하거나 다른 워크플로로 이동하면 입력 대기도 즉시 해제한다.
      const aborted = new Promise<'__abort__'>((resolve) => {
        if (stop.signal.aborted) resolve('__abort__')
        else stop.signal.addEventListener('abort', () => resolve('__abort__'), { once: true })
      })
      let until = Date.now() + 15 * 60_000
      while (guard++ < 1800) {
        if (Date.now() >= until || guard >= 1800) throw new Error("상태 조회를 멈췄습니다. 실행 기록을 확인하세요.")
        if (!canContinue()) break
        if (detail.status !== 'RUNNING' && detail.status !== 'WAITING' && detail.status !== 'PENDING') break // 종료(SUCCEEDED/FAILED/CANCELLED)

        // ⏹ 중단 — pending 지점이면 그 노드를 중단 사유로 재개해 CANCELLED 로 마감.
        // (노드 실행 도중이면 취소 API 가 없어 백엔드는 이어 진행 — 화면만 멈춘다)
        if (stop.signal.aborted) {
          // 플로우 전환으로 인한 abort 면 UI 갱신은 새 플로우 몫 — 취소 resume 만 보내고 화면은 안 건드린다
          const switched = flowIdRef.current !== flowId
          if (switched || detachedRef.current) break
          // 최신 스냅샷으로 pending 노드를 다시 확인 — 마지막 폴링 이후 다음 대기 지점으로 넘어갔을 수 있어
          // 낡은 nodeId 로 resume 하면 claim 이 어긋나 취소가 무산된다(실패는 무시하고 기존 값 폴백)
          try { detail = await readRun() } catch { /* 스냅샷 갱신 실패 — 기존 detail 사용 */ }
          if (!canContinue()) break
          const nodeId = detail.pendingAgent?.nodeId ?? detail.pendingForm?.nodeId ?? detail.pendingWait?.nodeId ?? detail.pendingInput?.nodeId ?? detail.pendingClient?.nodeId
          if (nodeId && !answered.has(nodeId)) {
            await runsApi.resume(detail.id, { nodeId, error: '실행이 중단되었습니다.', aborted: true })
            // 취소 확정(비동기 재개)을 짧게 폴링 — 같은 플로우를 계속 보고 있을 때만 화면 반영
            if (!switched) {
              for (let i = 0; i < 20; i++) {
                await sleep(300)
                detail = await readRun()
                if (!canContinue()) return
                setExecution(detail)
                if (detail.status !== 'RUNNING' && detail.status !== 'WAITING' && detail.status !== 'PENDING') break
              }
            }
          }
          break
        }

        if (detail.pendingAgent) {
          // Native Dispatcher owns agent tasks, including retries and durable result acknowledgement.
          setWaitingNode(detail.pendingAgent.nodeId)
        } else if (detail.pendingInput && !answered.has(detail.pendingInput.nodeId)) {
          const pi = detail.pendingInput
          const deadline = Date.parse(detail.waitDeadline ?? '')
          // 사용자가 답하는 동안에는 폴링하지 않는다. 입력 제한은 서버 시간을 따른다.
          const remaining = Number.isFinite(deadline) ? deadline - Date.now() : 300000
          let timer: number | undefined
          const answer = ready
          ready = undefined
          setWaitingNode(pi.nodeId)
          const values = remaining <= 0 ? '__expired__' : answer && answerMatches(answer, pi) ? answer.values :
            await Promise.race([askInput(pi), aborted, new Promise<'__expired__'>(resolve => {
              timer = window.setTimeout(() => resolve('__expired__'), remaining)
            })]).finally(() => window.clearTimeout(timer))
          if (!canContinue()) return
          setWaitingNode(null)
          if (values === '__expired__') {
            resolveInput(null)
            until = Date.now() + 15 * 60_000
            // 서버의 마감 작업이 기록에 반영되는 짧은 시간만 기다린다. 만료된 값을 보내지 않는다.
            for (let i = 0; i < 5; i++) {
              await sleep(300, stop.signal)
              if (!canContinue() || stop.signal.aborted) break
              detail = await readRun()
              if (!canContinue()) return
              setExecution(detail)
              if (detail.pendingInput?.nodeId !== pi.nodeId) break
            }
            if (!stop.signal.aborted && detail.pendingInput?.nodeId === pi.nodeId) throw new Error('입력 대기 시간이 지났습니다. 실행 기록을 확인하세요.')
            continue
          }
          if (values === '__abort__') { resolveInput(null); continue } // 루프 상단 중단 처리로
          const next = await runsApi.resume(detail.id, values === null
            ? { nodeId: pi.nodeId, error: '사용자가 입력을 취소했습니다.', aborted: true }
            : { nodeId: pi.nodeId, formValues: values })
          if (!canContinue()) return
          if (next.id !== detail.id || next.flowId !== flowId) throw new Error('입력 결과의 실행 정보가 일치하지 않습니다.')
          answered.add(pi.nodeId)
          until = Date.now() + 15 * 60_000
          detail = next
          setExecution(next)
          continue
        } else if (detail.pendingForm || detail.pendingClient) {
          const pending = detail.pendingForm ?? detail.pendingClient!
          if (!fresh && !answered.size) {
            // 새로고침이나 복사한 URL만으로 창을 열거나 외부 요청을 다시 보내지 않는다.
            navigate(at('/result/' + id, scope.current), { replace: true, state: { from: 'history' } })
            return
          }
          if (!answered.has(pending.nodeId)) {
            answered.add(pending.nodeId)
            let body: ResumeRequest
            if (detail.pendingForm) {
              const pf = detail.pendingForm
              const display = graph.nodes.find(n => n.id === pf.nodeId)?.formDisplay
              const error = display === 'iframe' ? openFormIframe(pf) : openFormPopup(pf)
              body = error ? { nodeId: pf.nodeId, error } : { nodeId: pf.nodeId, popupOpened: true }
            } else {
              body = await callClientRequest(detail.pendingClient!)
            }
            if (!canContinue()) return
            if (body.nodeId !== pending.nodeId) throw new Error('브라우저 응답의 노드가 다릅니다.')
            const next = await runsApi.resume(id, body)
            if (!canContinue()) return
            if (next.id !== id || next.flowId !== flowId) throw new Error('브라우저 응답의 실행 정보가 다릅니다.')
            detail = next
            setExecution(next)
            continue
          }
        }

        if (!canContinue()) return

        // wait 배너/펄스 — pendingWait 가 보이는 동안 유지(콜백/타임아웃은 백엔드가 자가 재개)
        const pw = detail.pendingWait
        if (pw?.nodeId && pw.nodeId !== waitBannerNode) {
          waitBannerNode = pw.nodeId
          setWaitingNode(pw.nodeId)
          setWaitStatus({
            nodeId: pw.nodeId,
            nodeName: pw.nodeName,
            receiveUrl: pw.receiveUrl ?? null,
            deadline: detail.waitDeadline ? Date.parse(detail.waitDeadline) : Date.now() + pw.timeoutSec * 1000,
          })
        } else if (!pw && waitBannerNode) {
          waitBannerNode = null
          setWaitStatus(null)
          setWaitingNode(null)
        }

        await sleep(detail.pendingWait || detail.pendingAgent ? 1300 : Math.min(2000, 400 + guard * 35), stop.signal)
        if (stop.signal.aborted) continue // 루프 상단의 중단 처리로
        // 폴링 GET 은 일시 장애(백엔드 재시작 등)를 견딘다 — 실행은 DB 에 내구(P2)하므로 몇 번 실패해도
        // 마지막 스냅샷을 유지하고 계속 폴링, 연속 임계 초과 시에만 포기(재시작 중 추적 유실 방지).
        try {
          const next = await readRun()
          if (!canContinue()) return
          pollFailures = 0
          detail = next
          setExecution(detail)
        } catch (e) {
          if (++pollFailures >= 10) throw e
        }
      }
    } catch (e) {
      if (!canContinue()) return
      const message = String(isAxiosError(e) ? (e.response?.data as { message?: string })?.message ?? e.message : e instanceof Error ? e.message : e)
      const explicitRejection = isAxiosError(e) && [400, 403, 404, 409, 422].includes(e.response?.status ?? 0)
      if (!existingExecutionId && !stop.signal.aborted && explicitRejection && !started) errorPhase = 'preparing'
      setRunError({ message, phase: errorPhase })
      setShowLog(!showingPage || errorPhase === 'preparing')
      // 저장 409 는 save.onError 가 충돌 다이얼로그로 안내 — 여기선 중복 토스트만 피한다
      if ((!showingPage || errorPhase === 'preparing') && !(isAxiosError(e) && e.response?.status === 409)) {
        toast(errorPhase === 'preparing' ? `실행 준비 실패: ${message}` : `실행 요청·조회 오류: ${message} — 실행 이력에서 상태를 확인할 수 있습니다.`, 'error')
      }
    } finally {
      if (canContinue()) {
        stopRef.current = null
        setWaitingNode(null)
        setWaitStatus(null)
        inputResolverRef.current = null
        setPendingInput(null)
        setRunning(false)
      }
    }
  }

  // 같은 실행을 새로고침해도 시작 요청을 반복하지 않는다. 같은 편집기 안에서 replace하며 입력 데이터나 환경은 넣지 않는다.
  // 새로고침 후에는 이미 생성한 실행을 조회하고 재개한다. 업무를 다시 시작하지 않는다.
  const replaceRun = useCallback((id: string | null, view: 'page' | 'run' | 'flow') => {
    const params = new URLSearchParams(location.search)
    if (id) params.set('execution', id)
    else params.delete('execution')
    if (view === 'flow') params.delete('view')
    else params.set('view', view)
    const search = '?' + params.toString()
    if (location.search === search) return
    resumedRef.current = id
    navigateSaved(location.pathname + search + location.hash, { replace: true, state: location.state })
  }, [location, navigateSaved])
  useEffect(() => {
    if (!generated || !canEdit || !page.visited || restoring || !flowQuery.data || (execution && execution.flowId !== flowId)) return
    // 사용자 입력, 결과, 조회 장애 모두 같은 실행에 다시 들어온다. 입력값은 URL에 넣지 않는다.
    const id = execution?.id ?? (running || runError ? resumedRef.current : null)
    replaceRun(id, focused ? 'run' : showingPage ? 'page' : 'flow')
  }, [showingPage, execution, flowId, generated, page.visited, canEdit, focused, restoring, flowQuery.data, running, runError, resumeExecutionId, replaceRun])
  const resetPageRun = () => {
    if (running || planOpen || restoring) return
    setExecution(null)
    setResultGraph(undefined)
    setShowLog(false)
    setRunError(null)
    replaceRun(null, focused ? 'run' : 'page')
  }

  // ⏹ 실행 중단 — wait 대기를 즉시 해제하고 실행을 CANCELLED 로 마감한다.
  const onStop = () => stopRef.current?.abort()
  useEffect(() => {
    if (!resumeExecutionId || !flowQuery.data || !canEdit || resumedRef.current === resumeExecutionId || stopRef.current) return
    resumedRef.current = resumeExecutionId
    if (!validId(resumeExecutionId)) {
      setRunError({ phase: 'tracking', message: '실행 주소를 확인하세요.' })
      return
    }
    void executeRun(resumeExecutionId)
    // 실행 식별자당 한 번 연결한다. 조회 갱신은 실행 루프가 담당한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeExecutionId, flowQuery.data, canEdit])

  const trackingError = runError?.phase === 'tracking'
  const failureVisit = useRef<string | undefined>(undefined)
  const failedNode = location.state?.failedNode
  useEffect(() => {
    if (typeof failedNode !== 'string' || !canEdit || showingPage || running || execution?.status !== 'FAILED' ||
        execution.id !== resumeExecutionId || failureVisit.current === execution.id ||
        !flowQuery.data?.currentVersionId || flowQuery.data.currentVersionId !== execution.flowVersionId) return
    if (!execution.nodes.some(n => n.nodeId === failedNode && n.status === 'FAILED') ||
        !getGraph().nodes.some(n => n.id === failedNode)) return
    failureVisit.current = execution.id
    focusNode(failedNode)
    setPropCollapsed(false)
  }, [failedNode, canEdit, showingPage, running, execution, resumeExecutionId, flowQuery.data, getGraph, focusNode])
  const canLinkPage = canEdit && !canvasLocked && !running && !planOpen && !save.isPending
  const resultVisit = useRef<string | undefined>(undefined)
  const requestedResult = location.state?.resultSource
  useEffect(() => {
    if (!requestedResult || !canLinkPage || !showingPage || !execution || !flowQuery.data || page.focused ||
        requestedResult.execution !== execution.id || resumeExecutionId !== execution.id || resultVisit.current === execution.id) return
    resultVisit.current = execution.id
    const source = resultOutputs(flowQuery.data, execution, canEdit).find(n => n.id === requestedResult.node)
    if (source) openPageResults(source.id)
  }, [requestedResult, canLinkPage, showingPage, execution, flowQuery.data, page.focused, resumeExecutionId, canEdit, openPageResults])
  const previewInput = canLinkPage && !restoring && !trackingError ? (nodeId: string) => {
    setPropModal(false)
    setShowLog(false)
    changeView(true, nodeId)
  } : undefined
  const recoverId = execution?.id ?? (resumedRef.current && validId(resumedRef.current) ? resumedRef.current : null)
  const recovery = trackingError && <section className="wk wk-card ip-recover" role="alert">
    <h1>실행 상태를 확인하지 못했습니다</h1>
    <p>중복 요청을 피하려면 진행 상황을 먼저 확인하세요.</p>
    <div className="wk-actions">
      <Link className="wk-btn" to={at('/activity?flow=' + flowId, scope.current)}>실행 기록</Link>
      {recoverId && <button type="button" className="wk-btn primary" onClick={() => void executeRun(recoverId)}>상태 다시 확인</button>}
    </div>
  </section>
  if (flowQuery.isLoading) return <div style={{ padding: 40, color: 'var(--fl-text-muted)' }}>불러오는 중…</div>
  if (flowQuery.isError) return <div role="alert" style={{ padding: 40, display: 'grid', gap: 12, justifyItems: 'start' }}><strong style={{ color: 'var(--fl-fail)' }}>워크플로를 불러오지 못했습니다.</strong><span>{flowQuery.error instanceof Error ? flowQuery.error.message : '연결 상태와 접근 권한을 확인하세요.'}</span><button style={ghostBtn} onClick={() => void flowQuery.refetch()} disabled={flowQuery.isFetching}>{flowQuery.isFetching ? '불러오는 중…' : '다시 불러오기'}</button><Link to={returnToList.to} state={returnToList.state}>워크플로 목록으로</Link></div>

  return (
      <div className="fl-editor-workbench" style={{ height: '100dvh', display: 'flex', flexDirection: 'column', background: 'var(--fl-bg)', overflowY: 'auto' }}>
      {focused ? <RunHeader back={returnToList} name={flowName} graph={getGraph()} busy={running || planOpen || restoring}
        onBack={canvasEntry.current ? () => changeView(false) : undefined}
        onEdit={() => page.select(true, undefined, false)}/> : <header className="fl-editor-header">
        <div className="fl-editor-heading">
        <Link to={returnToList.to} state={returnToList.state} className="fl-editor-brand" aria-label="FlowLink 워크플로 목록"><AppIcon name="flow" size={26} /><b>FlowLink</b></Link>
        {/* 출발 목록으로 복귀하며, 직접 진입한 경우 소속 폴더를 사용한다. */}
        <Link
          to={returnToList.to}
          state={returnToList.state}
          aria-label="워크플로 목록"
          style={{ textDecoration: 'none', color: 'var(--fl-text-muted)', fontSize: 18 }}
        ><AppIcon name="arrowLeft" size={17} /></Link>
        {canEdit && <div className="fl-view-switch" role="group" aria-label="편집 화면" onKeyDown={event => {
          if (['Delete', 'Backspace'].includes(event.key)) { event.stopPropagation(); return }
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || event.nativeEvent.isComposing) return
          event.preventDefault()
          event.stopPropagation()
          const open = event.key === 'ArrowRight' || event.key === 'End'
          changeView(open)
          event.currentTarget.querySelectorAll('button')[open ? 1 : 0]?.focus()
        }}>
          <button type="button" aria-pressed={!showingPage} onClick={() => changeView(false)}><AppIcon name="flow" size={15}/>워크플로</button>
          <button type="button" aria-pressed={showingPage} title="페이지 미리보기 및 편집" onClick={() => changeView(true)}><AppIcon name="file" size={15}/>페이지{page.dirty && !showingPage && <i aria-label="초안 있음"/>}</button>
        </div>}
        <span title={`${scope.current.name} · ${scope.current.id}`} style={{ maxWidth: 230, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12, color: 'var(--fl-text-muted)' }}>{scope.current.name} <span style={{ color: 'var(--fl-primary)' }}> / </span></span>
        <input
          aria-label="워크플로 이름"
          className="fl-name-input"
          value={flowName}
          readOnly={!canEdit}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (!e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229 && (e.key === 'Enter' || e.key === 'Escape')) (e.target as HTMLInputElement).blur() }}
          title={`워크플로 이름 — 눌러서 편집 · ${scope.current.origin === 'local' ? '내 PC' : '서버'} 저장 · 노드 ${nodeCount}개`}
          style={{ fontFamily: 'var(--fl-font-head)', fontWeight: 600, fontSize: 16, border: '1px solid transparent', borderRadius: 'var(--fl-radius-sm)', padding: '6px 8px', background: 'transparent', color: 'var(--fl-text)', flex: '1 1 140px', minWidth: 120, maxWidth: 280 }}
        />
        <span role="status" style={{ fontSize: 12, color: save.isError && dirty ? 'var(--fl-fail)' : dirty ? 'var(--fl-put)' : 'var(--fl-text-muted)' }}>{save.isPending ? '저장 중…' : save.isError && dirty ? '저장 실패 · 다시 저장하세요' : dirty ? '● 미저장' : untouchedSeed ? '새 초안' : '✓ 저장됨'}</span>
        {isViewer && (
          <span title="viewer 역할은 조회만 가능합니다 — 저장/실행이 비활성화됩니다"
            style={{ fontSize: 12, fontWeight: 600, color: 'var(--fl-waiting)', border: '1px solid var(--fl-waiting)', borderRadius: 'var(--fl-radius-pill)', padding: '2px 8px' }}>
            읽기 전용
          </span>
        )}
        {copyNote && <span role="status" style={{ fontSize: 12, color: 'var(--fl-primary)', fontWeight: 600 }}>{copyNote}</span>}
        <IssueBadge onAddress={canEdit ? id=>{
          if (showingPage) changeView(false)
          focusAddress(id)
        } : undefined}/>
        <PresenceAvatars />
        </div>
        <div className="fl-editor-toolbar" role="toolbar" aria-label="워크플로 편집과 실행">
        {canEdit && !showingPage && !paletteVisible && <button ref={paletteToggleRef} type="button" aria-expanded={paletteVisible} aria-controls="editor-palette" onClick={() => {
          setFloatingPaletteOpen(narrowEditor); setPaletteCollapsed(false); persistUI('fl:editor:palColl','0')
          requestAnimationFrame(() => document.querySelector<HTMLInputElement>('#editor-palette input')?.focus())
        }} style={ghostBtn} title="노드 추가"><AppIcon name="plus" size={16} />노드 추가</button>}
        {showingPage && !running && (canUndo || canRedo) && <div className="ip-history" role="group" aria-label="노드 편집 기록">
          <button type="button" aria-label="노드 편집 되돌리기" title="노드 편집 되돌리기" disabled={!canUndo || save.isPending || planOpen} onClick={undo}><AppIcon name="undo" size={16}/></button>
          <button type="button" aria-label="노드 편집 다시 적용" title="노드 편집 다시 적용" disabled={!canRedo || save.isPending || planOpen} onClick={redo}><AppIcon name="redo" size={16}/></button>
        </div>}
        <EnvSwitcher disabled={running || planOpen} compact />
        <RequestLocations onSelect={id => {
          if (showingPage) changeView(false)
          focusNode(id)
          setPropCollapsed(false)
          persistUI('fl:editor:propColl', '0')
        }}/>
        {!showingPage && <div className="fl-editor-tools" style={{ display: 'flex', gap: 6, position: 'relative', alignItems: 'center', flex: 1 }}>
          <button onClick={undo} disabled={!canEdit || canvasLocked || !canUndo} aria-label="되돌리기" title="되돌리기 (Ctrl+Z)" style={{ ...ghostBtn, padding: '8px 11px', opacity: canUndo ? 1 : 0.4 }}><AppIcon name="undo" size={16} /></button>
          <button onClick={redo} disabled={!canEdit || canvasLocked || !canRedo} aria-label="다시 적용" title="되돌린 편집 다시 적용 (Ctrl+Shift+Z)" style={{ ...ghostBtn, padding: '8px 11px', opacity: canRedo ? 1 : 0.4 }}><AppIcon name="redo" size={16} /></button>
          <button onClick={() => setToolsOpen((v) => !v)} title="작업 도구" aria-label="도구 메뉴" style={{ ...ghostBtn, padding: '8px 11px' }}><AppIcon name="more" size={16} /><span className="fl-editor-tool-label">작업 도구</span></button>
          {toolsOpen && (
            <>
              <div style={{ position: 'fixed', inset: 0, zIndex: 90 }} onClick={() => setToolsOpen(false)} />
              <div style={toolsMenu}>
                <div style={{ ...toolItem, color: 'var(--fl-text-muted)' }}>노드 {nodeCount}개 · {scope.current.origin === 'local' ? '내 PC' : '서버'}에 저장</div>
                <button style={toolItem} disabled={!canEdit || canvasLocked} onClick={arrangeCanvas}>자동 정렬</button>
                <div role="separator" style={toolSep} />
                <button style={toolItem} disabled={!canEdit || canvasLocked} onClick={() => { setImportTab('workflow'); setToolsOpen(false) }}>가져오기 · 워크플로 / API / cURL</button>
                <button style={toolItem} onClick={() => { setWorkflowIO('export'); setToolsOpen(false) }}>내보내기</button>
                <div role="separator" style={toolSep} />
                <button style={toolItem} disabled={!canEdit || canvasLocked} onClick={() => { setAllCollapsed(true); setToolsOpen(false) }}>모두 접기</button>
                <button style={toolItem} disabled={!canEdit || canvasLocked} onClick={() => { setAllCollapsed(false); setToolsOpen(false) }}>모두 펴기</button>
                <div role="separator" style={toolSep} />
                <button style={{ ...toolItem, opacity: canEdit && !running ? 1 : 0.4 }} disabled={!canEdit || running} onClick={() => { onRun(); setToolsOpen(false) }}>다시 실행</button>
                <button style={{ ...toolItem, opacity: canEdit && !running ? 1 : 0.4 }} disabled={!canEdit || running} onClick={() => { runFromCanvas(true); setToolsOpen(false) }}>입력값과 함께 실행</button>
                <button style={toolItem} onClick={() => { toggleZen(); setToolsOpen(false) }}>{zen ? '집중 모드 끄기' : '집중 모드'}</button>
                <button style={toolItem} onClick={() => { setSearchOpen(true); setToolsOpen(false) }}>노드 검색 (Ctrl+F)</button>
                <div role="separator" style={toolSep} />
                <button style={toolItem} onClick={() => { setVersionsOpen(true); setToolsOpen(false) }}>버전 기록</button>
                {canEdit && <button style={toolItem} onClick={() => { setTriggersOpen(true); setToolsOpen(false) }}>자동 실행 트리거</button>}
                <button style={toolItem} onClick={() => { setSecretsOpen(true); setToolsOpen(false) }}>시크릿 볼트</button>
                <button style={toolItem} onClick={() => { setJsonOpen(true); setToolsOpen(false) }}>그래프 JSON 보기</button>
                <div role="separator" style={toolSep} />
                <button style={toolItem} onClick={() => { setAutosave((v) => { persistUI('fl:editor:autosave', v ? '0' : '1'); return !v }); setToolsOpen(false) }}>{autosave ? '자동 저장 끄기' : '자동 저장 켜기'}</button>
                <button style={toolItem} onClick={() => { resetPanels(); setToolsOpen(false) }}>패널 크기 초기화</button>
                <button style={toolItem} onClick={() => { setShortcutsOpen(true); setToolsOpen(false) }}>단축키 도움말</button>
              </div>
            </>
          )}
          <span style={{ flex: 1 }} />

        </div>}
        </div>
        <div className="fl-editor-primary-actions">
          {running && (!showingPage || (!pendingInput && !generated)) && <button onClick={onStop} style={stopBtn} title="실행 중단 — 대기 중이면 즉시 해제됩니다"><AppIcon name="stop" size={14} /> 중단</button>}
          <button className="fl-editor-save" onClick={manualSave} disabled={save.isPending || planOpen || (showingPage && running) || (!dirty && !newPage) || !canEdit} title={canEdit ? '현재 변경 저장 (Ctrl+S)' : 'viewer 역할은 저장할 수 없습니다'} style={saveBtn}>{save.isPending ? '저장 중…' : save.isError && dirty ? '다시 저장' : newPage ? '페이지 저장' : '저장'}</button>
          {!showingPage && pendingInput && <button className="fl-editor-execute" type="button" style={runBtn} onClick={() => changeView(true)}>입력 계속</button>}
          {!showingPage && !pendingInput && <button className="fl-editor-execute" onClick={() => onRun()} disabled={running || planOpen || !canEdit || !hasTask} title={!hasTask ? '시작 노드에 실행할 노드를 연결하세요.' : !canEdit ? '읽기 전용입니다' : needsPageInput ? '필요한 값을 입력합니다' : '선택한 환경에서 실행합니다'} style={runBtn}><AppIcon name={running ? 'pause' : 'play'} size={16} />{running ? execution ? '실행 중…' : '준비 중…' : needsPageInput ? '입력 후 실행' : dirty ? '저장 후 실행' : '실행'}</button>}
        </div>
      </header>}

      <ReactFlowProvider key={flowId}>
        <div ref={measureBody} className="fl-editor-body">
          <div className="fl-editor-views" data-view={showingPage ? 'page' : 'flow'}>
          <StepComposer disabled={!canEdit || showingPage || canvasLocked} onAdded={()=>{
            setFloatingPaletteOpen(false)
            if (!zen) setPropCollapsed(false)
          }}>
          <div className="fl-editor-stage" inert={showingPage} style={{ flex: 1, display: 'flex', minHeight: 0, overflow: 'hidden', position: 'relative' }}>
            {!canEdit ? null : paletteVisible ? (
              <div className={narrowEditor ? 'fl-editor-palette-drawer' : 'fl-editor-palette-docked'}>
                <Palette width={paletteW} onCollapse={() => { setPaletteCollapsed(true); persistUI('fl:editor:palColl', '1'); requestAnimationFrame(()=>paletteToggleRef.current?.focus()) }} />
                {!narrowEditor && <ResizeHandle axis="x" sign={1} size={paletteW} min={160} max={maxPaletteW} defaultSize={200} onResize={setPaletteW} onResizeEnd={(n) => saveSize('paletteW', n)} ariaLabel="팔레트 너비 조절" />}
              </div>
            ) : (
              <button onClick={() => { setPaletteCollapsed(false); setFloatingPaletteOpen(narrowEditor); persistUI('fl:editor:palColl', '0'); requestAnimationFrame(() => document.querySelector<HTMLInputElement>('#editor-palette input')?.focus()) }} title="노드 팔레트 펼치기" aria-label="노드 팔레트 펼치기" style={expandStrip}>»</button>
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
              <InputPageContext.Provider value={canEdit ? { open: id => changeView(true, id), running, pending: pendingInput?.nodeId } : null}>
                <FlowCanvas onArrange={canEdit && !canvasLocked ? arrangeCanvas : undefined} inactive={showingPage} canvasLocked={canvasLocked} onLockChange={setCanvasLocked} layoutTick={layoutTick} onExpandProps={() => { setPropCollapsed(false); setPropModal(true) }} />
              </InputPageContext.Provider>
            </div>
            {selectedId && (propCollapsed ? (
              <button onClick={() => { setPropCollapsed(false); persistUI('fl:editor:propColl', '0') }} title="속성 패널 펼치기" aria-label="속성 패널 펼치기" style={expandStrip}>«</button>
            ) : (
              <div className={propertyDrawer ? 'fl-editor-property-drawer' : 'fl-editor-property-docked'}>
                {resizeProperty && <ResizeHandle axis="x" sign={-1} size={propertyW} min={360} max={maxPropertyW} defaultSize={400} onResize={setPropertyW} onResizeEnd={(n) => saveSize('propertyW', n)} ariaLabel="속성 패널 너비 조절" />}
                <PropertyPanel canvasLocked={canvasLocked} execution={execution}
                  pageResultKeys={resultKeys} onPageResults={canLinkPage ? openPageResults : undefined} onPreviewInput={previewInput}
                  nodeTest={nodeTest} setNodeTest={setNodeTest} width={propertyW}
                  onExpand={() => setPropModal(true)}
                  onCollapse={() => { setPropCollapsed(true); persistUI('fl:editor:propColl', '1') }} />
              </div>
            ))}
          </div>
          </StepComposer>
          {canEdit && page.visited && <ScreenBuilder key={flowId} designer={page} width={bodySize.width}
            preferredWidth={pageWidth} onWidth={setPageWidth} onWidthEnd={n => saveSize('pageW', n)}
            disabled={save.isPending || running || planOpen || restoring} execution={execution?.flowId === flowId ? execution : null}
            recovery={recovery} onReset={resetPageRun} runGraph={resultGraph} savingFirst={dirty} onRun={startPlan} running={running || restoring} pending={pendingInput} onAnswer={resolveInput} onStop={onStop} onLog={() => setShowLog(true)}
            onFirstInput={id => { if (requestReady() && page.runScreen()) openRunInput(id) }}
            onNode={nodeId => {
              changeView(false)
              focusNode(nodeId)
              setPropCollapsed(false)
              persistUI('fl:editor:propColl', '0')
            }}/>}
          </div>
          {!showLog && (!focused || runError) && (running || execution || runError) && <button className="fl-editor-run-summary" onClick={() => setShowLog(true)}><strong>{showingPage ? '실행 로그' : '실행 결과'}</strong><span>{running ? execution ? '실행 중…' : '실행 준비 중…' : runError ? runError.phase === 'preparing' ? '실행 준비 실패 · 상세 확인' : '실행 상태 확인 필요' : execution ? execution.status === 'SUCCEEDED' ? '성공' : execution.status === 'FAILED' ? '실패' : '실행 상태 확인' : ''}</span><span>펼치기 ↑</span></button>}
          {showLog && (
            <>
              <ResizeHandle axis="y" sign={-1} size={runH} min={120} max={maxRunH} defaultSize={260} onResize={setRunH} onResizeEnd={(n) => saveSize('runH', n)} ariaLabel="실행 로그 높이 조절" />
              <RunPanel execution={execution} running={running} waitStatus={waitStatus} requestError={runError?.message} errorPhase={runError?.phase} onStop={onStop} height={runH}
                summary={!showingPage && execution?.flowId === flowId && resultGraph && !!results?.length &&
                  <TaskResults results={results} steps={resultGraph.nodes} execution={execution}/>}
                onRetry={!showingPage && canEdit && !running && (runError?.phase === 'preparing' || !!execution && ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(execution.status)) ? onRun : undefined} onNodeSelect={(nodeId) => {
                if (!useEditorStore.getState().nodes.some((node) => node.id === nodeId)) { toast('현재 워크플로에 이 노드가 없습니다. 실행 당시 버전의 결과입니다.', 'info'); return }
                changeView(false); focusNode(nodeId); setPropCollapsed(false); persistUI('fl:editor:propColl', '0')
              }} onClose={() => setShowLog(false)} />
            </>
          )}
        </div>
        {/* 넓은 모달 편집 — 좁은 사이드가 불편할 때. 배경/Esc 로 닫으면 도킹으로 복귀.
            워크벤치 타입(http/tcp)만 거의 전체화면 — 조건식 한 줄짜리 노드에 96vw 를 주면 빈 공간만 커진다. */}
        {propModal && (() => {
          const st = useEditorStore.getState()
          const selType = (st.nodes.find((n) => n.id === st.selectedId)?.data as { type?: string } | undefined)?.type
          const wb = selType === 'http' || selType === 'tcp'
          return (
            <Modal onClose={() => setPropModal(false)} ariaLabel="노드 편집" zIndex={250} maxHeight={wb ? '92vh' : '86vh'} card={wb ? modalCard : { ...modalCard, width: 'min(820px, 94vw)', height: 'auto', maxHeight: '86vh' }}>
              <PropertyPanel canvasLocked={canvasLocked} execution={execution}
                  pageResultKeys={resultKeys} onPageResults={canLinkPage ? openPageResults : undefined} onPreviewInput={previewInput}
                  nodeTest={nodeTest} setNodeTest={setNodeTest} width="100%" modal onCloseModal={() => setPropModal(false)} />
            </Modal>
          )
        })()}
        {jsonOpen && <JsonViewModal graph={getGraph()} onClose={() => setJsonOpen(false)} />}
        {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
        {versionsOpen && (
          <VersionHistoryDialog
            flowId={flowId}
            currentGraph={getGraph()}
            onRestored={(snapshot) => { void reloadSavedGraph(snapshot) }}
            onClose={() => setVersionsOpen(false)}
          />
        )}
        {askFields?.flowId === flowId && canEdit && <RunFieldsDialog screen={askFields.screen} initial={askFields.initial}
          onClose={() => setAskFields(undefined)} onRun={values => {
            setAskFields(undefined)
            startPlan(values)
          }}/>}
        {runInputOpen && <RunInputDialog onClose={() => setRunInputOpen(false)} onRun={() => onRun()} />}
        {planOpen && <EditorRunPlan onClose={closePlan} onRun={(dependencies, environments) => void executeRun(undefined, dependencies, environments, pageInput, firstAnswer)} />}
        {triggersOpen && <TriggersDialog flowId={flowId} onClose={() => setTriggersOpen(false)} />}
        {secretsOpen && <SecretsDialog onClose={() => setSecretsOpen(false)} />}
        {searchOpen && <NodeSearch onClose={() => setSearchOpen(false)} />}
      </ReactFlowProvider>

      {saveConflict && (
        <ConflictDialog
          onRetry={() => save.mutate()}
          onReload={() => { void reloadSavedGraph() }}
          onClose={() => setSaveConflict(false)}
        />
      )}
      {importTab && (
        <ImportDialog
          initialTab={importTab}
          onImportGraph={(g) => importGraph(g)}
          onImportPalette={(group) => addPaletteGroup(group)}
          onImportNode={(template) => {
            // 기존 노드들 우측 아래에 배치 후 그 노드로 화면 이동(바로가기)
            const ns = useEditorStore.getState().nodes
            const maxY = ns.reduce((m, n) => Math.max(m, n.position.y), 0)
            const pos = { x: 132, y: ns.length ? maxY + 132 : 132 }
            const newId = addNodeFromTemplate(template, pos)
            focusNode(newId)
          }}
          onClose={() => setImportTab(null)}
        />
      )}
      {workflowIO && (
        <WorkflowIODialog
          getGraph={getGraph}
          flowName={flowName}
          initialTab={workflowIO}
          onImport={(g) => importGraph(g)}
          onClose={() => setWorkflowIO(null)}
        />
      )}
    </div>
  )
}

// 폴링 간격용 sleep — 중단 시그널이 오면 즉시 깨어난다(⏹ 반응성).
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve() }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
  })
}

// 패널 크기 지속(localStorage). 잘못된 값/예외는 기본값, 범위 밖이면 min/max 로 클램프.
function loadSize(key: string, dflt: number, min: number, max = Infinity): number {
  try {
    const v = Number(localStorage.getItem('fl:editor:' + key))
    if (!Number.isFinite(v) || v <= 0) return dflt
    return Math.min(max, Math.max(min, v))
  } catch {
    return dflt
  }
}
function saveSize(key: string, v: number) {
  try {
    localStorage.setItem('fl:editor:' + key, String(Math.round(v)))
  } catch {
    /* 저장 불가(프라이빗 모드 등) 무시 */
  }
}

// client(클라이언트→서버) 모드: 브라우저에서 직접 API를 호출하고 결과를 resume 페이로드로 만든다.
// (서버는 호출하지 않으므로 브라우저의 동일출처/CORS 정책이 그대로 적용된다.)
export async function callClientRequest(p: PendingClientRequest): Promise<ResumeRequest> {
  const t0 = performance.now()
  const hasBody = p.body != null && p.method !== 'GET' && p.method !== 'HEAD'
  try {
    const res = await fetch(p.url, {
      signal: AbortSignal.timeout(60000),
      method: p.method,
      headers: p.headers,
      body: hasBody ? p.body ?? undefined : undefined,
    })
    const text = await res.text()
    return { nodeId: p.nodeId, status: res.status, body: text, durationMs: Math.round(performance.now() - t0) }
  } catch (e) {
    return {
      nodeId: p.nodeId,
      status: 0,
      error: e instanceof Error ? e.message : String(e),
      durationMs: Math.round(performance.now() - t0),
    }
  }
}

const ghostBtn: CSSProperties = { ...ui.secondary }
const runBtn: CSSProperties = { ...ghostBtn, border: 'none', background: 'var(--fl-action-primary-bg)', color: 'var(--fl-action-primary-ink)' }
const stopBtn: CSSProperties = { ...ghostBtn, border: 'none', background: 'var(--fl-action-danger-bg)', color: 'var(--fl-action-danger-ink)' }
const saveBtn: CSSProperties = { ...ghostBtn, background: 'var(--fl-surface)', color: 'var(--fl-text)' }
// 접힌 사이드바를 펼치는 얇은 세로 바
const expandStrip: CSSProperties = { width: 22, flexShrink: 0, border: 'none', borderLeft: '1px solid var(--fl-border)', borderRight: '1px solid var(--fl-border)', background: 'var(--fl-surface)', color: 'var(--fl-text-muted)', cursor: 'pointer', fontSize: 13 }
// 넓은 속성 편집 모달(배경 딤 + 중앙 카드)
const modalBackdrop: CSSProperties = { position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--fl-bg) 55%, transparent)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 250, padding: 24 }
// 거의 전체화면 — PropertyPanel 이 모달에선 2단 레이아웃(요청 구성 | 응답·확인)으로 폭을 실제로 쓴다
const modalCard: CSSProperties = { width: 'min(1500px, 96vw)', height: '92vh', display: 'flex', flexDirection: 'column', background: 'var(--fl-surface)', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius)', boxShadow: 'var(--fl-shadow-lg)', overflow: 'hidden' }
// 도구 드롭다운 메뉴
const toolsMenu: CSSProperties = { position: 'absolute', top: '110%', right: 0, zIndex: 91, background: 'var(--fl-surface)', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', boxShadow: 'var(--fl-shadow-lg)', minWidth: 200, padding: 4 }
const toolSep: CSSProperties = { height: 1, margin: '4px 6px', background: 'var(--fl-border)' }
const toolItem: CSSProperties = { display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', border: 'none', background: 'transparent', color: 'var(--fl-text)', cursor: 'pointer', fontSize: 13, borderRadius: 'var(--fl-radius-sm)' }
const mHeader: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px', borderBottom: '1px solid var(--fl-border)' }
const mTitle: CSSProperties = { flex: 1, fontFamily: 'var(--fl-font-head)', fontWeight: 600, fontSize: 14 }

// 그래프 JSON 보기/복사
// 편집 문제 요약 배지 — 미연결·빈 필수값을 헤더에 모아, 클릭하면 목록에서 해당 노드로 점프
function IssueBadge({onAddress}: {onAddress?: (nodeId:string)=>void}) {
  const nodes = useEditorStore((s) => s.nodes)
  const edges = useEditorStore((s) => s.edges)
  const focusNode = useEditorStore((s) => s.focusNode)
  const [open, setOpen] = useState(false)
  const issues = useMemo(() => collectIssues(nodes, edges), [nodes, edges])
  useEffect(() => { if (issues.length === 0) setOpen(false) }, [issues.length])
  if (issues.length === 0) return null
  const openAddress = (id:string) => {
    const node = nodes.find(n=>n.id===id)
    if (!onAddress || !node || !missingHttpAddress(node.data as unknown as GraphNode)) return
    return () => { setOpen(false); onAddress(id) }
  }
  const onlyAddress = issues.length === 1 && openAddress(issues[0].nodeId)
  const wrongScheme = onlyAddress && issues[0].detail === invalidSchemeHint
  const errs = issues.filter((i) => i.severity === 'error').length
  const color = errs ? 'var(--fl-fail)' : 'var(--fl-put)'
  return (
    <div style={{ position: 'relative' }}>
      <button onClick={onlyAddress || (() => setOpen((o) => !o))} title={wrongScheme ? invalidSchemeHint : onlyAddress ? '요청 URL 입력 또는 Mock 연결' : '편집 문제 — 클릭해 목록 보기'}
        style={{ fontSize: 12, fontWeight: 700, color, border: `1px solid ${color}`, borderRadius: 'var(--fl-radius-pill)', padding: '2px 9px', background: 'transparent', cursor: 'pointer' }}>
        {wrongScheme ? 'URL 확인' : onlyAddress ? 'URL 입력 필요' : '⚠ '+issues.length}
      </button>
      {open && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 40 }} onClick={() => setOpen(false)} />
          <div style={{ position: 'absolute', top: '110%', left: 0, zIndex: 41, width: 300, maxHeight: 320, overflow: 'auto', background: 'var(--fl-surface)', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', boxShadow: 'var(--fl-shadow-lg)', padding: 6 }}>
            {issues.map((iss, i) => (
              <button key={i} onClick={openAddress(iss.nodeId) ?? (() => { if (iss.nodeId) focusNode(iss.nodeId); setOpen(false) })}
                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '7px 9px', border: 'none', background: 'transparent', color: 'var(--fl-text)', cursor: iss.nodeId ? 'pointer' : 'default', borderRadius: 'var(--fl-radius-sm)', fontSize: 13 }}>
                <span style={{ color: iss.severity === 'error' ? 'var(--fl-fail)' : 'var(--fl-put)', fontWeight: 700 }}>{iss.severity === 'error' ? '✕' : '⚠'}</span>{' '}
                <b>{iss.label}</b> — <span style={{ color: 'var(--fl-text-muted)' }}>{iss.detail}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function JsonViewModal({ graph, onClose }: { graph: object; onClose: () => void }) {
  const json = useMemo(() => JSON.stringify(graph, null, 2), [graph])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div style={modalBackdrop} onClick={onClose} role="presentation">
      <div style={{ ...modalCard, height: 'min(80vh, 800px)' }} onClick={(e) => e.stopPropagation()}>
        <header style={mHeader}>
          <span style={mTitle}>그래프 JSON</span>
          <button style={ghostBtn} onClick={() => { void navigator.clipboard?.writeText(json).catch(() => {}); toast('JSON 복사됨', 'ok') }}>복사</button>
          <button style={{ ...ghostBtn, padding: '8px 11px' }} onClick={onClose} aria-label="닫기">×</button>
        </header>
        <pre style={{ margin: 0, flex: 1, overflow: 'auto', padding: 16, fontSize: 12, fontFamily: 'var(--fl-font-mono)', color: 'var(--fl-text)', whiteSpace: 'pre' }}>{json}</pre>
      </div>
    </div>
  )
}

// 키보드 단축키 도움말
function ShortcutsModal({ onClose }: { onClose: () => void }) {
  const rows: Array<[string, string]> = [
    ['Ctrl/⌘ + S', '저장'], ['Ctrl/⌘ + Z', '입력 중엔 해당 칸만, 캔버스에선 노드·연결 되돌리기'], ['Ctrl/⌘ + Shift + Z', '되돌린 편집 다시 적용'],
    ['Ctrl/⌘ + C / V', '노드 복사 / 붙여넣기(워크플로 간)'], ['Ctrl/⌘ + D', '선택 노드 복제'],
    ['Ctrl/⌘ + F', '노드 검색'], ['Ctrl/⌘ + K', '다음 단계 검색 · 선택한 선에 삽입'], ['Ctrl/⌘ + A', '전체 선택'],
    ['방향키 (Shift=4칸)', '선택 노드 그리드 이동'], ['Delete / Backspace', '노드·연결 삭제'],
    ['Shift + 빈 캔버스 드래그', '여러 노드 선택 · 퀵 메뉴로 일괄 편집'], ['빈 캔버스 드래그 / Space + 드래그', '캔버스 이동'],
    ['캔버스 우클릭 / 빈 곳 더블클릭', '그 위치에 노드 추가'], ['연결점을 빈 곳에 드래그', '다음 단계 추가'],
    ['연결점 클릭 → 카드 클릭', '두 노드 연결'], ['선의 + 클릭', '두 노드 사이에 단계 추가'],
    ['Shift + 팔레트 항목 클릭', '연결하지 않고 따로 놓기'],
    ['연결선 끝점 드래그', '연결 대상 변경'], ['토큰 칩 Alt/⌘ + 클릭', '값의 소스 노드로 이동'],
    ['노드 우클릭', '노드 테스트 설정 · 복제 · 삭제'], ['Esc', '선택 해제 · 모달 닫기'], ['?', '이 도움말'],
  ]
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div style={modalBackdrop} onClick={onClose} role="presentation">
      <div style={{ ...modalCard, height: 'auto', maxHeight: '80vh', width: 'min(440px, 94vw)' }} onClick={(e) => e.stopPropagation()}>
        <header style={mHeader}><span style={mTitle}>키보드 단축키</span><button style={{ ...ghostBtn, padding: '8px 11px' }} onClick={onClose} aria-label="닫기">×</button></header>
        <div style={{ padding: 16, overflow: 'auto' }}>
          {rows.map(([k, d]) => (
            <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '6px 0', borderBottom: '1px solid var(--fl-border)' }}>
              <kbd style={{ fontFamily: 'var(--fl-font-mono)', fontSize: 12, color: 'var(--fl-primary)' }}>{k}</kbd>
              <span style={{ fontSize: 13, color: 'var(--fl-text-muted)' }}>{d}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

// 노드 검색 — 이름/타입/id 로 찾아 선택하고 캔버스를 그 노드로 이동
function NodeSearch({ onClose }: { onClose: () => void }) {
  const nodes = useEditorStore((s) => s.nodes)
  const selectNode = useEditorStore((s) => s.selectNode)
  const { setCenter } = useReactFlow()
  const [q, setQ] = useState('')
  const results = useMemo(() => {
    const query = q.trim().toLowerCase()
    return nodes.filter((n) => {
      const d = n.data as { name?: string; type?: string }
      if (d.type === 'note' || d.type === 'group') return false
      if (!query) return true
      return (d.name ?? '').toLowerCase().includes(query) || (d.type ?? '').includes(query) || n.id.toLowerCase().includes(query)
    }).slice(0, 8)
  }, [nodes, q])
  const pick = (n: { id: string; position: { x: number; y: number } }) => {
    selectNode(n.id)
    setCenter(n.position.x + 115, n.position.y + 44, { zoom: 1, duration: 300 })
    onClose()
  }
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 250, display: 'flex', justifyContent: 'center', alignItems: 'flex-start', paddingTop: '12vh' }} onClick={onClose} role="presentation">
      <div style={{ width: 'min(460px, 92vw)', background: 'var(--fl-surface)', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius)', boxShadow: 'var(--fl-shadow-lg)', overflow: 'hidden' }} onClick={(e) => e.stopPropagation()}>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') onClose(); if (e.key === 'Enter' && results[0]) pick(results[0]) }}
          placeholder="노드 이름·타입으로 검색 (Enter=첫 결과)"
          style={{ width: '100%', padding: '12px 14px', border: 'none', borderBottom: '1px solid var(--fl-border)', background: 'transparent', color: 'var(--fl-text)', fontSize: 14, outline: 'none' }} />
        <div style={{ maxHeight: 300, overflow: 'auto' }}>
          {results.length === 0 && <div style={{ padding: 14, fontSize: 13, color: 'var(--fl-text-muted)' }}>일치하는 노드 없음</div>}
          {results.map((n) => {
            const d = n.data as { name?: string; type?: string; cat?: string }
            return (
              <button key={n.id} onClick={() => pick(n)} style={{ display: 'flex', alignItems: 'center', gap: 9, width: '100%', textAlign: 'left', padding: '9px 14px', border: 'none', background: 'transparent', color: 'var(--fl-text)', cursor: 'pointer', fontSize: 13 }}>
                <span aria-hidden style={{ color: catColor(d.cat), width: 16, textAlign: 'center' }}>{typeIcon(d.type ?? '')}</span>
                <span style={{ fontWeight: 600 }}>{d.name || d.type}</span>
                <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--fl-text-muted)', fontFamily: 'var(--fl-font-mono)' }}>{typeLabel(d.type ?? '')}</span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}

import { insertFieldText } from '../lib/fieldUndo'
import type { CodeEditorHandle } from '../components/CodeEditor'
import { publicResultKeys } from '../work/pageDraft'
import { RestoreLink } from '../canvas/StepButtons'
import { NodeMockTarget } from '../work/NodeMockTarget'
import { useApi, useWorkspace } from '../app/WorkspaceContext'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import type { CSSProperties, Dispatch, ReactNode, SetStateAction } from 'react'
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'

import { usePermissions } from '../auth/AuthContext'
import { toast } from '../components/toast'
import { TransformPicker } from '../components/TransformPicker'
import { ChoiceEditor } from '../components/ChoiceEditor'
import { choiceKinds, choiceList, isChoice, isInputStep, optionPatch, rangeIssue } from '../lib/choiceFields'
import type { Binding, BodyType, ExecutionDetail, GraphNode, HttpMethod, NodeField, NodeOutput, NodeVar, ProtocolPreview, RespType, SingleNodeRunResult, WaitField as WaitFieldT } from '../api/types'
import { BigTextEditor, ExpandCorner } from '../components/BigTextEditor'
import { JsonTree } from '../components/JsonTree'
import { ResponseMapping } from './ResponseMapping'
import { requestChanged } from '../lib/responseMapping'
// 워크벤치(전체화면 모달)의 인라인 코드 편집기 — 열 때만 로드(BigTextEditor 와 같은 청크)
const CodeEditorLazy = lazy(() => import('../components/CodeEditor'))
import { CopyIcon, DataInsertIcon } from '../components/icons'
import { AppSchemeSettings } from '../work/AppSchemeSettings'
import { appHeaders } from '../work/appScheme'
import { AppIcon, NodeTypeIcon } from '../components/AppIcon'
import { BindingChip } from '../binding/BindingChip'
import { BindingPicker } from '../binding/BindingPicker'
import { TokenInput } from '../binding/TokenInput'
import { bindableSources } from '../binding/upstream'
import type { BindableSource } from '../binding/upstream'
import { asGraphNode } from '../canvas/graphAdapter'
import { ANNO_COLORS, catColor, METHOD_COLOR, typeIcon, typeLabel } from '../canvas/nodeMeta'
import { appUrl } from '../lib/appBase'
import { fieldsToRaw, rawToFields, headersToRaw, rawToHeaders } from '../lib/bodyConvert'
import { duplicateKeys, parseOutputKeys } from '../lib/bulkPaste'
import { parseCurl, toCurl } from '../lib/curl'
import { addressPrompt, addressQuery, fixedHttpOrigin, invalidHttpScheme, invalidSchemeHint, missingHttpAddress, mockRuntimeAddress, mockRuntimeBase, mockTargetLabel, queryFields, requestUrlTemplate } from '../lib/httpAddress'
import { requestPreview } from '../lib/httpPreview'
import { computeReachInfo, isUnreachableExecutable } from '../lib/reachable'
import { useEnvStore, useEnvironment } from '../lib/environments'
import { useRunInput, useRunInputActions } from '../lib/runInput'
import { bindingToToken, isTokenizable, tokenRegex } from '../lib/tokenGrammar'
import { newId } from '../lib/ids'
import { presence } from '../lib/presence'
import { useEditorStore } from '../store/editorStore'
import { KeyValueEditor } from './KeyValueEditor'
import { availableLinks } from '../binding/requestFields'
import { parseSimpleCondition } from '../binding/simpleCondition'
import { ConditionBuilder } from './ConditionBuilder'
import { TcpRequestPanel, TcpResponsePanel } from './TcpNodePanel'
import { TransformPreview } from './TransformPreview'
import { AgentSettings, isBrowserRequest, useNodeResources } from '../components/AgentSettings'
import { PluginResourceNotice } from '../components/PluginResources'
import { useTransformCatalog } from '../lib/useTransformCatalog'
import { useAgentEnvironmentBindings } from '../lib/useAgentEnvironmentBindings'
import { agentEnvironmentSource, resolveAgentEnvironment } from '../lib/agentEnvironments'
import { ui } from '../design/ui'
import './node-settings.css'
import './http-request.css'

const label: CSSProperties = { display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fl-text-muted)', margin: '12px 0 5px' }
const field: CSSProperties = { width: '100%', minWidth: 0, boxSizing: 'border-box', padding: '9px 11px', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', background: 'var(--fl-surface)', color: 'var(--fl-text)', fontSize: 13, fontFamily: 'var(--fl-font-ui)' }
const mono: CSSProperties = { ...field, fontFamily: 'var(--fl-font-mono)', fontSize: 12 }
const braceBtn: CSSProperties = { ...ui.icon, width: 32, height: 32, flexShrink: 0, justifyContent: 'center', color: 'var(--fl-primary)' }

const METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']
const firstRequestPart = (method?: string) => ['GET', 'HEAD'].includes((method ?? 'GET').toUpperCase()) ? 'query' : 'body'
const addressInput = (root: HTMLElement | null) => root?.querySelector<HTMLElement>('[role="textbox"][contenteditable="true"]')
// wait(콜백 대기) 노드 — 콜백에 줄 응답 형식
const CALLBACK_RESP_TYPES = [
  { value: 'text', label: '문자열 (text/plain)' },
  { value: 'html', label: 'HTML (text/html)' },
  { value: 'json', label: 'JSON (application/json)' },
]
// 구조형 바디(키-값 또는 raw 텍스트 둘 다 가능) — jsonRaw 플래그로 [필드|Raw] 전환
const STRUCTURED_BODY: BodyType[] = ['json', 'urlencoded', 'form']
function rawBodyPlaceholder(bt: BodyType | undefined): string {
  if (bt === 'urlencoded' || bt === 'form') return 'a=1&b=2  또는 { } 로 데이터 삽입'
  if (bt === 'xml') return '<root> ... </root>  또는 { } 로 데이터 삽입'
  return '{ "key": "value" }  또는 { } 로 데이터 삽입'
}
// 'form' 은 'urlencoded' 와 백엔드 파싱이 동일 — 드롭다운에선 하나로 통합(중복 제거). 저장된 'form' 그래프는
// 선택값을 'urlencoded' 로 정규화해 표시하고(normRespType), 새로 고르면 'urlencoded' 로 저장(동작 불변).
const RESP_TYPES: RespType[] = ['json', 'xml', 'urlencoded', 'query', 'text', 'binary']

// 단일 실행 시 값을 물어볼 상류 토큰 — env/input/secret/req: 스코프·자기 자신 제외, 중복 제거.
// 노드 설정 전체(JSON 직렬화)에서 {{ 키(@노드) }} 를 스캔한다.
function detectUpstreamTokens(n: GraphNode): Array<{ key: string; sourceId: string | null }> {
  const out = new Map<string, { key: string; sourceId: string | null }>()
  const re = tokenRegex()
  const s = JSON.stringify(n)
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const key = m[1]
    const isReq = !!m[2]
    const src = m[3] ?? null
    if (isReq) continue
    if (src === 'env' || src === 'input' || src === 'secret') continue
    if (src === n.id) continue // wait url 자기 참조 등
    const k = `${src ?? ''}|${key}`
    if (!out.has(k)) out.set(k, { key, sourceId: src })
  }
  return [...out.values()]
}

// 명시한 문자·선택 코드는 실제 폼처럼 유지한다. 타입이 없는 구형 바인딩만 기존 방식으로 해석한다.
function coerceUpstreamInput(raw: string, kind?: string): unknown {
  if (kind === 'string' || kind === 'select' || kind === 'radio' || kind === 'textarea' || kind === 'date') return raw
  const t = raw.trim()
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t)
  if (t === 'true') return true
  if (t === 'false') return false
  if (t.startsWith('{') || t.startsWith('[')) { try { return JSON.parse(t) } catch { /* 문자열로 둔다 */ } }
  return raw
}
const normRespType = (rt: RespType | undefined): RespType => (rt === 'form' ? 'urlencoded' : rt ?? 'json')
const CHARSETS = ['UTF-8', 'EUC-KR', 'MS949', 'US-ASCII']
const OUTPUT_TYPES = ['string', 'int', 'number', 'boolean', 'object', 'array', 'secret']
// 단일 노드 독립 실행이 의미 있는 타입(즉석 처리). start/end/주석/대기·폼·입력은 제외.
const SINGLE_RUNNABLE = new Set(['http', 'set', 'if', 'switch', 'assert', 'transform', 'tcp'])

// 키형(json/xml/urlencoded/form/query): 응답이 키-값 구조라 "예상 응답 키"가 의미 있음 → 하위 노드가 키로 바인딩.
// 통짜형(text/binary): 키가 없으므로 응답 본문 전체가 단일 값(body)으로만 제공됨.
const KEYED_RESP: RespType[] = ['json', 'xml', 'urlencoded', 'form', 'query']
function respTypeLabel(rt: RespType): string {
  if (rt === 'query') return 'query (URL/쿼리 파라미터)'
  if (rt === 'urlencoded') return 'urlencoded / form (a=1&b=2)'
  return rt
}
export type NodeTest = { key: string; context: string; source: GraphNode | null; result: SingleNodeRunResult | null }

export function PropertyPanel({ canvasLocked=false, pageResultKeys=[], onPageResults, onPreviewInput, width = 360, modal = false, onExpand, onCloseModal, onCollapse, execution, nodeTest, setNodeTest }: {
  execution: ExecutionDetail | null
  nodeTest: NodeTest | null
  setNodeTest: Dispatch<SetStateAction<NodeTest | null>>
  onPreviewInput?: (nodeId: string) => void
  pageResultKeys?: string[]; onPageResults?: (source:string)=>void
  canvasLocked?: boolean; width?: number | string; modal?: boolean; onExpand?: () => void; onCloseModal?: () => void; onCollapse?: () => void
}) {
  const { activeEnvSource } = useEnvironment()
  const { activeInputVars } = useRunInputActions()

  const { runsApi, flowsApi } = useApi()
  const scope = useWorkspace()
  const { scopeKey, current } = scope
  const queryClient = useQueryClient()

  const selectedId = useEditorStore((s) => s.selectedId)
  const nodes = useEditorStore((s) => s.nodes)
  const node = useMemo<GraphNode | null>(() => {
    const n = nodes.find(x => x.id === selectedId)
    return n ? asGraphNode(n.data) : null
  }, [nodes, selectedId])
  const catalog = useTransformCatalog(node)
  const resources = useNodeResources(node)
  const agentBindings = useAgentEnvironmentBindings()
  const { secretsApi } = resources.api
  const mockFleet = useQuery({
    queryKey: ['mock-fleet', resources.agent, resources.agent === 'server' ? scope.remoteKey : resources.workspaceId],
    queryFn: () => resources.api.mocksApi.fleet(),
    enabled: !!node?.agentMock && (node.type === 'http' || node.type === 'tcp') && !isBrowserRequest(node) && resources.available,
    staleTime: 30_000, retry: false,
  })
  const edges = useEditorStore((s) => s.edges)
  const flowId = useEditorStore((s) => s.flowId)
  const updateNodeData = useEditorStore((s) => s.updateNodeData)
  const selectNode = useEditorStore((s) => s.selectNode)
  const deleteNodeData = useEditorStore((s) => s.deleteNode)
  const duplicateNodeSelection = useEditorStore((s) => s.duplicateSelection)
  const rawCode = useRef<CodeEditorHandle>(null)
  const rawFields = useRef<Record<string, HTMLTextAreaElement | null>>({})
  const [pick, setPick] = useState<string | null>(null)
  const [bigEdit, setBigEdit] = useState<'rawBody' | 'callbackRespBody' | null>(null) // 거의 전체화면 본문 편집
  const [respView, setRespView] = useState<'tree' | 'raw'>('tree') // 워크벤치 응답 보기(트리=경로 토큰 클릭)
  const [showSentReq, setShowSentReq] = useState(false) // 실제 전송 요청(토큰 치환·마스킹) 펼침
  const [bodyConvNote, setBodyConvNote] = useState<string | null>(null) // 필드↔Raw 변환 안내
  const targetKey = JSON.stringify([scopeKey, scope.remoteKey, flowId, selectedId])
  const test = nodeTest?.key === targetKey ? nodeTest : null
  const single = test?.result
  const singleRunning = !!test && !single
  const singleBusy = useRef<string | null>(null)
  const testInputs = useRef<HTMLDivElement>(null)
  const testResult = useRef<HTMLDivElement>(null)
  const revealTest = useRef<SingleNodeRunResult | null>(null)
  useEffect(() => {
    const result = testResult.current
    if (!single || single !== revealTest.current || !result) return
    revealTest.current = null
    const pane = result.closest('.fl-node-settings-content')
    if (!pane || pane.closest('[inert]') || pane.querySelector(':focus:is(input,textarea,select,[contenteditable=true])')) return
    const shown = pane.getBoundingClientRect()
    const rect = result.getBoundingClientRect()
    if (rect.top < shown.top || rect.top + Math.min(180,rect.height) > shown.bottom) result.scrollIntoView({block:'start'})
  }, [single])
  const latestRunKey = ['lastNodeRun', scopeKey, scope.remoteKey, flowId]
  const singleMounted = useRef(true)
  useEffect(() => { singleMounted.current = true; return () => { singleMounted.current = false } }, [])
  const [advOpen, setAdvOpen] = useState(false) // HTTP 고급(문자셋) 접기
  const [curlText, setCurlText] = useState<string | null>(null) // cURL 붙여넣기 입력창(열림=문자열)
  const [secOverride, setSecOverride] = useState<Record<string, boolean>>({}) // HTTP 요청 섹션 접기 오버라이드
  const [requestPart, setRequestPart] = useState<'query' | 'headers' | 'body'>(() => firstRequestPart(node?.method))
  const [pathTarget, setPathTarget] = useState<string | null>(null)
  const pathOpen = pathTarget === targetKey
  const firstFieldRoot = useRef<HTMLDivElement>(null)
  const newNodeFocusId = useEditorStore(s => s.newNodeFocusId)
  const [previewOpen, setPreviewOpen] = useState(false) // 요청 미리보기 접기
  const previewArea = useRef<HTMLDivElement>(null)
  const previousScroll = useRef(0)
  const [showTemplate, setShowTemplate] = useState(false)
  const rawSnapshot = useRef<{ body: NodeField[]; text: string } | null>(null)
  const focusNode = useEditorStore((s) => s.focusNode)
  const transforms = catalog.query
  const { canEdit: canEditGlobal } = usePermissions()
  // 워크스페이스 롤 합성 — Editor 가 flow 의 myRole 로 계산해 스토어에 주입(VIEWER 는 단일 실행 등 쓰기 액션 차단)
  const wsReadOnly = useEditorStore((s) => s.readOnly)
  const canEdit = canEditGlobal && !wsReadOnly && !canvasLocked
  const update = (nodeId: string, patch: Partial<GraphNode>) => { if (canEdit) updateNodeData(nodeId, patch) }
  const deleteNode = (nodeId: string) => { if (canEdit) deleteNodeData(nodeId) }
  const duplicateSelection = () => { if (canEdit) duplicateNodeSelection() }

  // 다른 노드 선택 시 패널의 임시 UI 상태 초기화
  useEffect(() => {
    setRespView('tree'); setShowSentReq(false)
    setCurlText(null); setSecOverride({}); setPreviewOpen(false); setAdvOpen(false)
    setShowTemplate(false); rawSnapshot.current = null
    setPathTarget(null)
  }, [targetKey])
  // 다른 패널의 Mock·cURL 선택이나 실행 취소로 메서드가 바뀐 경우에도 맞춘다.
  useEffect(() => setRequestPart(firstRequestPart(node?.method)), [targetKey, node?.method])

  // 직접 추가한 요청 주소나 입력 표시 이름에 한 번만 포커스한다.
  useEffect(() => {
    if (modal || !newNodeFocusId || newNodeFocusId !== selectedId) return
    const previous = document.activeElement
    const frame = requestAnimationFrame(() => {
      const store = useEditorStore.getState()
      if (store.newNodeFocusId !== newNodeFocusId) return
      store.clearNewNodeFocus(newNodeFocusId)
      if (!canEdit || store.readOnly || store.selectedId !== newNodeFocusId) return
      const caption = node?.type === 'input' ? firstFieldRoot.current?.querySelector<HTMLInputElement>('[data-input-label]') : null
      const input = caption ?? addressInput(firstFieldRoot.current)
      if (!input || input.closest('[inert]') || (caption ? caption.value !== '입력값' : input.textContent)) return
      if (document.activeElement !== previous && document.activeElement !== document.body) return
      if (document.activeElement?.matches('input, textarea, select, [contenteditable="true"]')) return
      const panel = input.closest('.fl-node-settings-content')
      if (panel) panel.scrollTop = 0
      input.focus({ preventScroll: true })
      caption?.select()
    })
    return () => cancelAnimationFrame(frame)
  }, [modal, newNodeFocusId, selectedId, canEdit, node?.type])

  // 단일 실행용 상류 값 입력 — {{ 키@노드 }} 를 쓰는 노드를 흐름 없이 테스트할 때 직접 넣는 값.
  // 플로우·노드별 localStorage 지속(도킹/모달 두 패널 인스턴스가 공유).
  const [upVals, setUpVals] = useState<Record<string, string>>({})
  const [upOpen, setUpOpen] = useState(false) // 이전 노드 값 입력 — 기본 접힘(값은 접혀 있어도 실행에 적용)
  useEffect(() => {
    setUpOpen(false)
    try { setUpVals(JSON.parse(localStorage.getItem(`fl:uprun:${scopeKey}:${flowId}:${selectedId}`) ?? '{}') as Record<string, string>) }
    catch { setUpVals({}) }
  }, [scopeKey, flowId, selectedId])
  const setUpVal = (k: string, v: string) => setUpVals((p) => {
    const n = { ...p, [k]: v }
    try { localStorage.setItem(`fl:uprun:${scopeKey}:${flowId}:${selectedId}`, JSON.stringify(n)) } catch { /* 저장 불가 무시 */ }
    return n
  })

  // 바인딩·미리보기·단일 실행은 모두 같은 출처와 이름을 쓴다. 빈 이름도 명시적인 공통 환경일 수 있다.
  const envStore = useEnvStore()
  const workflowSource = activeEnvSource() ?? current.origin
  const selected = node && resolveAgentEnvironment(node, resources.agent, resources.workspaceId, current, envStore.active, agentBindings.bindings)
  const agentEnvName = selected?.name ?? ''
  const source = node ? agentEnvironmentSource(node, resources.agent, resources.workspaceId, workflowSource, agentBindings.bindings) : workflowSource
  const sourceStore = useEnvStore(source)
  const { prepareForRun } = useEnvironment(source)
  const variables = agentEnvName && Object.hasOwn(sourceStore.envs, agentEnvName) ? sourceStore.envs[agentEnvName] : undefined
  const agentEnvVars = variables ?? {}
  const runInput = useRunInput()
  const environmentContext = JSON.stringify([scope.resourceIdentity, resources.agent, resources.workspaceId, source, selected, variables])
  const requestContext = useMemo(() => ({ targetKey, environmentContext, node, canEdit }), [targetKey, environmentContext, node, canEdit])
  const latestRequest = useRef(requestContext)
  latestRequest.current = requestContext
  const stillSelected = () => singleMounted.current && latestRequest.current === requestContext
  const testContext = (input: Record<string, string>) => JSON.stringify([environmentContext, input, upVals])
  const previewBusy = useRef<typeof requestContext | null>(null)
  const [preview, setPreview] = useState<{ request: typeof requestContext; result?: ProtocolPreview; error?: string } | null>(null)
  const tcpPreview = preview?.request === requestContext ? preview : null

  // 단일 실행은 흐름 소유 공간을 경유하고, TCP 미리보기는 실행 위치로 바로 간다.
  const allowTransfer = (action: '테스트' | '미리보기') => {
    const toServer = resources.agent === 'server' || (action === '테스트' && current.origin === 'server')
    if (!toServer || source !== 'local' || !agentEnvName) return true
    return window.confirm(`이번 ${action}에 내 PC ‘${agentEnvName}’ 환경의 모든 변수를 서버로 보낼까요?\n${scope.resourceIdentity?.serverUrl ?? current.name}`)
  }
  const prepareNode = async () => {
    await prepareForRun(agentEnvName)
    if (!stillSelected()) return
    const agentEnvironments = await agentBindings.save()
    if (!stillSelected()) return
    if (node) {
      const saved = resolveAgentEnvironment(node, resources.agent, resources.workspaceId, current, envStore.active, agentEnvironments)
      if (saved.name !== agentEnvName || saved.source !== selected?.source) throw new Error('환경 연결이 변경되었습니다. 다시 시도하세요.')
    }
    if (source === 'local' && agentEnvName && !variables) throw new Error('내 PC 환경을 확인한 후 다시 시도하세요.')
    return {
      agentEnvironments,
      envName: agentEnvName,
      envSource: source,
      resourceWorkspaceId: 'public' as const,
      resourceIdentity: scope.resourceIdentity,
      ...(source === 'local' ? { env: Object.fromEntries(Object.entries(agentEnvVars).filter(([key]) => key.trim())) } : {}),
    }
  }

  const inputField = ({ sourceId, key }: {sourceId: string | null; key: string}) => {
    const origin = sourceId && nodes.find(n => n.id === sourceId)
    if (!origin) return
    const source = asGraphNode(origin.data)
    if (isInputStep(source)) return source.waitFields?.find(field => field.key === key)
  }

  const runSingle = async () => {
    if (!flowId || !selectedId || !node || !canEdit) return
    if (singleRunning || singleBusy.current === targetKey) return
    if (missingHttpAddress(node)) {
      toast(addressPrompt(node), 'error')
      addressInput(firstFieldRoot.current)?.focus()
      return
    }
    if (!allowTransfer('테스트')) return
    singleBusy.current = targetKey
    const pending: NodeTest = { key: targetKey, context: testContext(runInput), result: null, source: null }
    setNodeTest(pending)
    let context = pending.context
    const showResult = (result: SingleNodeRunResult) => {
      if (!modal) revealTest.current = result
      const completed = { key: targetKey, context, source: node, result }
      setNodeTest(prev => prev === pending ? completed : prev)
      if (result.executionId) void queryClient.invalidateQueries({ queryKey: latestRunKey, refetchType: 'none' })
    }
    if (node.type === 'http') setSecOverride(prev => ({ ...prev, resp: true }))
    try {
      const plannedGraph = JSON.stringify(useEditorStore.getState().getGraph())
      const environment = await prepareNode()
      if (!environment || !stillSelected()) return
      if (JSON.stringify(useEditorStore.getState().getGraph()) !== plannedGraph) {
        throw new Error('테스트 준비 중 워크플로가 변경되었습니다. 설정을 확인하고 다시 시도하세요.')
      }
      const upstream: Record<string, Record<string, unknown>> = Object.create(null)
      for (const t of detectUpstreamTokens(node)) {
        const raw = upVals[`${t.sourceId ?? ''}|${t.key}`]
        if (raw == null || raw.trim() === '') continue
        const src = t.sourceId ?? '__prev'
        const field = inputField(t)
        ;(upstream[src] ??= Object.create(null))[t.key] = coerceUpstreamInput(raw, field && (field.type ?? 'string'))
      }
      const input = activeInputVars()
      context = testContext(input)
      const body = {
        ...environment,
        ...(Object.keys(input).length ? { input } : {}),
        ...(Object.keys(upstream).length ? { upstream } : {}),
      }
      const store = useEditorStore.getState()
      if (store.dirty) {
        const graph = store.getGraph()
        const version = await flowsApi.saveVersion(flowId, { graph })
        if (!stillSelected()) return
        if (JSON.stringify(useEditorStore.getState().getGraph()) !== JSON.stringify(graph)) throw new Error('실행 준비 중 워크플로가 변경되었습니다. 이 노드의 설정을 다시 확인하세요.')
        if (useEditorStore.getState().flowId === flowId) store.markSaved(version.versionNo)
        presence.sendSaved()
        void queryClient.invalidateQueries({ queryKey: ['flows'] })
        showResult(await runsApi.runNode(flowId, selectedId, { ...body, versionNo: version.versionNo }))
      } else {
        if (store.savedVersion == null) throw new Error('저장한 버전을 확인할 수 없습니다. 워크플로를 다시 불러오세요.')
        showResult(await runsApi.runNode(flowId, selectedId, { ...body, versionNo: store.savedVersion }))
      }
    }
    catch (e) { showResult({ ok: false, httpStatus: null, output: null, requestText: null, responseText: isAxiosError(e) ? e.response?.data?.message ?? e.message : e instanceof Error ? e.message : String(e) }) }
    finally {
      if (singleBusy.current === targetKey) singleBusy.current = null
      setNodeTest(prev => prev === pending ? null : prev)
    }
  }

  // TCP 전문 미리보기 — 편집 중 노드를 실어 조립 바이트/오프셋/오버플로를 받아온다(전송·저장 없음).
  const runTcpPreview = async () => {
    if (!flowId || !selectedId || !node || previewBusy.current === requestContext || !allowTransfer('미리보기')) return
    previewBusy.current = requestContext
    setPreview(null)
    try {
      const environment = await prepareNode()
      if (!environment || !stillSelected()) return
      const result = await resources.api.runsApi.agentTcpPreview(node, environment.envName, environment.envSource, environment.env, environment.resourceIdentity)
      if (stillSelected()) setPreview({ request: requestContext, result })
    }
    catch (e) { if (stillSelected()) setPreview({ request: requestContext, error: e instanceof Error ? e.message : String(e) }) }
    finally { if (previewBusy.current === requestContext) previewBusy.current = null }
  }

  // 현재 편집기의 실행 결과를 우선한다. 새로 연 흐름은 지난 기록 한 건을 패널끼리 공유한다.
  const activeRun = execution?.flowId === flowId ? execution : null
  const lastRunQ = useQuery({
    queryKey: latestRunKey,
    enabled: !!flowId && !!selectedId && !activeRun && !test && (modal || node?.type === 'http' || node?.type === 'wait'),
    staleTime: 15_000,
    retry: false,
    queryFn: async () => {
      const [latest] = await runsApi.listForFlow(flowId!, 1)
      if (!latest) return null
      const detail = await runsApi.get(latest.id)
      return detail.flowId === flowId ? detail : null
    },
  })

  // 시크릿 이름을 바인딩 소스로 노출({{ 이름@secret }}) — 값은 서버에만(write-only).
  // 활성 환경에서 적용될 것만 보여준다: 공통 + 활성 환경(백엔드 activeSecrets 오버레이 규칙과 동일, 이름으로 dedupe).
  const secretsQ = useQuery({ queryKey: [...resources.key, 'secrets'], queryFn: secretsApi.list, enabled: resources.available && scope.connected })
  const secretNames = useMemo(() => {
    const active = source === 'server' ? agentEnvName : null
    const seen = new Set<string>()
    for (const s of secretsQ.data ?? []) {
      const common = !s.environment
      if (common || s.environment === active) seen.add(s.name)
    }
    return Array.from(seen)
  }, [secretsQ.data, agentEnvName, source])
  // 변경 시 재계산되도록 memo 입력에 포함(린트가 '미사용'으로 오인하지 않게 실제 값으로 참조).
  const envSig = JSON.stringify(agentEnvVars) + '|' + JSON.stringify(runInput) + '|' + secretNames.join(',')
  const sources: BindableSource[] = useMemo(
    () => {
      void envSig
      const base = selectedId ? bindableSources(nodes, edges, selectedId, agentEnvVars, runInput) : []
      if (secretNames.length) base.unshift({ id: 'secret', name: '시크릿', type: 'secret', items: secretNames.map((k) => ({ key: k, type: '시크릿', scope: null, group: 'response' as const })) })
      return base
    },
    // envSig 가 env/input/secret 시그니처를 모두 담아 재계산을 구동 — secretNames 는 그 안에 포함됨
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nodes, edges, selectedId, envSig],
  )

  // 연결(바로가기) — 선택 노드의 상류(들어오는)·하류(나가는) 이웃 노드 id (early-return 위에서 훅 순서 고정)
  // 이웃 링크 — 분기 노드(IF T/F·스위치 트랙)의 fromPort 라벨까지 실어 "어느 갈래로 이어졌는지" 보이게
  const portLabelOf = useMemo(() => (srcId: string, port: string | null | undefined): string | null => {
    if (!port || port === 'out') return null
    const src = nodes.find((n) => n.id === srcId)
    if (!src) return port
    const g = asGraphNode(src.data)
    if (g.type === 'if') return port === 'true' ? '참' : port === 'false' ? '거짓' : port
    if (g.type === 'switch') return g.switchPorts?.find((p) => p.id === port)?.label || port
    return port
  }, [nodes])
  // 이 노드의 출력 키를 참조하는 하류 사용처 — 키를 지우거나 바꾸면 조용히 끊기는 사각지대를 배지로 노출
  const outputUsage = useMemo(() => {
    const map = new Map<string, string[]>()
    if (!selectedId) return map
    for (const rf of nodes) {
      if (rf.id === selectedId) continue
      const s = JSON.stringify(rf.data)
      const re = tokenRegex()
      for (let m = re.exec(s); m; m = re.exec(s)) {
        if ((m[3] ?? null) !== selectedId) continue
        const arr = map.get(m[1]) ?? []
        if (!arr.includes(rf.id)) arr.push(rf.id)
        map.set(m[1], arr)
      }
    }
    return map
  }, [nodes, selectedId])
  const usageOf = (key: string): OutputDestination[] => {
    const t = key.trim()
    if (!t) return []
    const out: OutputDestination[] = []
    if (pageResultKeys.some(k=>k===t || k.startsWith(t+'.') || k.startsWith(t+'['))) out.push({id:'',name:'페이지 결과',page:true})
    for (const [k, ids] of outputUsage) {
      if (k === t || k.startsWith(t + '.') || k.startsWith(t + '[')) {
        for (const nid of ids) if (!out.some((x) => x.id === nid)) out.push({ id: nid, name: nodeLabel(nid).name || nid })
      }
    }
    return out
  }
  const gotoNode = (nid: string) => { if (modal) onCloseModal?.(); focusNode(nid) }
  const gotoDestination = (dest:OutputDestination) => {
    if (dest.page) { if (selectedId) onPageResults?.(selectedId) }
    else gotoNode(dest.id)
  }

  const upstreamLinks = useMemo(
    () => (selectedId ? edges.filter((e) => e.target === selectedId).map((e) => ({ id: e.source, port: (e.sourceHandle as string | null) ?? null })) : []),
    [edges, selectedId])
  const downstreamLinks = useMemo(
    () => (selectedId ? edges.filter((e) => e.source === selectedId).map((e) => ({ id: e.target, port: (e.sourceHandle as string | null) ?? null })) : []),
    [edges, selectedId])
  // 실행 도달성 — START 에서 못 오는 노드는 실행 시 건너뜀. 실행 전에 미리 경고.
  const reachInfo = useMemo(() => computeReachInfo(nodes, edges), [nodes, edges])

  // 다른 노드를 고르면 변환 안내는 초기화
  useEffect(() => setBodyConvNote(null), [selectedId])

  if (!node) {
    // 선택된 노드가 없을 때 — 큰 안내문 대신 접기 버튼만(모달에선 아무것도 안 그림).
    if (modal) return null
    return (
      <aside aria-label="속성" style={{ ...shell, width }}>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, padding: '8px 10px', borderBottom: '1px solid var(--fl-border)' }}>
          {onCollapse && <button onClick={onCollapse} aria-label="속성 패널 접기" title="접기" style={iconBtn}>»</button>}
        </div>
        <p style={{ padding: '14px 16px', margin: 0, color: 'var(--fl-text-muted)', fontSize: 12 }}>노드를 선택하면 여기서 설정합니다.</p>
      </aside>
    )
  }

  const id = node.id
  const rfNode = nodes.find((n) => n.id === id)
  const unreachable = rfNode ? isUnreachableExecutable(rfNode, reachInfo) : false
  const fields = node.fields ?? { params: [], headers: [], body: [] }
  const setRows = (t: 'params' | 'headers' | 'body', rows: NodeField[]) => update(id, { fields: { ...fields, [t]: rows } })
  const setInputField = (key: string, patch: Partial<NodeField>) => {
    const body = node.fields?.body ?? []
    const nextBody = body.some((f) => f.key === key)
      ? body.map((f) => (f.key === key ? { ...f, ...patch } : f))
      : [...body, { id: newId(), key, value: '', ...patch }]
    update(id, { fields: { params: fields.params ?? [], headers: fields.headers ?? [], body: nextBody } })
  }
  const sourceType = (b: Binding) => sources.find((s) => s.id === b.sourceId)?.type
  const selectedTransform = (transforms.data ?? []).find((t) => t.id === node.transformId)

  const nodeLabel = (nid: string): { name: string; type: string } => {
    const n = nodes.find((x) => x.id === nid)
    const d = n ? asGraphNode(n.data) : null
    return { name: d?.name || (d ? typeLabel(d.type) : nid), type: d?.type ?? '' }
  }
  const copyText = (t: string, msg: string) => { void navigator.clipboard?.writeText(t).then(() => toast(msg, 'ok')).catch(() => {}) }

  // Base URL 과 Path 는 분리 입력(백엔드 build() 가 base+path 를 이어붙임). 각각 토큰({{ 키@노드 }}) 혼합 가능.
  // baseUrlValue = base 부분만(토큰화 가능한 구 bound 는 토큰 문자열로 표시). mergedUrl = base+path 파생값(cURL·미리보기·쿼리분리용).
  const usesMock = !!node.agentMock?.trim() && !isBrowserRequest(node)
  const knownMocks = resources.available && !mockFleet.isError ? mockFleet.data : undefined
  const mockLabel = usesMock ? mockTargetLabel(knownMocks, resources.workspaceId, node) : undefined
  const mockBase = usesMock && node.type === 'http'
    ? mockRuntimeBase(knownMocks, resources.agent, resources.workspaceId, node) : undefined
  const baseUrlValue = usesMock ? '' : node.baseUrlBound ? bindingToToken(node.baseUrlBound) : (node.baseUrl ?? '')
  const mergedUrl = baseUrlValue + (node.path ?? '')

  const urlQuery = node.type === 'http' && !usesMock ? addressQuery(node) : undefined
  const extractQueryToParams = () => {
    if (!canEdit || !urlQuery) return
    const { part, address, raw } = urlQuery
    if (node.paramsRaw) {
      update(id, { [part]: address, rawParams: [raw, node.rawParams?.trim()].filter(Boolean).join('&') })
    } else {
      const parsed = queryFields(raw)
      if (!parsed) {
        toast('쿼리를 필드로 옮길 수 없어 URL에 그대로 두었습니다.', 'error')
        return
      }
      const rows = parsed.map(pair => ({ id: newId(), ...pair }))
      update(id, { [part]: address, fields: { ...fields, params: [...rows, ...(fields.params ?? [])] } })
    }
    setRequestPart('query')
    toast('쿼리 탭으로 옮겼습니다.', 'ok')
  }

  const updateRequest = (patch: Partial<GraphNode>) => {
    if (!canEdit) return
    if (patch.method) setRequestPart(firstRequestPart(patch.method))
    update(id, patch)
  }

  // 현재 헤더를 key/value 목록으로(필드 또는 Raw 모드 공통) — cURL 복사용
  const originalHeaders = (): { key: string; value: string }[] => {
    if (node.headersRaw) {
      return (node.rawHeaders ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
        const ci = l.indexOf(':')
        return ci > 0 ? { key: l.slice(0, ci).trim(), value: l.slice(ci + 1).trim() } : { key: l, value: '' }
      }).filter((h) => h.key)
    }
    return (fields.headers ?? []).filter((f) => f.key?.trim()).map((f) => ({ key: f.key!, value: f.bound ? bindingToToken(f.bound) : (f.value ?? '') }))
  }
  const headerList = () => appHeaders(node, originalHeaders())
  const jsonFields = () => (fields.body ?? []).map(row => ({
    key: row.key ?? '', value: row.bound ? bindingToToken(row.bound) : row.value ?? '', type: row.type,
  }))
  const currentBody = (): string => {
    if (node.bodyType === 'raw' || node.bodyType === 'xml' || node.jsonRaw) return node.rawBody ?? ''
    const rows = fields.body ?? []
    if (!rows.length) return ''
    if ((node.bodyType ?? 'json') === 'json') return fieldsToRaw(jsonFields(), 'json')
    return rows.filter((r) => r.key).map((r) => `${r.key}=${r.bound ? bindingToToken(r.bound) : (r.value ?? '')}`).join('&')
  }
  const applyCurl = (text: string) => {
    if (!canEdit) return
    const r = parseCurl(text)
    if (!r || !METHODS.includes(r.method as HttpMethod)) { toast('cURL 형식과 요청 메서드를 확인하세요.', 'error'); return }
    const patch: Partial<GraphNode> = {
      method: r.method as HttpMethod, baseUrl: r.url, path: '', baseUrlBound: null, agentMock: undefined,
      headersRaw: false,
      fields: { params: fields.params ?? [], headers: r.headers.map((h) => ({ id: newId(), key: h.key, value: h.value })), body: fields.body ?? [] },
    }
    if (r.body) { patch.bodyType = r.bodyType === 'json' ? 'json' : r.bodyType === 'urlencoded' ? 'urlencoded' : 'raw'; patch.jsonRaw = true; patch.rawBody = r.body; setSecOverride((p) => ({ ...p, body: true })) }
    updateRequest(patch)
    setPathTarget(null)
    setBodyConvNote(null)
    setCurlText(null)
    toast('cURL을 적용했습니다.', 'ok')
  }

  // --- HTTP: 요청 3파트 통합(섹션) + 프리셋 + Content-Type 미리보기 ---
  const method = node.method ?? 'GET'
  const hasBody = firstRequestPart(method) === 'body'
  const bodyKind: BodyType = node.bodyType === 'form' ? 'urlencoded' : (node.bodyType ?? 'json') // form==urlencoded (백엔드 동일 처리)
  const paramCount = node.paramsRaw ? ((node.rawParams ?? '').trim() ? 1 : 0) : (fields.params ?? []).filter((f) => f.key?.trim()).length
  const headerCount = node.headersRaw ? ((node.rawHeaders ?? '').trim() ? 1 : 0) : (fields.headers ?? []).filter((f) => f.key?.trim()).length
  const bodyFilled = (bodyKind === 'raw' || bodyKind === 'xml' || node.jsonRaw) ? !!(node.rawBody?.trim()) : (fields.body ?? []).some((f) => f.key?.trim())
  // 사용자가 명시한 Content-Type 헤더가 있으면 그걸 우선, 아니면 bodyType 로 백엔드가 붙이는 값 미러
  const explicitCT = node.headersRaw
    ? ((node.rawHeaders ?? '').split(/\r?\n/).map((l) => l.trim()).find((l) => /^content-type\s*:/i.test(l))?.split(':').slice(1).join(':').trim())
    : (fields.headers ?? []).find((f) => (f.key ?? '').toLowerCase() === 'content-type')?.value
  const autoCT = bodyKind === 'json' ? 'application/json' : bodyKind === 'urlencoded' ? 'application/x-www-form-urlencoded' : bodyKind === 'xml' ? 'application/xml' : ''
  const cs = node.charset ?? 'UTF-8'
  const wireCs = cs === 'MS949' ? 'windows-949' : cs // 백엔드 wireCharset 와 동일(MS949→windows-949, 그 외 cs.name() 대문자 유지)
  // 백엔드는 explicit·auto 여부와 무관하게 (본문有 · 서버모드 · 비UTF-8 · charset 미포함) 이면 CT 에 charset 부착
  const ctBase = hasBody ? (explicitCT || autoCT) : ''
  const contentType = ctBase && node.reqMode !== 'client' && cs !== 'UTF-8' && !/charset/i.test(ctBase)
    ? `${ctBase}; charset=${wireCs}`
    : ctBase

  // 프리셋: 흔한 조합을 한 번에(method+bodyType). 현재 선택 하이라이트는 파생.
  const presetKey = method === 'GET' ? 'get' : (hasBody && bodyKind === 'json') ? 'json' : (hasBody && bodyKind === 'urlencoded') ? 'form' : (hasBody && bodyKind === 'raw') ? 'raw' : 'other'
  const applyPreset = (k: string) => {
    setRequestPart(k === 'get' ? 'query' : 'body')
    if (k === 'get') { update(id, { method: 'GET' as HttpMethod }); return }
    if (!hasBody) update(id, { method: 'POST' as HttpMethod }) // GET/HEAD → POST 로 승격해 본문이 실제로 실리게
    // 본문 종류 전환은 changeBodyType 로 — 내용 변환/정규화(보이는 것=보내는 것) 유지
    if (k === 'json') changeBodyType('json')
    else if (k === 'form') changeBodyType('urlencoded')
    else if (k === 'raw') changeBodyType('raw')
  }

  // 섹션 접기 상태(사용자 오버라이드 우선, 없으면 스마트 기본값)
  const secDefault = (key: string): boolean =>
    key === 'query' ? (paramCount > 0 || method === 'GET')
    : key === 'headers' ? headerCount > 0
    : key === 'body' ? true
    : key === 'resp' ? true // 응답(파싱 설정·출력 키)은 기본 펼침 — 실행 결과를 보는 흐름과 붙어 있어야 한다
    : false
  // 전체화면 모달에선 공간이 충분하니 섹션을 기본 펼침(수동 접기는 존중)
  const secIsOpen = (key: string): boolean => !modal && ['query', 'headers', 'body'].includes(key) ? true : secOverride[key] ?? (modal ? true : secDefault(key))
  const toggleSec = (key: string) => setSecOverride((p) => ({ ...p, [key]: !secIsOpen(key) }))

  // 실행 전에는 변수 이름과 형식만 보여 주고 실제 전송 내용은 실행 기록에서 확인한다.
  const requestUrl = previewOpen ? requestUrlTemplate(mergedUrl, node) : ''
  const previewUrl = previewOpen && usesMock
    ? mockRuntimeAddress(knownMocks, resources.agent, resources.workspaceId, node) ?? `${mockLabel} → ${requestUrl || '/'}`
    : requestUrl
  const copyCurl = () => copyText(toCurl({ method, url: requestUrlTemplate(mergedUrl, node), headers: headerList(), body: hasBody ? currentBody() : '' }), 'cURL을 복사했습니다.')
  const previewHeaders = (() => {
    const hs = headerList().map((h) => ({ ...h }))
    if (hasBody && contentType) {
      const i = hs.findIndex((h) => h.key.toLowerCase() === 'content-type')
      if (i < 0) hs.push({ key: 'Content-Type', value: contentType }) // 백엔드 putIfAbsent 자동 부착 미러
      else if (node.reqMode !== 'client' && cs !== 'UTF-8' && !/charset/i.test(hs[i].value)) hs[i].value = `${hs[i].value}; charset=${wireCs}`
    }
    return hs
  })()
  const request = previewOpen ? requestPreview(
    `${method} ${previewUrl}\n${previewHeaders.map((h) => `${h.key}: ${h.value}`).join('\n')}`,
    hasBody ? currentBody() : '',
    hasBody && !node.jsonRaw && (node.bodyType ?? 'json') === 'json' ? jsonFields() : undefined,
    sources,
  ) : null

  // [필드 ↔ Raw] 전환 시 현재 내용을 서로 변환(치환). 바인딩은 토큰으로, id 는 새로 부여.
  const switchBodyMode = (raw: boolean) => {
    if (raw === !!node.jsonRaw) return // 이미 그 모드
    const bt = node.bodyType ?? 'json'
    if (raw) {
      // 필드 → Raw: 키-값(바인딩은 토큰, 타입 보존)을 본문 텍스트로 직렬화
      const bodyFields = node.fields?.body ?? []
      const rows = jsonFields()
      const rawBody = fieldsToRaw(rows, bt)
      rawSnapshot.current = bt === 'json' ? { body: bodyFields, text: rawBody } : null
      setBodyConvNote(bt === 'json' && rows.some(f => tokenRegex().test(f.value))
        ? 'Raw에서 따옴표 안의 변수는 문자열로 전송됩니다. 숫자로 보내려면 필드에서 숫자 형식을 사용하세요.'
        : null)
      update(id, { jsonRaw: true, rawBody })
    } else {
      // 보기만 하고 돌아오면 원래 키·연결·숫자 형식을 그대로 둔다. 직접 고친 Raw는 다시 해석한다.
      const snapshot = rawSnapshot.current
      rawSnapshot.current = null
      if (bt === 'json' && snapshot && snapshot.body === node.fields?.body && snapshot.text === node.rawBody) {
        setBodyConvNote(null)
        update(id, { jsonRaw: false })
        return
      }
      // Raw → 필드: 본문 텍스트를 키-값으로 파싱(실패 시 원문 보존 + 안내)
      const parsed = rawToFields(node.rawBody ?? '', bt)
      if (parsed === null) {
        setBodyConvNote('Raw 본문을 필드로 변환하지 못했어요(유효한 JSON/형식 확인). 원문은 Raw 에 그대로 있습니다.')
        update(id, { jsonRaw: false })
      } else {
        setBodyConvNote(null)
        const body: NodeField[] = parsed.map((kv) => ({ id: newId(), key: kv.key, value: kv.value, type: kv.type }))
        update(id, { jsonRaw: false, fields: { params: fields.params ?? [], headers: fields.headers ?? [], body } })
      }
    }
  }

  // Params(쿼리, urlencoded)·Headers(Key: Value)의 [필드 ↔ Raw] 전환. body 와 동일하게 내용을 실제 변환한다.
  const switchKvRaw = (t: 'params' | 'headers', raw: boolean) => {
    const cur = t === 'params' ? !!node.paramsRaw : !!node.headersRaw
    if (raw === cur) return
    setBodyConvNote(null)
    const rows = (node.fields?.[t] ?? []).map((f) => ({ key: f.key ?? '', value: f.bound ? bindingToToken(f.bound) : (f.value ?? '') }))
    if (raw) {
      const text = t === 'params' ? fieldsToRaw(rows, 'urlencoded') : headersToRaw(rows)
      update(id, t === 'params' ? { paramsRaw: true, rawParams: text } : { headersRaw: true, rawHeaders: text })
    } else {
      const rawText = t === 'params' ? (node.rawParams ?? '') : (node.rawHeaders ?? '')
      const parsed = t === 'params' ? rawToFields(rawText, 'urlencoded') : rawToHeaders(rawText)
      if (parsed === null) {
        setBodyConvNote(t === 'headers'
          ? 'Raw 헤더를 필드로 변환하지 못했어요(각 줄이 "이름: 값" 형식인지 확인). 원문은 Raw 에 그대로 있습니다.'
          : 'Raw 를 필드로 변환하지 못했어요. 원문은 Raw 에 그대로 있습니다.')
        update(id, t === 'params' ? { paramsRaw: false } : { headersRaw: false })
      } else {
        const next: NodeField[] = parsed.map((kv) => ({ id: newId(), key: kv.key, value: kv.value }))
        update(id, t === 'params'
          ? { paramsRaw: false, fields: { ...fields, params: next } }
          : { headersRaw: false, fields: { ...fields, headers: next } })
      }
    }
  }

  // 폼 전송(WAIT) 폼 데이터의 [필드 ↔ Raw] 전환(urlencoded). body 처럼 jsonRaw/rawBody 슬롯을 재사용.
  const switchFormRaw = (raw: boolean) => {
    if (raw === !!node.jsonRaw) return
    setBodyConvNote(null)
    if (raw) {
      const rows = (node.fields?.body ?? []).map((f) => ({ key: f.key ?? '', value: f.bound ? bindingToToken(f.bound) : (f.value ?? '') }))
      update(id, { jsonRaw: true, rawBody: fieldsToRaw(rows, 'urlencoded') })
    } else {
      const parsed = rawToFields(node.rawBody ?? '', 'urlencoded')
      const body: NodeField[] = (parsed ?? []).map((kv) => ({ id: newId(), key: kv.key, value: kv.value }))
      update(id, { jsonRaw: false, fields: { params: fields.params ?? [], headers: fields.headers ?? [], body } })
    }
  }

  // bodyType 변경 시 모드/내용을 정규화·변환해 "보이는 것과 보내는 것"이 항상 일치하게 한다.
  const changeBodyType = (next: BodyType) => {
    setBodyConvNote(null)
    const old = node.bodyType ?? 'json'
    if (next === old) {
      update(id, { bodyType: next })
      return
    }
    const oldStruct = STRUCTURED_BODY.includes(old)
    const nextStruct = STRUCTURED_BODY.includes(next)
    if (oldStruct && nextStruct) {
      // 구조형↔구조형: 필드는 공용이라 그대로. Raw 모드면 rawBody 를 새 포맷으로 변환.
      if (node.jsonRaw) {
        const kvs = rawToFields(node.rawBody ?? '', old)
        update(id, { bodyType: next, rawBody: kvs ? fieldsToRaw(kvs, next) : (node.rawBody ?? '') })
      } else {
        update(id, { bodyType: next })
      }
    } else if (oldStruct && !nextStruct) {
      // 구조형 → raw/xml(텍스트 전용): 현재 내용을 텍스트로 보이게 + jsonRaw 정리
      let raw = node.rawBody ?? ''
      if (!node.jsonRaw) {
        const kvs = (node.fields?.body ?? []).map((f) => ({ key: f.key ?? '', value: f.bound ? bindingToToken(f.bound) : (f.value ?? ''), type: f.type }))
        raw = fieldsToRaw(kvs, old)
      }
      update(id, { bodyType: next, rawBody: raw, jsonRaw: false })
    } else if (!oldStruct && nextStruct) {
      // raw/xml → 구조형: rawBody 파싱 시도(실패하면 Raw 모드 유지해 원문 보존)
      const kvs = rawToFields(node.rawBody ?? '', next)
      if (kvs) {
        const body: NodeField[] = kvs.map((kv) => ({ id: newId(), key: kv.key, value: kv.value, type: kv.type }))
        update(id, { bodyType: next, jsonRaw: false, fields: { params: fields.params ?? [], headers: fields.headers ?? [], body } })
      } else {
        update(id, { bodyType: next, jsonRaw: true })
      }
    } else {
      update(id, { bodyType: next }) // raw ↔ xml (둘 다 텍스트)
    }
  }

  // Raw 텍스트영역(rawBody/rawParams/rawHeaders)용 삽입 — 한 줄 입력은 TokenInput 이 인라인 칩으로 처리한다.
  const onPick = (b: Binding) => {
    if (!pick || !canEdit) return
    const token = bindingToToken(b)
    const field = rawFields.current[pick]
    if (pick === 'rawBody' && rawCode.current) rawCode.current.insert(token)
    else if (field) insertFieldText(field, token)
    setPick(null)
  }

  // 모달(전체화면)에서 2단 레이아웃을 쓰는 타입 — 요청(좌) | 응답(우) 워크벤치
  const twoCol = modal && (node.type === 'http' || node.type === 'tcp')
  const modalColW = twoCol ? 1380 : 940
  // 단일 실행 결과 박스 — 도킹에선 버튼 아래, 모달 워크벤치에선 오른쪽 '응답' 패널의 본체
  const bigResult = twoCol
  const stale = test && single && (test.context !== testContext(runInput) || requestChanged(test.source, node))
  const testedHeight = node.type === 'http' ? '18vh' : '38vh'
  const runResultBox = single ? (
    <div style={{ marginTop: bigResult ? 0 : 8, border: `1px solid ${single.ok ? 'var(--fl-ok)' : 'var(--fl-fail)'}`, borderRadius: 'var(--fl-radius-sm)', overflow: 'hidden' }}>
      <div style={{ padding: bigResult ? '8px 12px' : '6px 10px', fontSize: bigResult ? 12.5 : 12, fontWeight: 600, background: 'var(--fl-surface-2)', color: single.ok ? 'var(--fl-ok)' : 'var(--fl-fail)' }}>
        {single.ok ? '✓ 성공' : '✕ 실패'}{single.httpStatus != null ? ` · HTTP ${single.httpStatus}` : ''}{single.durationMs != null ? ` · ${single.durationMs}ms` : ''}{single.executionId && <a href={appUrl(`/executions?space=${encodeURIComponent(`${current.origin}:${current.id}`)}`)} target="_blank" rel="noreferrer" style={{ marginLeft: 8, color: 'var(--fl-primary)', fontSize: 11 }}>이력 저장됨 ↗</a>}
      </div>
      {stale && <p role="status" style={{ ...hintP, margin: '8px 12px', color: 'var(--fl-put)' }}>테스트 후 설정이 바뀌었습니다.</p>}
      {single.output != null && (
        bigResult && typeof single.output === 'object' ? (
          // 워크벤치: 중첩 JSON 은 클릭 가능한 트리 — 키 클릭 = 경로 토큰({{ user.name@노드 }}) 복사
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px 0' }}>
              <span style={{ flex: 1, fontSize: 11, color: 'var(--fl-text-muted)' }}>
                키를 누르면 연결 토큰이 복사됩니다.
              </span>
              <div style={miniSeg} role="group" aria-label="응답 보기">
                <button type="button" onClick={() => setRespView('tree')} style={miniSegBtn(respView === 'tree')}>트리</button>
                <button type="button" onClick={() => setRespView('raw')} style={miniSegBtn(respView === 'raw')}>Raw</button>
              </div>
            </div>
            {respView === 'tree' ? (
              <div style={{ maxHeight: testedHeight, overflow: 'auto', padding: '6px 12px 12px' }}>
                <JsonTree value={single.output} onPick={(p) => copyText(`{{ ${p}@${id} }}`, `{{ ${p}@${id} }} 복사 — 하위 노드나 조건식에 붙여넣으세요.`)} />
              </div>
            ) : (
              <pre style={{ ...singlePre, maxHeight: testedHeight, fontSize: 12 }}>{JSON.stringify(single.output, null, 2)}</pre>
            )}
          </div>
        ) : (
          <pre style={{ ...singlePre, ...(node.type === 'http' || bigResult ? { maxHeight: testedHeight, fontSize: 12 } : null) }}>{typeof single.output === 'string' ? single.output : JSON.stringify(single.output, null, 2)}</pre>
        )
      )}
      {single.responseText && (!single.ok || single.output == null) && (
        <pre style={{ ...singlePre, ...(bigResult ? { maxHeight: testedHeight, fontSize: 12 } : null), color: single.ok ? 'var(--fl-text)' : 'var(--fl-fail)' }}>{single.responseText}</pre>
      )}
      {/* 서버가 실제로 보낸 요청 — 토큰 치환·시크릿 마스킹이 끝난 전송값("왜 이 응답이지?" 디버깅용) */}
      {single.requestText && (
        <div style={{ borderTop: '1px solid var(--fl-border)' }}>
          <button onClick={() => setShowSentReq((v) => !v)} aria-expanded={showSentReq}
            style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 12px', border: 'none', background: 'transparent', color: 'var(--fl-text-muted)', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>
            <AppIcon name={showSentReq ? 'chevronDown' : 'chevronRight'} size={13} style={{ color: 'var(--fl-text-muted)', verticalAlign: '-2px' }} /> 전송한 요청 보기
          </button>
          {showSentReq && <pre style={{ ...singlePre, maxHeight: '24vh' }}>{single.requestText}</pre>}
        </div>
      )}
    </div>
  ) : null
  // 이 노드가 참조하는 상류 토큰 — 단일 실행 시 값을 직접 입력받는다("이전 노드 값이 없어서 안 되는" 문제 해소)
  const upTokens = SINGLE_RUNNABLE.has(node.type) && canEdit ? detectUpstreamTokens(node) : []
  const upFilled = upTokens.filter((t) => (upVals[`${t.sourceId ?? ''}|${t.key}`] ?? '').trim() !== '').length
  const upstreamInputs = upTokens.length > 0 ? (
    <div style={{ margin: '10px 0 2px', border: '1px dashed var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', padding: '7px 11px' }}>
      {/* 기본 접힘 — 펼치지 않아도 넣어둔 값은 단일 실행에 그대로 적용된다 */}
      <button onClick={() => setUpOpen((v) => !v)} aria-expanded={upOpen}
        style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', fontSize: 12, fontWeight: 700, color: 'var(--fl-text-muted)', textAlign: 'left' }}>
        <span aria-hidden style={{ fontSize: 11, width: 10 }}><AppIcon name={upOpen ? 'chevronDown' : 'chevronRight'} size={13} style={{ color: 'var(--fl-text-muted)', verticalAlign: '-2px' }} /></span>
        이전 노드 값 입력
        <span style={{ fontWeight: 400 }}>({upTokens.length}개{upFilled ? ` · ${upFilled}개 입력됨` : ''})</span>
        {!upOpen && <span style={{ fontWeight: 400, marginLeft: 'auto', fontSize: 11 }}>단일 실행 시 적용</span>}
      </button>
      {upOpen && (
        <div style={{ marginTop: 8 }}>
          {upTokens.map((t, index) => {
            const k = `${t.sourceId ?? ''}|${t.key}`
            const srcName = t.sourceId ? (nodeLabel(t.sourceId).name || t.sourceId) : '가까운 상위'
            const input = inputField(t)
            const choices = input?.type === 'select' || input?.type === 'radio'
              ? choiceList(input.type, input.options).choices : []
            const hints = choices.length ? 'test-options-' + (modal ? 'dialog' : 'panel') + index : undefined
            return (
              <div key={k} className="fl-node-upstream-field" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                <code
                  style={{ flexShrink: 0, width: '44%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'var(--fl-font-mono)', fontSize: 12, color: 'var(--fl-primary)' }}
                  title={t.sourceId ? `{{ ${t.key}@${t.sourceId} }} — ${srcName} 의 출력` : `{{ ${t.key} }} — 가장 가까운 상위 출력`}
                >
                  <span style={{ color: 'var(--fl-text-muted)' }}>{srcName} · </span>{input?.label?.trim() || t.key}
                </code>
                <input readOnly={!canEdit} aria-label={`테스트 입력 ${t.key}`} style={{ ...mono, flex: 1 }} value={upVals[k] ?? ''} list={hints}
                  inputMode={input?.type === 'number' ? 'decimal' : undefined} placeholder={choices.length ? '선택 또는 입력' : '테스트 값'}
                  onChange={(e) => setUpVal(k, e.target.value)} />
                {hints && <datalist id={hints}>{choices.map(choice =>
                  <option key={choice.value} value={choice.value} label={choice.label}/>)}</datalist>}
              </div>
            )
          })}
          <p style={{ ...hintP, marginTop: 2 }}>테스트 값은 이 기기에 저장됩니다.</p>
        </div>
      )}
    </div>
  ) : null

  // 최근 기록과 선택한 노드의 즉석 테스트 결과를 구분한다.
  const previous = activeRun ?? lastRunQ.data
  const lastNe = test ? null : previous?.nodes.find(n => n.nodeId === id && (!n.nodeType || n.nodeType === node.type) && n.status !== 'SKIPPED' && n.status !== 'WAITING' && n.status !== 'RUNNING')
  const fromResponse = single ?? lastNe
  const responseMapping = (node.type === 'http' || node.type === 'wait') && fromResponse && !stale ? (
    <ResponseMapping key={targetKey + (single?.executionId ?? previous?.id ?? '')} kind={node.type} result={fromResponse} justTested={!!single}
      readOnly={!canEdit} outputs={node.outputs ?? []} onChange={outputs => update(id, { outputs })} />
  ) : null
  const lastRunBox = lastNe ? (
    <div style={{ border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 12px', fontSize: 12, fontWeight: 600, background: 'var(--fl-surface-2)', color: 'var(--fl-text-muted)' }}>
        {activeRun ? '이번 실행' : '최근 실행'}
        <span style={{ color: lastNe.ok ? 'var(--fl-ok)' : 'var(--fl-fail)' }}>
          {lastNe.ok ? '✓' : '✕'}{lastNe.httpStatus != null ? ` HTTP ${lastNe.httpStatus}` : ''}{lastNe.durationMs != null ? ` · ${lastNe.durationMs}ms` : ''}
        </span>
      </div>
      {lastNe.output != null && typeof lastNe.output === 'object' ? (
        <div style={{ maxHeight: node.type === 'http' ? '18vh' : '30vh', overflow: 'auto', padding: '6px 12px 10px' }}>
          <JsonTree value={lastNe.output} onPick={(p) => copyText(`{{ ${p}@${id} }}`, `{{ ${p}@${id} }} 복사 — 하위 노드나 조건식에 붙여넣으세요.`)} />
        </div>
      ) : lastNe.output != null ? (
        <pre style={{ ...singlePre, maxHeight: '30vh' }}>{String(lastNe.output)}</pre>
      ) : lastNe.responseText ? (
        <pre style={{ ...singlePre, maxHeight: '30vh' }}>{lastNe.responseText}</pre>
      ) : (
        <div style={{ padding: '8px 12px', fontSize: 12, color: 'var(--fl-text-muted)' }}>기록된 출력이 없습니다 (미도달).</div>
      )}
    </div>
  ) : null

  const environmentLabel = (
    <span style={{ overflowWrap: 'anywhere' }} title={selected?.source}>
      {source === 'local' ? '내 PC' : '서버'} · {agentEnvName || '공통 환경'}
    </span>
  )
  const outputTitle = <div className="fl-node-fields-title">
    <span>출력 필드 {node.outputs?.filter(o=>o.key.trim()).length || ''}</span>
    {canEdit && !unreachable && onPageResults && !singleRunning && publicResultKeys(node).length>0 &&
      <button type="button" onClick={()=>onPageResults(node.id)}>페이지 결과 설정<AppIcon name="arrowRight" size={14}/></button>}
  </div>
  const needTestValues = !upOpen && upFilled < upTokens.length && !missingHttpAddress(node)
  const showTestValues = () => {
    setUpOpen(true)
    requestAnimationFrame(()=>{
      const root = testInputs.current
      if (!root || root.closest('[inert]')) return
      Array.from(root.querySelectorAll('input')).find(input=>!input.value.trim())?.focus()
    })
  }
  const quickPreview = node.type === 'http' && !twoCol && canEdit
  const toggleRequestPreview = (button: HTMLButtonElement) => {
    setPreviewOpen(!previewOpen)
    if (!quickPreview) return
    const pane = button.closest<HTMLElement>('.fl-node-settings-content')
    if (!pane) return
    const originalHeight = pane.scrollHeight
    if (!previewOpen) previousScroll.current = pane.scrollTop
    requestAnimationFrame(() => {
      if (!button.isConnected || pane.closest('[inert]')) return
      if (previewOpen) {
        pane.scrollTop = previousScroll.current
        return
      }
      // 큰 화면에서는 버튼이 아직 하단에 붙지 않는다. 펼친 높이만큼 보정하고 가려진 부분만 더 이동한다.
      pane.scrollTop = previousScroll.current + Math.max(0, pane.scrollHeight - originalHeight)
      previewArea.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
  }
  const previewToggle = <button type="button" aria-expanded={previewOpen}
    className={quickPreview ? 'fl-request-preview-toggle' : undefined} style={quickPreview ? undefined : advToggle}
    title="요청을 보내지 않고 주소와 내용을 확인합니다."
    onClick={(event) => toggleRequestPreview(event.currentTarget)}>
    <AppIcon name={quickPreview ? 'code' : previewOpen ? 'chevronDown' : 'chevronRight'} size={14}/> 요청 미리보기
  </button>
  const testAction = !twoCol && SINGLE_RUNNABLE.has(node.type) && canEdit ? (
    <div className="fl-node-test-action">
      {upstreamInputs && <div ref={testInputs} className="fl-node-test-result">{upstreamInputs}</div>}
      <div className="fl-node-test-row">
        {quickPreview && previewToggle}
        {quickPreview && !modal && environmentLabel}
        <button type="button" onClick={needTestValues ? showTestValues : runSingle} disabled={singleRunning} style={wbRunBtn}
          title={needTestValues ? '이 노드만 테스트할 때 쓸 앞 단계의 값을 입력합니다.' : '현재 입력을 저장한 뒤 이 노드만 실행합니다.'}>
          {singleRunning ? '테스트 중…' : needTestValues ? '테스트 값 입력' : '이 노드 테스트'}
        </button>
        {!quickPreview && !modal && environmentLabel}
      </div>
      {runResultBox && <div ref={testResult} className="fl-node-test-result">{runResultBox}</div>}
    </div>
  ) : null

  // TCP 모달 워크벤치 — 오른쪽 응답 칼럼의 실행·결과 영역.
  const singleRunBlock = SINGLE_RUNNABLE.has(node.type) && canEdit ? (
    <div style={{ marginTop: 10 }}>
      {upstreamInputs}
      <button onClick={runSingle} disabled={singleRunning} style={singleBtn}
        title="이 노드만 즉석 실행합니다. 활성 환경변수({{키@env}})·시크릿({{이름@secret}})은 적용되고, 이전 노드 값은 위 입력폼으로 넣습니다.">
        {singleRunning ? '실행 중…' : '▶ 이 노드만 실행'}
      </button>
      {runResultBox}
    </div>
  ) : null

  return (
    <aside key={targetKey} className="fl-editor-inspector" data-node-settings={modal ? 'modal' : 'docked'} aria-label="노드 편집" style={{ ...shell, width, containerType: 'inline-size', minWidth: 0 }}>
      <header style={{ padding: modal ? '14px 16px 12px' : '14px 16px', borderBottom: '1px solid var(--fl-border)' }}>
        {/* 모달(큰 화면)에선 헤더도 본문과 같은 중앙 칼럼 폭. 이름은 입력창이 아니라 '화면 제목'처럼 —
            타입·#id 메타와 활성 환경(실행에 적용될 컨텍스트)을 헤더에 통합한다. */}
        <div style={{ display: 'flex', alignItems: 'center', gap: modal ? 10 : 7, width: '100%', ...(modal ? { maxWidth: modalColW, margin: '0 auto' } : null) }}>
          <NodeTypeIcon type={node.type} size={modal ? 32 : 28} />
          {modal ? (
            <div style={{ flex: 1, minWidth: 0 }}>
              <input
                aria-label="노드 이름" readOnly={!canEdit} value={node.name ?? ''} placeholder={typeLabel(node.type)}
                onChange={(e) => update(id, { name: e.target.value })}
                className="fl-name-input"
                style={{ width: '100%', maxWidth: 520, border: '1px solid transparent', borderRadius: 'var(--fl-radius)', background: 'transparent', padding: '3px 6px', fontFamily: 'var(--fl-font-head)', fontWeight: 700, fontSize: 18, color: 'var(--fl-text)' }}
              />
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, minWidth: 0, marginTop: 2, paddingLeft: 6, fontSize: 11, color: 'var(--fl-text-muted)', fontFamily: 'var(--fl-font-mono)' }}>
                <button onClick={() => copyText(id, '노드 id 를 복사했습니다.')} title="노드 id 복사"
                  style={{ border: 'none', background: 'transparent', padding: 0, minWidth: 0, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', font: 'inherit', color: 'inherit', cursor: 'pointer' }}>
                  {typeLabel(node.type)} · #{id} ⧉
                </button>
                <span aria-hidden style={{ opacity: .5 }}>│</span>
                {environmentLabel}
              </div>
            </div>
          ) : (
            <input aria-label="노드 이름" readOnly={!canEdit} value={node.name ?? ''} placeholder={typeLabel(node.type)} onChange={(e) => update(id, { name: e.target.value })} style={{ ...field, fontWeight: 600, fontFamily: 'var(--fl-font-head)' }} />
          )}
          {onExpand && (
            <button onClick={onExpand} aria-label="넓게 편집" title="넓은 모달로 편집" style={iconBtn}>⤢</button>
          )}
          {onCollapse && (
            <button onClick={onCollapse} aria-label="속성 패널 접기" title="접기" style={iconBtn}>»</button>
          )}
          {modal
            ? <button onClick={onCloseModal} aria-label="모달 닫기" title="닫기(도킹으로)" style={closeBtn}>×</button>
            : <button onClick={() => selectNode(null)} aria-label="패널 닫기" style={closeBtn}>×</button>}
        </div>
      </header>

      {/* 모달(큰 화면)에선 내용을 편한 폭의 중앙 칼럼으로 — 2단 타입(http/tcp)은 넓게 */}
      <div className="fl-node-settings-content" style={{ padding: modal ? '20px 28px' : '16px 18px', overflowY: 'auto', flex: 1, minHeight: 0, minWidth: 0, boxSizing: 'border-box', ...(modal ? { width: '100%', maxWidth: modalColW, margin: '0 auto' } : null) }}>
        {!canEdit && <p role="status" style={{ ...hintP, marginTop: 0 }}>{canvasLocked ? '캔버스 잠금 상태입니다.' : '읽기 전용입니다. 설정과 실행 결과를 확인하거나 복사할 수 있습니다.'}</p>}
        <AgentSettings bindings={agentBindings} node={node} update={patch => update(id, patch)} disabled={!canEdit} />
        {unreachable && (
          <div style={{ marginTop: 10, padding: '8px 10px', border: '1px solid var(--fl-put)', borderRadius: 'var(--fl-radius-sm)', background: 'color-mix(in srgb, var(--fl-put) 12%, transparent)', fontSize: 12, color: 'var(--fl-text)', lineHeight: 1.5 }}>
            <div className="fl-step-warning"><span>시작과 연결되지 않아 실행에서 빠집니다.</span>
              {canEdit && !modal && <RestoreLink node={node} inline/>}
            </div>
          </div>
        )}

        {(node.type === 'note' || node.type === 'group') && (
          <>
            {node.type === 'note' ? (
              <>
                <label style={label}>메모 내용</label>
                <textarea readOnly={!canEdit}
                  aria-label="메모 내용"
                  style={{ ...field, minHeight: 110, resize: 'vertical', lineHeight: 1.5 }}
                  value={node.noteText ?? ''}
                  onChange={(e) => update(id, { noteText: e.target.value })}
                  placeholder="메모를 입력하세요… (캔버스의 노드 안에서도 바로 입력됩니다)"
                />
              </>
            ) : (
              <>
                <label style={label}>크기 (px · 그리드 22 배수로 스냅)</label>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input readOnly={!canEdit}
                    aria-label="영역 폭"
                    type="number"
                    step={22}
                    min={110}
                    style={{ ...field, width: 100 }}
                    value={node.groupW ?? 396}
                    onChange={(e) => update(id, { groupW: Math.max(110, Math.round((Number(e.target.value) || 396) / 22) * 22) })}
                  />
                  <span style={{ color: 'var(--fl-text-muted)', fontSize: 12 }}>×</span>
                  <input readOnly={!canEdit}
                    aria-label="영역 높이"
                    type="number"
                    step={22}
                    min={66}
                    style={{ ...field, width: 100 }}
                    value={node.groupH ?? 264}
                    onChange={(e) => update(id, { groupH: Math.max(66, Math.round((Number(e.target.value) || 264) / 22) * 22) })}
                  />
                </div>
              </>
            )}

            <label style={label}>색</label>
            <div role="group" aria-label="주석 색" style={{ display: 'flex', gap: 8 }}>
              {Object.entries(ANNO_COLORS).map(([key, c]) => {
                const active = (node.noteColor ?? (node.type === 'group' ? 'gray' : 'yellow')) === key
                return (
                  <button
                    key={key}
                    type="button"
                    title={c.label}
                    aria-label={`색: ${c.label}`}
                    aria-pressed={active}
                    onClick={() => update(id, { noteColor: key })}
                    style={{
                      width: 26,
                      height: 26,
                      borderRadius: 'var(--fl-radius)',
                      cursor: 'pointer',
                      background: c.bg,
                      border: active ? `2px solid ${c.border}` : '1px solid var(--fl-border)',
                      boxShadow: active ? '0 0 0 2px var(--fl-surface), 0 0 0 3.5px ' + c.border : 'none',
                    }}
                  />
                )
              })}
            </div>

            <p style={hintP}>
              {node.type === 'note'
                ? '메모는 캔버스 주석입니다 — 연결·실행과 무관하고, 실행 시 건너뜁니다.'
                : '영역 박스는 노드들 뒤에 깔리는 표시용 사각형입니다 — 제목바를 드래그해 옮기고, 우하단 모서리로 크기를 조절합니다. 실행과 무관합니다.'}
            </p>
          </>
        )}

        {node.type === 'switch' && (() => {
          const ports = node.switchPorts?.length ? node.switchPorts : [{ id: '1', label: '1' }, { id: '2', label: '2' }]
          const active = node.switchActive ?? ports[0].id
          const removePort = (pid: string) => {
            const next = ports.filter((p) => p.id !== pid)
            update(id, { switchPorts: next, switchActive: active === pid ? next[0]?.id : active })
          }
          const addPort = () => {
            let n2 = ports.length + 1
            while (ports.some((p) => p.id === String(n2))) n2++
            update(id, { switchPorts: [...ports, { id: String(n2), label: String(n2) }] })
          }
          return (
            <>
              <label style={label}>실행 경로 선택</label>
              <div style={{ display: 'grid', gap: 6 }}>
                {ports.map((p) => (
                  <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input disabled={!canEdit}
                      type="radio"
                      name={`sw-active-${id}`}
                      aria-label={`트랙 ${p.label || p.id} 로 전환`}
                      checked={active === p.id}
                      onChange={() => update(id, { switchActive: p.id })}
                      style={{ accentColor: 'var(--fl-put)', cursor: 'pointer' }}
                    />
                    <span style={{ fontFamily: 'var(--fl-font-mono)', fontSize: 11, color: 'var(--fl-text-muted)', width: 16, textAlign: 'center' }}>{p.id}</span>
                    <input readOnly={!canEdit}
                      aria-label={`트랙 ${p.id} 이름`}
                      style={{ ...field, flex: 1 }}
                      value={p.label ?? ''}
                      placeholder={`트랙 ${p.id}`}
                      onChange={(e) => update(id, { switchPorts: ports.map((x) => (x.id === p.id ? { ...x, label: e.target.value } : x)) })}
                    />
                    <button
                      onClick={() => removePort(p.id)}
                      disabled={ports.length <= 2}
                      aria-label={`트랙 ${p.label || p.id} 삭제`}
                      title={ports.length <= 2 ? '트랙은 최소 2개' : '트랙 삭제(연결도 제거)'}
                      style={{ ...braceBtn, color: ports.length <= 2 ? 'var(--fl-text-muted)' : 'var(--fl-fail)', cursor: ports.length <= 2 ? 'not-allowed' : 'pointer' }}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
              {ports.length < 6 && (
                <button onClick={addPort} style={{ ...addDashed, marginTop: 8, width: '100%' }}>+ 경로 추가</button>
              )}
              <p style={hintP}>
                열차 선로 전환기처럼 <b>젖혀둔 트랙 하나로만</b> 실행이 흐르고, 나머지 트랙의 하류는 건너뜁니다(조건 평가 없음).
                캔버스에서 노드의 트랙을 클릭해도 전환됩니다 — 테스트 중 mock 경로 ↔ 실제 경로 전환 같은 용도.
              </p>
            </>
          )
        })()}

        {node.type === 'http' && (() => {
          // URL 을 이루는 요소들 — 도킹(세로 흐름)과 모달(워크벤치 바)에서 배치만 달리 재사용
          const methodEl = (
            <select aria-label="메서드" disabled={!canEdit} style={{ ...methodSel(node.method), alignSelf: 'flex-start' }} value={method} onChange={e => updateRequest({ method: e.target.value as HttpMethod })}>
              {METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          )
          const showPath = !!node.path || usesMock || pathOpen
          const missing = missingHttpAddress(node)
          const isUrlVariable = (key: string) => /^https?:\/\//i.test(agentEnvVars[key]?.trim()) || /(?:^|[_.-])base[_.-]?url$/i.test(key)
          const fixedBase = !!agentEnvName && !usesMock && fixedHttpOrigin(baseUrlValue) && Object.keys(agentEnvVars).some(isUrlVariable)
          const targetLabel = (
            <span className="fl-target-label fl-http-target">
              <span>{usesMock ? '연결 대상' : '요청 URL'}
                {fixedBase && <small className="fl-fixed-origin" title="환경을 바꿔도 이 주소를 사용합니다. 변수에서 환경의 기본 주소를 선택할 수 있습니다.">고정 주소</small>}
              </span>
              {canEdit && !usesMock && !node.path && (
                <button type="button" className="fl-target-link" aria-expanded={pathOpen}
                  onClick={() => setPathTarget(pathOpen ? null : targetKey)}>{pathOpen ? '경로 접기' : '경로 추가'}</button>
              )}
              <NodeMockTarget node={node} disabled={!canEdit || singleRunning} update={updateRequest}/>
            </span>
          )
          const baseUrlEl = usesMock ? <div className="fl-http-mock">
            <code title={'Mock ID '+node.agentMock}>{mockLabel}</code>
            {canEdit && <button type="button" className="fl-target-link"
              onClick={() => update(id, { agentMock: undefined, baseUrl: '', baseUrlBound: null })}>주소 직접 입력</button>}
          </div> : node.baseUrlBound && !isTokenizable(node.baseUrlBound) ? (
            // 토큰 문법 밖 키/id 의 구(舊) bound — 이관하면 조용히 깨지므로 구조적 바인딩 칩 유지
            <BindingChip binding={node.baseUrlBound} sourceType={sourceType(node.baseUrlBound)} onRemove={canEdit ? () => update(id, { baseUrlBound: null }) : undefined} />
          ) : (<div key={id} data-http-address={id} ref={firstFieldRoot}>
            <TokenInput trimPaste readOnly={!canEdit}
              ariaLabel="요청 URL"
              isUrlVariable={isUrlVariable}
              environmentLabel={`${source === 'local' ? '내 PC' : '서버'} · ${agentEnvName || '공통 환경'}`}
              value={baseUrlValue}
              onChange={(v) => update(id, { baseUrl: v, baseUrlBound: null, agentMock: undefined })}
              sources={sources}
              placeholder={showPath ? '기본 주소 입력' : '전체 URL 붙여넣기'}
            /></div>
          )
          const pathEl = showPath && (
            <div className="fl-node-request-path">
              <span>요청 경로</span>
              <TokenInput trimPaste readOnly={!canEdit}
                ariaLabel="요청 경로"
                environmentLabel={`${source === 'local' ? '내 PC' : '서버'} · ${agentEnvName || '공통 환경'}`}
                value={node.path ?? ''}
                autoFocus={canEdit && pathOpen && !node.path && !usesMock}
                onChange={path => { if (canEdit) { setPathTarget(targetKey); update(id, { path }) } }}
                sources={sources}
                placeholder="/orders"
              />
            </div>
          )
          const urlExtras = (
          <>
            {usesMock && <div className="fl-http-address-note" title="실행기 내부 주소입니다. 요청 미리보기에서 경로와 쿼리를 합친 주소를 확인하세요.">
              <span>{resources.agent === 'local' ? '내 PC' : '서버'} · Mock 기본 주소</span>
              {mockBase ? <code>{mockBase}</code> : <span>{resources.available && mockFleet.isPending ? '주소 확인 중…' : '실행 위치와 Mock 연결을 확인하세요.'}</span>}
            </div>}
            {invalidHttpScheme(node) && <div role="alert" style={{color:'var(--fl-fail)',fontSize:12}}>{invalidSchemeHint}</div>}
            {!usesMock && !!node.path && (
              <div className="fl-http-address-note">
                {missing ? <span>기본 주소 뒤에 경로가 붙습니다.</span> : <>
                  <span>{baseUrlValue.includes('?') ? '쿼리 뒤에 경로가 붙습니다.' : '합친 주소'}</span>
                  <code>{mergedUrl}</code>
                </>}
                {canEdit && !!baseUrlValue && <button type="button" className="fl-target-link" onClick={() => {
                  update(id, { path: '' })
                  setPathTarget(null)
                }}>경로 지우기</button>}
              </div>
            )}
            {canEdit && urlQuery && (
              <button type="button" onClick={extractQueryToParams} style={smartLink}>
                쿼리 {urlQuery.count}개를 {node.paramsRaw ? 'Raw' : '필드'}로 옮기기
              </button>
            )}
          </>
          )
          const reqRest = (
          <>

            <div className="fl-http-tools">
              {canEdit && <button type="button" onClick={() => setCurlText(curlText === null ? '' : null)} aria-expanded={curlText !== null}>cURL 붙여넣기</button>}
              {!usesMock && !missing && <button type="button" onClick={copyCurl} title="토큰을 유지한 채 cURL 명령을 복사합니다.">cURL 복사</button>}
              <button type="button" onClick={() => setAdvOpen(v => !v)} aria-expanded={advOpen}>
                {node.charset || 'UTF-8'}<AppIcon name={advOpen ? 'chevronDown' : 'chevronRight'} size={13}/>
              </button>
            </div>
            {canEdit && curlText !== null && (
              <div style={{ marginTop: 6 }}>
                <textarea aria-label="cURL 명령" autoFocus style={{ ...mono, minHeight: 74, resize: 'vertical' }} value={curlText} onChange={(e) => setCurlText(e.target.value)}
                  placeholder="curl -X POST 'https://api.example.com/pay' -H 'Authorization: Bearer ...' --data '{&quot;amount&quot;:1000}'" />
                <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                  <button onClick={() => applyCurl(curlText)} style={{ ...braceBtn, width: 'auto', padding: '0 14px', color: 'var(--fl-primary)', fontWeight: 600 }}>적용</button>
                  <button onClick={() => setCurlText(null)} style={ghostMini}>취소</button>
                </div>
              </div>
            )}

            {advOpen && (
              <div style={{ borderLeft: '2px solid var(--fl-border)', paddingLeft: 10, marginTop: 4 }}>
                <label style={label}>문자셋 (요청 인코딩 · 응답 디코딩)</label>
                <select disabled={!canEdit} style={field} value={node.charset ?? 'UTF-8'} onChange={(e) => update(id, { charset: e.target.value })}>
                  {CHARSETS.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                {node.reqMode === 'client' && (node.charset ?? 'UTF-8') !== 'UTF-8' && (
                  <p style={{ ...hintP, color: 'var(--fl-put)' }}>
                    ⚠ 클라이언트 모드는 브라우저가 요청을 UTF-8로 보내고 응답 디코딩도 브라우저가 처리합니다. 선택한 문자셋은 <b>서버 모드</b>에서 완전히 적용됩니다. (urlencoded/form 요청은 클라이언트 모드에서도 정상)
                  </p>
                )}
              </div>
            )}

            {/* 프리셋 — 흔한 조합을 한 번에(method+본문 종류) */}
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 12 }}>
              <span style={{ fontSize: 12, color: 'var(--fl-text-muted)', fontWeight: 600, flexShrink: 0 }}>프리셋</span>
              <div style={miniSeg} role="group" aria-label="요청 프리셋">
                {([['get', 'GET'], ['json', 'JSON'], ['form', 'Form'], ['raw', 'Raw']] as const).map(([k, lbl]) => (
                  <button key={k} type="button" onClick={() => applyPreset(k)} style={miniSegBtn(presetKey === k)}
                    title={k === 'get' ? 'GET 조회' : k === 'json' ? 'POST + JSON 본문' : k === 'form' ? 'POST + Form(x-www-form-urlencoded)' : 'POST + Raw 본문'}>{lbl}</button>
                ))}
              </div>
            </div>

            {bodyConvNote && <p style={{ ...hintP, color: 'var(--fl-put)' }}>⚠ {bodyConvNote}</p>}

            <div className="fl-http-tabs" role="group" aria-label="HTTP 요청 구성">
              {([['query', '쿼리', paramCount], ['headers', '헤더', headerCount], ['body', '본문', bodyFilled ? '•' : '']] as const).map(([key, title, count]) => <button key={key} type="button" aria-pressed={requestPart === key} onClick={() => setRequestPart(key)}>{title}{count ? ` (${count})` : ''}</button>)}
              <AppSchemeSettings key={'qr:' + id} nodes={[node]} disabled={!canEdit} compact/>
            </div>
            <HttpSection fixed hidden={requestPart !== 'query'} title="쿼리 (URL)" badge={paramCount ? String(paramCount) : ''} open onToggle={() => toggleSec('query')}
              right={<div style={miniSeg} role="group" aria-label="쿼리 입력 방식">
                <button type="button" onClick={() => switchKvRaw('params', false)} style={miniSegBtn(!node.paramsRaw)}>필드</button>
                <button type="button" onClick={() => switchKvRaw('params', true)} style={miniSegBtn(!!node.paramsRaw)}>Raw</button>
              </div>}>
              {node.paramsRaw ? (
                <div>
                  <textarea ref={el => { rawFields.current.rawParams = el }} readOnly={!canEdit} style={{ ...mono, minHeight: 90, resize: 'vertical' }} value={node.rawParams ?? ''} onChange={(e) => update(id, { rawParams: e.target.value })} placeholder="a=1&b=2  또는 { } 로 데이터 삽입" />
                  <button onClick={() => setPick('rawParams')} style={{ ...braceBtn, width: 'auto', padding: '0 10px', marginTop: 4 }} title="데이터 삽입"><DataInsertIcon /></button>
                </div>
              ) : (
                <KeyValueEditor connectValues="쿼리" readOnly={!canEdit} rows={fields.params ?? []} onChange={(rows) => setRows('params', rows)} sources={sources} warnDupes={false} />
              )}
            </HttpSection>

            <HttpSection fixed hidden={requestPart !== 'headers'} title="헤더" badge={headerCount ? String(headerCount) : ''} open onToggle={() => toggleSec('headers')}
              right={<div style={miniSeg} role="group" aria-label="헤더 입력 방식">
                <button type="button" onClick={() => switchKvRaw('headers', false)} style={miniSegBtn(!node.headersRaw)}>필드</button>
                <button type="button" onClick={() => switchKvRaw('headers', true)} style={miniSegBtn(!!node.headersRaw)}>Raw</button>
              </div>}>
              {node.headersRaw ? (
                <div>
                  <textarea ref={el => { rawFields.current.rawHeaders = el }} readOnly={!canEdit} style={{ ...mono, minHeight: 90, resize: 'vertical' }} value={node.rawHeaders ?? ''} onChange={(e) => update(id, { rawHeaders: e.target.value })} placeholder={'Authorization: Bearer ...\nContent-Type: application/json'} />
                  <button onClick={() => setPick('rawHeaders')} style={{ ...braceBtn, width: 'auto', padding: '0 10px', marginTop: 4 }} title="데이터 삽입"><DataInsertIcon /></button>
                </div>
              ) : (
                <KeyValueEditor readOnly={!canEdit} rows={fields.headers ?? []} onChange={(rows) => setRows('headers', rows)} sources={sources} />
              )}
            </HttpSection>

            {hasBody ? (
              <HttpSection fixed hidden={requestPart !== 'body'} title="본문" badge={bodyFilled ? '•' : ''} open onToggle={() => toggleSec('body')}
                right={<select disabled={!canEdit} style={{ ...field, width: 'auto', padding: '5px 6px', fontSize: 12 }} value={bodyKind} onChange={(e) => changeBodyType(e.target.value as BodyType)} aria-label="본문 종류">
                  <option value="json">JSON</option>
                  <option value="urlencoded">Form</option>
                  <option value="xml">XML</option>
                  <option value="raw">Raw</option>
                </select>}>
                {contentType && <div style={{ marginBottom: 8 }}><span style={ctChip} title="실제로 전송될 Content-Type (자동)">Content-Type: {contentType}</span></div>}
                {STRUCTURED_BODY.includes(bodyKind) && (
                  <div style={{ ...miniSeg, marginBottom: 10 }} role="group" aria-label="바디 입력 방식">
                    <button type="button" onClick={() => switchBodyMode(false)} style={miniSegBtn(!node.jsonRaw)}>필드</button>
                    <button type="button" onClick={() => switchBodyMode(true)} style={miniSegBtn(!!node.jsonRaw)}>Raw</button>
                  </div>
                )}
                {(bodyKind === 'raw' || bodyKind === 'xml' || (STRUCTURED_BODY.includes(bodyKind) && !!node.jsonRaw)) ? (
                  <div>
                    {modal && (bodyKind === 'json' || bodyKind === 'xml') ? (
                      // 워크벤치: 본문을 인라인 코드 편집기(하이라이트·문법 체크)로 — 넓어진 공간을 실제로 쓴다
                      <div style={{ position: 'relative' }}>
                        <Suspense fallback={<textarea ref={el => { rawFields.current.rawBody = el }} style={{ ...mono, minHeight: 240 }} value={node.rawBody ?? ''} readOnly={!canEdit} aria-label="요청 본문 코드" onChange={(e) => update(id, { rawBody: e.target.value })} placeholder={rawBodyPlaceholder(bodyKind)} />}>
                          <div style={{ height: 260, display: 'flex', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', overflow: 'hidden' }}>
                            <CodeEditorLazy ref={rawCode} value={node.rawBody ?? ''} onChange={(v) => update(id, { rawBody: v })} language={bodyKind === 'xml' ? 'xml' : 'json'} readOnly={!canEdit} ariaLabel="요청 본문 코드" />
                          </div>
                        </Suspense>
                        <ExpandCorner onClick={() => setBigEdit('rawBody')} />
                      </div>
                    ) : (
                      <div style={{ position: 'relative' }}>
                        <textarea ref={el => { rawFields.current.rawBody = el }} readOnly={!canEdit} style={{ ...mono, minHeight: 130, resize: 'vertical' }} value={node.rawBody ?? ''} onChange={(e) => update(id, { rawBody: e.target.value })} placeholder={rawBodyPlaceholder(bodyKind)} />
                        <ExpandCorner onClick={() => setBigEdit('rawBody')} />
                      </div>
                    )}
                    <button onClick={() => setPick('rawBody')} style={{ ...braceBtn, width: 'auto', padding: '0 10px', marginTop: 4 }} title="데이터 삽입"><DataInsertIcon /></button>
                  </div>
                ) : (
                  <>
                    <KeyValueEditor connectValues="본문" readOnly={!canEdit} rows={fields.body ?? []} onChange={(rows) => setRows('body', rows)} sources={sources} showType={bodyKind === 'json'} />
                    {bodyKind === 'json' && (
                      <p style={{ ...hintP, marginTop: 6 }}>
                        중첩 키는 <code>customer.name</code>처럼 입력하세요. JSON 전체는 Raw에 붙여넣을 수 있습니다.
                      </p>
                    )}
                  </>
                )}
              </HttpSection>
            ) : requestPart === 'body' && (
              <p style={hintP}>{method} 요청은 본문을 보내지 않습니다.
                {canEdit && <button type="button" style={smartLink} onClick={() => updateRequest({ method: 'POST' })}>POST로 변경</button>}
              </p>
            )}

          </>
          )
          const respCfg = (
          <>
            {/* 응답 매핑 */}
            <HttpSection title="응답 매핑" open={secIsOpen('resp')} onToggle={() => toggleSec('resp')}
              right={<select disabled={!canEdit} style={{ ...field, width: 'auto', padding: '5px 6px', fontSize: 12 }} value={normRespType(node.respType)} onChange={(e) => update(id, { respType: e.target.value as RespType })} aria-label="응답 타입">
                {RESP_TYPES.map((r) => <option key={r} value={r}>{respTypeLabel(r)}</option>)}
              </select>}>
              {node.respType === 'query' && (
                <p style={{ ...hintP, marginTop: 0 }}>응답이 URL/쿼리스트링(<code style={{ fontFamily: 'var(--fl-font-mono)', fontSize: 11 }}>…?code=0000&tid=T1</code>)이면 ? 뒤 파라미터가 키-값으로 제공됩니다.</p>
              )}
              {KEYED_RESP.includes(node.respType ?? 'json') ? (
                <>
                  {responseMapping}
                  {outputTitle}
                  <OutputsEditor readOnly={!canEdit} outputs={node.outputs ?? []} onChange={(outputs) => update(id, { outputs })} nodeId={id} usageOf={usageOf} onGoto={gotoDestination} />
                </>
              ) : (
                <>
                  <p style={{ ...hintP, marginTop: 0 }}>{node.respType === 'binary' ? '이진 응답 — 키 추출 없이 본문 전체가 body 값 하나.' : '텍스트 응답 — 키 없이 본문 전체가 body 값 하나. 하위에서 body 로 바인딩.'}</p>
                  {(node.outputs?.length ?? 0) > 0 && (
                    <p style={{ ...hintP, color: 'var(--fl-put)' }}>⚠ 이 타입에서는 기존 출력 키({(node.outputs ?? []).map((o) => o.key).filter(Boolean).join(', ')})가 무시됩니다.</p>
                  )}
                </>
              )}
            </HttpSection>

          </>
          )
          // 요청 미리보기(실행 전 템플릿 확인) — 워크벤치에선 '요청' 칼럼에, 도킹에선 응답 설정 아래에
          const previewBlock = (
          <>
            {!quickPreview && previewToggle}
            {request && (
              <div ref={previewArea} role="region" aria-label="요청 미리보기" className="fl-http-request-preview">
                <pre style={singlePre}>{showTemplate ? request.template : request.display}</pre>
                <div className="fl-http-tools">
                  {request.display !== request.template && <button type="button"
                    onClick={() => setShowTemplate(v => !v)}>{showTemplate ? '이름으로 보기' : '원문 보기'}</button>}
                  <button type="button" onClick={() => copyText(request.template, '요청 템플릿을 복사했습니다.')}>
                    <AppIcon name="copy" size={13}/>{request.display !== request.template ? '원문 복사' : '복사'}
                  </button>
                </div>
              </div>
            )}
          </>
          )
          // 작은 패널에서도 테스트 → 수신 결과 → 매핑 순서를 유지한다.
          if (!twoCol) return (
            <>
              {targetLabel}
              <div className="fl-http-address-row">
                {methodEl}
                <div style={{ flex: 1, minWidth: 0 }}>{baseUrlEl}</div>
              </div>
              {pathEl}
              {urlExtras}
              {reqRest}
              {previewBlock}
              {testAction}
              {lastRunBox}
              {respCfg}
            </>
          )
          // 전체화면 모달: API 워크벤치 — 상단 [메서드|URL|Path|▶실행] 바, 좌 요청 구성 / 우 실행 응답+출력 매핑
          // Ctrl/Cmd+Enter = 실행(포스트맨 근육기억)
          return (
            <div onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && canEdit && !singleRunning) { e.preventDefault(); void runSingle() } }}>
              <div className="fl-node-request-bar" data-path={showPath}>
                <div className="fl-node-request-method"><span>메서드</span>{methodEl}</div>
                <div className="fl-node-request-base">{targetLabel}{baseUrlEl}</div>
                {pathEl}
                {canEdit && (
                  <button onClick={runSingle} disabled={singleRunning} style={wbRunBtn}
                    title="이 노드만 즉석 실행 (Ctrl+Enter) — 응답이 오른쪽 패널에 표시됩니다. 환경변수·시크릿 적용, 이전 노드 값은 입력폼으로.">
                    {singleRunning ? '테스트 중…' : '이 노드 테스트'}
                  </button>
                )}
              </div>
              {urlExtras}
              <div className="fl-node-workbench-grid">
                <div style={{ minWidth: 0 }}><div style={colHead}>요청</div>{reqRest}{previewBlock}</div>
                <div style={{ minWidth: 0 }}>
                  <div style={colHead}>응답</div>
                  {upstreamInputs}
                  <div style={{ margin: '12px 0 4px' }}>
                    {runResultBox ?? lastRunBox ?? (
                      <div style={respEmpty}>
                        {singleRunning ? '테스트 중…' : '이 노드를 테스트하면 응답과 미매핑 필드가 표시됩니다.'}
                      </div>
                    )}
                  </div>
                  {respCfg}
                </div>
              </div>
            </div>
          )
        })()}

        {node.type === 'if' && (
          <ConditionEditor key={targetKey} readOnly={!canEdit}
            label="조건식"
            ariaLabel="조건식"
            value={node.condition}
            onChange={(v) => update(id, { condition: v })}
            sources={sources}
            placeholder="직접 입력하거나 { }로 값 삽입"
            emptyWarn="조건이 없으면 항상 참 경로로 진행합니다."
          >
            <p style={{ ...hintP, marginTop: 8 }}>조건을 만족하면 참 경로로, 아니면 거짓 경로로 진행합니다.</p>
          </ConditionEditor>
        )}

        {node.type === 'assert' && (
          <ConditionEditor key={targetKey} readOnly={!canEdit}
            label="검증 조건식"
            ariaLabel="검증 조건식"
            value={node.condition}
            onChange={(v) => update(id, { condition: v })}
            sources={sources}
            placeholder="직접 입력하거나 { }로 값 삽입"
            emptyWarn="조건을 비워 두면 검증에 실패합니다."
          >
            <p style={{ ...hintP, marginTop: 8 }}>조건을 만족하면 다음 단계로 진행하고, 아니면 실행을 중단합니다.</p>
          </ConditionEditor>
        )}

        {node.type === 'set' && (
          <VarsEditor readOnly={!canEdit} vars={node.vars ?? []} onChange={(vars) => update(id, { vars })} sources={sources} sourceType={sourceType} />
        )}

        {node.type === 'transform' && !catalog.allowed && <PluginResourceNotice catalog={catalog} />}
        {node.type === 'transform' && catalog.allowed && (
          <>
            <label style={label}>변환</label>
            <PluginResourceNotice catalog={catalog} selected={node.transformId ? [node.transformId] : []} />
            <TransformPicker
              list={transforms.data ?? []}
              value={node.transformId ?? ''}
              disabled={wsReadOnly || !resources.available || transforms.isError}
              loading={transforms.isPending}
              placeholder="선택… (검색 가능)"
              onCreateNew={wsReadOnly || !catalog.allowed ? undefined : () => window.open(appUrl(catalog.newLocation), '_blank')}
              onChange={(picked) => {
                if (picked === node.transformId) return // 같은 변환 재선택은 no-op(리셋 방지)
                const tr = (transforms.data ?? []).find((t) => t.id === picked)
                // 같은 입력 키의 기존 값/바인딩은 승계(파괴적 리셋 방지)
                const prev = node.fields?.body ?? []
                const body = (tr?.inputs ?? []).map((io) => {
                  const old = prev.find((f) => f.key === io.key)
                  return { id: newId(), key: io.key, value: old?.value ?? '', ...(old?.bound ? { bound: old.bound } : {}) }
                })
                const keptConfig: Record<string, string> = {}
                for (const p of tr?.params ?? []) if (node.config?.[p.key] != null) keptConfig[p.key] = node.config[p.key]
                update(id, {
                  transformId: picked,
                  config: keptConfig,
                  fields: { params: node.fields?.params ?? [], headers: node.fields?.headers ?? [], body },
                  outputs: (tr?.outputs ?? []).map((o) => ({ key: o.key, type: o.type })),
                })
              }}
            />
            {!node.transformId && <p style={{ ...hintP, color: 'var(--fl-put)', marginTop: 6 }}>⚠ 변환을 선택하세요 — 미선택이면 실행 시 실패합니다.</p>}
            {selectedTransform?.description && (
              <p style={{ fontSize: 12, color: 'var(--fl-text-muted)', marginTop: 6, lineHeight: 1.5, padding: '6px 8px', background: 'var(--fl-surface-2)', borderRadius: 6 }}>
                {selectedTransform.description}
                {selectedTransform.inputs.length > 0 && <><br /><span style={{ opacity: 0.85 }}>입력값은 아래 <b>입력</b> 칸(이 노드의 body 필드)에 넣거나 상위 노드에서 바인딩합니다.</span></>}
              </p>
            )}

            {selectedTransform?.inputs.map((io) => {
              const f = node.fields?.body?.find((x) => x.key === io.key)
              return (
                <div key={io.key}>
                  <label style={label}>입력 · {io.label}</label>
                  {f?.bound && !isTokenizable(f.bound) ? (
                    <BindingChip binding={f.bound} sourceType={sourceType(f.bound)} onRemove={canEdit ? () => setInputField(io.key, { bound: null }) : undefined} />
                  ) : (
                    <TokenInput readOnly={!canEdit}
                      ariaLabel={`입력 ${io.label}`}
                      value={f?.bound ? bindingToToken(f.bound) : (f?.value ?? '')}
                      onChange={(v) => setInputField(io.key, { value: v, bound: null })}
                      sources={sources}
                      placeholder="값 또는 { } 로 데이터 삽입"
                    />
                  )}
                </div>
              )
            })}

            {selectedTransform?.params.map((p) => {
              const val = node.config?.[p.key] ?? p.defaultValue
              const set = (v: string) => update(id, { config: { ...(node.config ?? {}), [p.key]: v } })
              return (
                <div key={p.key}>
                  <label style={label}>{p.label}</label>
                  {p.type === 'select' && (p.options?.length ?? 0) > 0 ? (
                    <select disabled={!canEdit} style={field} value={val} onChange={(e) => set(e.target.value)}>
                      {p.options!.map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : p.type === 'number' ? (
                    <input readOnly={!canEdit} type="number" style={field} value={val} placeholder={p.placeholder} onChange={(e) => set(e.target.value)} />
                  ) : p.type === 'textarea' ? (
                    <textarea readOnly={!canEdit} style={{ ...field, minHeight: 60, resize: 'vertical' }} value={val} placeholder={p.placeholder} onChange={(e) => set(e.target.value)} />
                  ) : (
                    <input readOnly={!canEdit} style={field} value={val} placeholder={p.placeholder} onChange={(e) => set(e.target.value)} />
                  )}
                </div>
              )
            })}

            {selectedTransform && selectedTransform.outputs.length > 0 && (
              <p style={{ fontSize: 12, color: 'var(--fl-text-muted)', marginTop: 10 }}>
                출력: {selectedTransform.outputs.map((o) => (
                  <code key={o.key} style={{ fontFamily: 'var(--fl-font-mono)', marginRight: 6 }}>{o.key}{o.type !== 'string' ? `:${o.type}` : ''}</code>
                ))} — 하위 노드에서 <code style={{ fontFamily: 'var(--fl-font-mono)' }}>{`{{ ${selectedTransform.outputs[0].key}@${node.name || node.id} }}`}</code> 로 바인딩.
              </p>
            )}

            {selectedTransform && <TransformPreview node={node} transform={selectedTransform} config={node.config ?? {}} />}
          </>
        )}

        {node.type === 'tcp' && (() => {
          const reqCol = (
            <TcpRequestPanel node={node} mockLabel={mockLabel} update={(p) => update(id, p)} sources={sources} canEdit={canEdit}
              preview={tcpPreview?.result ?? null} previewErr={tcpPreview?.error ?? null} onPreview={runTcpPreview} />
          )
          const respCol = (
          <>
            {twoCol && (
              <>
                {singleRunBlock}
                {!single && (lastRunBox ?? (
                  <div style={{ ...respEmpty, marginTop: 8 }}>
                    ▶ 실행하면 실제 전문 응답(응답 전문 표로 슬라이싱된 값)이 여기에 표시됩니다.
                  </div>
                ))}
              </>
            )}
            <TcpResponsePanel node={node} update={(p) => update(id, p)} canEdit={canEdit} />
          </>
          )
          return twoCol ? (
            <div className="fl-node-workbench-grid">
              <div style={{ minWidth: 0 }}><div style={colHead}>요청 전문 구성</div>{reqCol}</div>
              <div style={{ minWidth: 0 }}><div style={colHead}>응답 · 확인</div>{respCol}</div>
            </div>
          ) : (
            <>{reqCol}{respCol}</>
          )
        })()}

        {node.type === 'form' && (
          <>
            <label style={label}>열기 URL — 팝업/iframe 으로 열어 form 을 제출할 주소</label>
            <TokenInput readOnly={!canEdit}
              ariaLabel="열기 URL"
              value={node.formAction ?? ''}
              onChange={(v) => update(id, { formAction: v })}
              sources={sources}
              placeholder="https://pg.example.com/pay — { } 로 데이터 삽입"
            />
            {!((node.formAction ?? '').trim()) && <p style={{ ...hintP, color: 'var(--fl-put)', marginTop: 6 }}>⚠ 열기 URL 이 비어 있습니다 — 비면 이 노드가 실행 시 실패합니다.</p>}
            <label style={label}>메서드</label>
            <select disabled={!canEdit} style={{ ...field, width: 'auto' }} value={node.formMethod ?? 'POST'} onChange={(e) => update(id, { formMethod: e.target.value })}>
              <option value="POST">POST</option>
              <option value="GET">GET</option>
            </select>
            <label style={label}>표시 방식</label>
            <div style={miniSeg} role="group" aria-label="표시 방식">
              <button type="button" onClick={() => update(id, { formDisplay: 'popup' })} style={miniSegBtn((node.formDisplay ?? 'popup') === 'popup')}>팝업 창</button>
              <button type="button" onClick={() => update(id, { formDisplay: 'iframe' })} style={miniSegBtn(node.formDisplay === 'iframe')}>iframe 모달</button>
            </div>
            {/* 콜백 URL 헬퍼 — 그래프의 콜백 대기 노드 수신 URL 을 returnUrl 필드로 자동 삽입(결제/인증 표준 패턴) */}
            {(() => {
              const waitNodes = nodes.map((x) => asGraphNode(x.data)).filter((g) => g.type === 'wait')
              if (waitNodes.length === 0) {
                return <p style={{ ...hintP, color: 'var(--fl-put)', marginTop: 8 }}>콜백을 받으려면 이 뒤에 <b>콜백 대기</b> 노드를 두고, 그 수신 URL 을 아래 returnUrl 필드에 꽂으세요.</p>
              }
              const addReturnUrl = (waitId: string) => {
                const token = `{{ url@${waitId} }}`
                if (node.jsonRaw) {
                  update(id, { rawBody: `${(node.rawBody ?? '').trim()}${(node.rawBody ?? '').trim() ? '&' : ''}returnUrl=${token}` })
                } else {
                  const body = node.fields?.body ?? []
                  update(id, { fields: { params: fields.params ?? [], headers: fields.headers ?? [], body: [...body, { id: newId(), key: 'returnUrl', value: token }] } })
                }
              }
              return (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12, color: 'var(--fl-text-muted)' }}>↩ 콜백 URL 필드 추가:</span>
                  {waitNodes.map((w) => (
                    <button key={w.id} style={ghostMini} title={`returnUrl = {{ url@${w.id} }} 필드를 추가합니다`} onClick={() => addReturnUrl(w.id!)}>
                      {w.name || w.id}
                    </button>
                  ))}
                </div>
              )
            })()}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '12px 0 5px' }}>
              <label style={{ ...label, margin: 0 }}>Hidden 필드 (값마다 바인딩 가능)</label>
              <div style={miniSeg} role="group" aria-label="폼 데이터 입력 방식">
                <button type="button" onClick={() => switchFormRaw(false)} style={miniSegBtn(!node.jsonRaw)}>필드</button>
                <button type="button" onClick={() => switchFormRaw(true)} style={miniSegBtn(!!node.jsonRaw)}>Raw</button>
              </div>
            </div>
            {bodyConvNote && <p style={{ ...hintP, color: 'var(--fl-put)', marginTop: 0 }}>⚠ {bodyConvNote}</p>}
            {node.jsonRaw ? (
              <div>
                <textarea ref={el => { rawFields.current.rawBody = el }} readOnly={!canEdit} style={{ ...mono, minHeight: 100, resize: 'vertical' }} value={node.rawBody ?? ''} onChange={(e) => update(id, { rawBody: e.target.value })} placeholder="field1=value1&field2=value2  또는 { } 로 데이터 삽입" />
                <button onClick={() => setPick('rawBody')} style={{ ...braceBtn, width: 'auto', padding: '0 10px', marginTop: 4 }} title="데이터 삽입"><DataInsertIcon /></button>
              </div>
            ) : (
              <KeyValueEditor readOnly={!canEdit} rows={node.fields?.body ?? []} onChange={(rows) => update(id, { fields: { params: fields.params ?? [], headers: fields.headers ?? [], body: rows } })} sources={sources} />
            )}
            <p style={hintP}>
              실행 시 선택한 방식(<b>팝업 창</b> 또는 <b>페이지 내 iframe 모달</b>)으로 결제창을 열고 숨김 폼을 자동 제출한 뒤
              <b>기다리지 않고 즉시 다음 노드로</b> 진행합니다.
              사람의 인증/입력 결과는 다음 <b>콜백 대기</b> 노드가 받습니다 — 게이트웨이가 요구하는 필드명(returnUrl 등)의
              값에 {'{ }'} 로 <b>콜백 대기 노드의 수신 URL</b> 을 꽂는 것이 표준 패턴입니다.
              <b>iframe</b> 모드는 팝업 차단이 없고 같은 페이지에 뜹니다(✕·바깥 클릭으로 닫기). <b>팝업</b> 모드는 차단 시 실패합니다.
            </p>
          </>
        )}

        {node.type === 'wait' && (
          <>
            <label style={label}>타임아웃 (초)</label>
            <input readOnly={!canEdit}
              style={{ ...field, width: 120 }}
              type="number"
              min={1}
              value={node.waitTimeoutSec ?? 120}
              onChange={(e) => update(id, { waitTimeoutSec: Math.max(1, Number(e.target.value) || 120) })}
            />
            <p style={{ ...hintP, marginTop: 6 }}>시간 안에 콜백이 없으면 노드 실패 → 실행이 중단됩니다.</p>

            <label style={label}>콜백에 줄 응답</label>
            <select disabled={!canEdit} style={{ ...field, width: 'auto' }} value={node.callbackRespType ?? 'text'} onChange={(e) => update(id, { callbackRespType: e.target.value })}>
              {CALLBACK_RESP_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
            <div style={{ position: 'relative', marginTop: 6 }}>
              <textarea readOnly={!canEdit}
                style={{ ...mono, minHeight: 80, resize: 'vertical' }}
                value={node.callbackRespBody ?? ''}
                onChange={(e) => update(id, { callbackRespBody: e.target.value })}
                placeholder={node.callbackRespType === 'html' ? '<b>인증 완료 — 창을 닫으세요</b>' : 'OK'}
              />
              <ExpandCorner onClick={() => setBigEdit('callbackRespBody')} label="콜백 응답 크게 편집" />
            </div>
            {/* 자주 쓰는 콜백 응답 프리셋 — 형식+본문을 한 번에 채운다 */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 5 }}>
              <button style={ghostMini} onClick={() => update(id, { callbackRespType: 'text', callbackRespBody: 'OK' })} title="노티(웹훅) 응답 — 평문 OK">OK(노티)</button>
              <button style={ghostMini} onClick={() => update(id, { callbackRespType: 'html', callbackRespBody: '<script>window.close()</script><p style="font-family:sans-serif;text-align:center;margin-top:40px">완료되었습니다. 창을 닫아 주세요.</p>' })} title="인증/결제창 콜백 — 창 자동 닫기 HTML">창 닫기 HTML</button>
              <button style={ghostMini} onClick={() => update(id, { callbackRespType: 'json', callbackRespBody: '{"status":"0000","message":"OK"}' })} title="JSON ACK">JSON 승인</button>
            </div>
            <p style={{ ...hintP, marginTop: 6 }}>
              콜백(리다이렉트/노티)을 보낸 쪽이 받을 응답입니다. 인증 callback 이면 HTML("창을 닫으세요"),
              승인 알림 콜백이면 OK 같은 문자열. 콜백 수신 시 백엔드가 이 응답을 돌려줍니다.
            </p>

            <WaitReceiveUrl nodeId={id} />

            <div style={label}>콜백 응답 매핑</div>
            {responseMapping}
            {outputTitle}
            <OutputsEditor readOnly={!canEdit} outputs={node.outputs ?? []} onChange={(outputs) => update(id, { outputs })} nodeId={id} usageOf={usageOf} onGoto={gotoDestination} />
            <p style={hintP}>
              선언은 바인딩 피커 칩용입니다 — 실제로는 콜백 본문(JSON/urlencoded 파싱)의 <b>모든</b> 키가 출력이 되고,
              키 구조가 아니면 원문이 body 로 제공됩니다. 수신 URL 은 <code>{`{{ url@${id} }}`}</code> 로 어느 노드에서든 바인딩됩니다.
            </p>
          </>
        )}

        {node.type === 'input' && (
          <div key={'input:' + id} ref={firstFieldRoot} data-input-settings={id}>
            <div className="fl-node-fields-title">
              <span>입력 항목</span>
              {canEdit && onPreviewInput && !singleRunning && reachInfo.reachable.has(id) &&
                <button type="button" onClick={() => onPreviewInput(id)}>페이지 미리보기<AppIcon name="arrowRight" size={14}/></button>}
            </div>
            <WaitFieldsEditor fields={node.waitFields ?? []} readOnly={!canEdit} onChange={(waitFields) => update(id, { waitFields })} />
            {(node.waitFields ?? []).filter((f) => f.key?.trim()).length === 0 && <p style={{ ...hintP, color: 'var(--fl-put)', marginTop: 6 }}>⚠ 입력 필드가 없습니다 — 최소 1개(키)를 추가하세요.</p>}
            <details className="fl-editor-node-tools">
              <summary>페이지 안내 문구{node.waitMsg?.trim() ? ' 설정됨' : ''} · 제한 시간 {node.waitTimeoutSec ?? 300}초</summary>
              <label style={label}>입력 제한 시간(초)
                <input type="number" min={1} max={86400} style={field} readOnly={!canEdit} value={node.waitTimeoutSec ?? 300}
                  onChange={e=>update(id,{waitTimeoutSec: Math.max(1,Math.min(86400,Math.round(Number(e.target.value))||300))})}/>
              </label>
              <label style={label}>페이지 안내 문구 ({'{ }'} 토큰 가능)</label>
              <textarea ref={el => { rawFields.current.waitMsg = el }}
                style={{ ...field, minHeight: 60, resize: 'vertical' }}
                readOnly={!canEdit} aria-label="입력 페이지 안내 문구"
                value={node.waitMsg ?? ''}
                onChange={(e) => update(id, { waitMsg: e.target.value })}
                placeholder="휴대폰으로 받은 OTP를 입력하세요"
              />
              <button disabled={!canEdit} onClick={() => setPick('waitMsg')} style={{ ...braceBtn, width: 'auto', padding: '0 10px', marginTop: 4 }} title="데이터 삽입"><DataInsertIcon /></button>
            </details>
          </div>
        )}

        {(node.type === 'start' || node.type === 'end') && (
          <p style={{ fontSize: 13, color: 'var(--fl-text-muted)', marginTop: 14 }}>이 노드는 추가 설정이 없습니다.</p>
        )}

        {node.type !== 'http' && testAction}

        {/* 모달(큰 화면)에선 풀폭 알약 대신 우측 정렬 컴팩트 버튼 — 화면 비율에 맞게 */}
        <details key={id} className="fl-editor-node-tools">
          <summary>노드 정보·연결</summary>
        {/* 모달에선 타입·#id 가 헤더로 올라갔다 — 도킹에서만 표시 */}
        {!modal && (
          <button
            onClick={() => copyText(id, '노드 id 를 복사했습니다.')}
            title="노드 id 복사"
            style={{ border: 'none', background: 'transparent', padding: 0, fontSize: 11, color: 'var(--fl-text-muted)', fontFamily: 'var(--fl-font-mono)', cursor: 'pointer' }}
          >{typeLabel(node.type)} · #{id} ⧉</button>
        )}

        {(upstreamLinks.length > 0 || downstreamLinks.length > 0) && (
          <div style={{ marginTop: 10, display: 'grid', gap: 6 }}>
            {upstreamLinks.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <span style={{ fontSize: 11, color: 'var(--fl-text-muted)', minWidth: 42 }}>← 이전</span>
                {upstreamLinks.map((lk, i) => { const nl = nodeLabel(lk.id); const pl = portLabelOf(lk.id, lk.port); return (
                  <button key={'u' + lk.id + i} style={navChip} title={`${nl.name} 로 이동${pl ? ` (${pl} 갈래에서 옴)` : ''}`} onClick={() => focusNode(lk.id)}>
                    <span aria-hidden style={{ color: catColor(nl.type), flexShrink: 0 }}>{typeIcon(nl.type)}</span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{nl.name}</span>
                    {pl && <span style={portTag}>{pl}</span>}
                  </button>
                ) })}
              </div>
            )}
            {downstreamLinks.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <span style={{ fontSize: 11, color: 'var(--fl-text-muted)', minWidth: 42 }}>다음 →</span>
                {downstreamLinks.map((lk, i) => { const nl = nodeLabel(lk.id); const pl = portLabelOf(id, lk.port); return (
                  <button key={'d' + lk.id + i} style={navChip} title={`${nl.name} 로 이동${pl ? ` (${pl} 갈래로 나감)` : ''}`} onClick={() => focusNode(lk.id)}>
                    <span aria-hidden style={{ color: catColor(nl.type), flexShrink: 0 }}>{typeIcon(nl.type)}</span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{nl.name}</span>
                    {pl && <span style={portTag}>{pl}</span>}
                  </button>
                ) })}
              </div>
            )}
          </div>
        )}

        {/* 2단 모달(http/tcp)에선 단일 실행이 오른쪽 '응답·확인' 칼럼으로 이동 */}

        </details>

        {node.type !== 'start' && (
          <div style={{ display: 'flex', gap: 6, marginTop: 24, justifyContent: 'flex-end', borderTop: '1px solid var(--fl-border)', paddingTop: 14 }}>
            <button disabled={!canEdit} onClick={() => duplicateSelection()} style={{ ...ui.secondary, ...ui.mini }} title="이 노드 복제 (Ctrl+D)"><AppIcon name="copy" size={14} /> 복제</button>
            <button disabled={!canEdit} onClick={() => deleteNode(id)} style={{ ...ui.danger, minHeight: 28, padding: '0 10px', fontSize: 12 }}><AppIcon name="trash" size={14} /> 삭제</button>
          </div>
        )}
        {node.type === 'start' && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 24, borderTop: '1px solid var(--fl-border)', paddingTop: 14 }}><button disabled={!canEdit} onClick={() => deleteNode(id)} style={{ ...ui.danger, minHeight: 28, padding: '0 10px', fontSize: 12 }}><AppIcon name="trash" size={14} /> 삭제</button></div>
        )}
      </div>

      {pick && <BindingPicker sources={sources} onClose={() => setPick(null)} onPick={onPick} />}
      {bigEdit === 'rawBody' && (
        <BigTextEditor
          title="요청 본문 (Raw) — 크게 편집"
          readOnly={!canEdit}
          value={node.rawBody ?? ''}
          onChange={(v) => update(id, { rawBody: v })}
          onClose={() => setBigEdit(null)}
          sources={sources}
          language={node.bodyType === 'json' ? 'json' : node.bodyType === 'xml' ? 'xml' : node.bodyType === 'urlencoded' || node.bodyType === 'form' ? 'text' : 'auto'}
          placeholder={rawBodyPlaceholder(node.bodyType)}
          hint="입력 즉시 반영됩니다(Esc 로 닫기). {{ 키@노드 }} 토큰은 텍스트로 직접 쓸 수 있습니다(문법 경고로 표시될 수 있음 — 무해)."
        />
      )}
      {bigEdit === 'callbackRespBody' && (
        <BigTextEditor
          title="콜백에 줄 응답 본문 — 크게 편집"
          readOnly={!canEdit}
          value={node.callbackRespBody ?? ''}
          onChange={(v) => update(id, { callbackRespBody: v })}
          onClose={() => setBigEdit(null)}
          sources={sources}
          language={node.callbackRespType === 'html' ? 'html' : node.callbackRespType === 'json' ? 'json' : 'text'}
          placeholder={node.callbackRespType === 'html' ? '<!doctype html>\n<p>인증 완료 — 창을 닫으세요</p>' : 'OK'}
          hint="콜백을 보낸 쪽이 받을 응답 — HTML 이면 결제/인증 창에 그대로 렌더됩니다('창을 닫으세요' 패턴)."
        />
      )}
    </aside>
  )
}







/** input(사용자 입력) 노드의 입력 필드 정의 편집기 — 키가 그대로 출력 키가 된다. */
export function WaitFieldsEditor({ fields, onChange, readOnly = false, compact }: {
  fields: WaitFieldT[]
  onChange: (f: WaitFieldT[]) => void
  readOnly?: boolean
  compact?: {
    selected?: { id: string; focus: boolean }
    uses: { id?: string; name: string }[]
    follow: (id?: string) => void
    open: (id?: string) => void
  }
}) {
  const kinds: Record<string, string> = { string: '문자', textarea: '여러 줄', number: '숫자', boolean: '예/아니요', date: '날짜', ...choiceKinds, json: 'JSON' }
  const selected = compact?.selected
  const isCompact = !!compact
  const box = useRef<HTMLDivElement>(null)
  const newField = useRef<string | null>(null)
  const duplicate = duplicateKeys(fields.map(item => item.key))
  const upd = (index: number, patch: Partial<WaitFieldT>) => { if (!readOnly) onChange(fields.map((f, i) => (i === index ? { ...f, ...patch } : f))) }
  const add = () => {
    if (readOnly) return
    const id = newId()
    newField.current = id
    compact?.open(id)
    // 표시 이름을 먼저 쓸 수 있도록 노드 안에서 고유한 출력 키를 만든다.
    const used = new Set(fields.map(f => f.key?.trim()))
    let key = 'value'
    for (let index = 2; used.has(key); index++) key = 'value' + index
    onChange([...fields, { id, key, label: '', type: 'string', required: true }])
  }
  useEffect(() => {
    const targetId = selected?.id ?? newField.current
    if (targetId == null) return
    const target = Array.from(box.current?.querySelectorAll<HTMLInputElement>('[data-input-label]') ?? []).find(input => input.dataset.inputLabel === targetId)
    if (target) {
      if (newField.current === targetId || selected?.focus) target.focus({ preventScroll: true })
      if (selected?.focus) target.select()
      const region = isCompact ? target.closest<HTMLElement>('.fl-node-input-field') : null
      const pane = region?.closest<HTMLElement>('.fl-page-properties')
      if (region && pane) {
        const height = Math.min(window.innerHeight, pane.clientHeight)
        region.scrollIntoView({ block: region.offsetHeight >= height ? 'start' : 'nearest' })
      } else target.scrollIntoView({ block: 'nearest' })
      newField.current = null
    }
  }, [fields.length, selected, isCompact])
  return (
    <div ref={box} className="fl-node-input-fields">
      {isCompact && <div className="ip-fields-caption">
        <div>이 페이지의 입력 항목 <span>{fields.length}</span></div>
        <button type="button" disabled={readOnly} onClick={add}>+ 입력 필드</button>
      </div>}
      {duplicate.size > 0 && <p role="alert" style={{ ...hintP, color: 'var(--fl-put)', marginTop: 0 }}>중복된 출력 키가 있습니다: {[...duplicate].join(', ')}. 필드마다 다른 키를 사용하세요.</p>}
      {fields.map((f, i) => {
        const id = f.id || String(i)
        const open = !compact || id === selected?.id
        const kind = f.type ?? 'string'
        // 예전 입력은 타입마다 기본 필수 여부가 다르다. 직접 형식을 바꿀 때 화면에서 본 상태를 유지한다.
        const required = f.required ?? (kind === 'number' || isChoice(kind))
        const problem = kind === 'number' && rangeIssue(f)
        const title = f.label?.trim() || f.key?.trim() || `${i + 1}번 입력`
        const size = isChoice(kind) ? ' · ' + (f.options?.length ?? 0) + '개' : ''
        const used = open && !!compact?.uses.length
        const output = <label><span>출력 키{!compact && !readOnly && /^value\d*$/.test(f.key) && !duplicate.has(f.key) &&
          <small className="fl-key-hint">필요할 때만 변경</small>}</span><input aria-label={`입력 키 ${i + 1}`} readOnly={readOnly} data-input-key={id} style={mono} value={f.key} placeholder="예: amount" onChange={(e) => upd(i, { key: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); Array.from(box.current?.querySelectorAll<HTMLInputElement>('[data-input-label]') ?? []).find(input => input.dataset.inputLabel === id)?.focus() } }} /></label>
        const caption = <label><span>표시 이름</span><input aria-label={`입력 표시 이름 ${i + 1}`} readOnly={readOnly} data-input-label={id} style={field} value={f.label ?? ''} placeholder="예: 결제 금액" onChange={(e) => upd(i, { label: e.target.value })}
            onKeyDown={e => { if (!readOnly && e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && i === fields.length - 1) { e.preventDefault(); add() } }} /></label>
        const remove = <button type="button" disabled={readOnly} onClick={() => { if (!readOnly) onChange(fields.filter((_, j) => i !== j)) }} aria-label={`입력 필드 ${i + 1} 삭제`} style={iconBtn}>×</button>
        return <div key={id} className="fl-node-input-field" data-compact={isCompact} data-expanded={open}>
          {compact && <button type="button" className="fl-input-summary" aria-expanded={open}
            aria-label={title + ' 설정'} onClick={() => compact.open(open ? undefined : id)}>
            <strong>{title}</strong><span>{kinds[kind] || '문자'}{size}</span>
            <AppIcon name={open ? 'chevronDown' : 'chevronRight'} size={14}/>
          </button>}
          {open && <>
          <div className="fl-node-input-identity">
          {caption}
          <label><span>입력 형식</span><select aria-label={`입력 타입 ${i + 1}`} disabled={readOnly} style={field} value={f.type ?? 'string'} onChange={e => {
            const type = e.target.value
            upd(i, { type, ...(kind !== 'boolean' && { required }), ...optionPatch(type, f.options) })
          }}>
            {Object.entries(kinds).map(([type, name]) => <option key={type} value={type}>{name}</option>)}
          </select></label>
          </div>
          {compact ? <details className="ip-output" onToggle={event => {
            if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: 'nearest' })
          }}>
            <summary><span>출력 키</span><code>{f.key || '키 입력'}</code>
              {used && <b>{compact.uses.length}곳에 연결</b>}
              <AppIcon name="chevronDown" size={14}/>
            </summary>
            {used && <div className="ip-connected">
              {compact.uses.map(item => <button type="button" key={item.id ? 'node:' + item.id : 'result'}
                onClick={() => compact.follow(item.id)}>{item.name}<AppIcon name="chevronRight" size={13}/></button>)}
              <small>키를 바꾸거나 항목을 삭제하면 위 연결을 다시 설정해야 합니다.</small>
            </div>}
            <div className="ip-output-key">{output}{used && remove}</div>
          </details> : output}
          <div className="fl-node-input-actions">
          {kind !== 'boolean' && <label className="fl-input-flag">
            <input type="checkbox" disabled={readOnly} checked={required}
              aria-label={title + ' 필수'} onChange={e => upd(i, { required: e.target.checked })}/>필수
          </label>}
          {!readOnly && <RowMove i={i} len={fields.length} onMove={(d) => onChange(moveInList(fields, i, d))} />}
          {!used && remove}
          </div>
          {kind === 'number' && <div className="fl-input-range">
            {(['min', 'max'] as const).map(key => <label key={key}>{key === 'min' ? '최솟값' : '최댓값'}
              <input type="number" step="any" style={field} placeholder="제한 없음" readOnly={readOnly}
                value={f[key] ?? ''} onChange={e => upd(i, { [key]: e.target.value === '' ? undefined : e.target.valueAsNumber })}/>
            </label>)}
            <label className="fl-input-flag"><input type="checkbox" disabled={readOnly} checked={!!f.integer}
              onChange={e => upd(i, { integer: e.target.checked })}/>정수만</label>
            {problem && <small role="alert">{problem}</small>}
          </div>}
          {isChoice(f.type) && <ChoiceEditor kind={f.type} options={f.options} readOnly={readOnly}
            onChange={options => upd(i, { options })}/>}
          </>}
        </div>
      })}
      {!isCompact && <button type="button" disabled={readOnly} onClick={add} style={addDashed}>+ 입력 필드</button>}
    </div>
  )
}

/** wait 노드 수신 URL 표시 + 바인딩 토큰 복사. 콜백은 백엔드가 직접 받아 재개한다. */
function WaitReceiveUrl({ nodeId }: { nodeId: string }) {
  const { settingsApi } = useApi()

  // 설정(콜백 수신 주소)의 실제 적용값으로 표시 — 사이드바 설정에서 저장/수정, 기본은 접속 주소 자동
  const relay = useQuery({ queryKey: ['settings', 'relay'], queryFn: settingsApi.relay })
  const pattern = `${relay.data?.effective ?? '{백엔드}'}/relay/{실행ID}/cb/${nodeId}`
  const token = `{{ url@${nodeId} }}`
  return (
    <>
      <label style={label}>수신 URL — 이 주소로 콜백을 보내면 진행됩니다</label>
      <div style={{ display: 'flex', gap: 4 }}>
        <input style={mono} readOnly value={pattern} onFocus={(e) => e.currentTarget.select()} title="실행ID는 실행마다 새로 생성됩니다 — 정확한 주소는 실행 로그에 표시됩니다" />
        <button
          onClick={() => { void navigator.clipboard?.writeText(token).catch(() => {}) }}
          title={`바인딩 토큰 복사 — ${token}`}
          style={{ ...braceBtn, width: 'auto', padding: '0 10px', whiteSpace: 'nowrap' }}
        ><CopyIcon /></button>
      </div>
      <div style={{ display: 'flex', gap: 5, marginTop: 5 }}>
        <button
          style={ghostMini}
          title="이 수신 URL로 콜백을 보내는 curl 예시를 복사합니다(실행ID는 실행 로그의 실제 주소로 교체)."
          onClick={() => { void navigator.clipboard?.writeText(`curl -X POST '${pattern}' -H 'Content-Type: application/json' -d '{"resultCode":"0000","tid":"TEST-1"}'`).catch(() => {}) }}
        >cURL 예시 복사</button>
        <span style={{ fontSize: 11, color: 'var(--fl-text-muted)', alignSelf: 'center' }}>또는 실행 중 로그의 <b>테스트 콜백</b> 버튼</span>
      </div>
      <p style={{ ...hintP, marginTop: 6 }}>
        실행 시작 시 실행ID가 생성되어 URL 이 확정됩니다(정확한 주소는 실행 로그에 표시). 앞 노드(결제요청의 returnUrl/notiUrl 등)에서
        {'{ }'} 피커의 <b>수신 URL</b> 항목 또는 위 토큰으로 꽂아 쓰세요. 콜백은 <b>백엔드가 직접 받아</b> 실행을 재개합니다.
      </p>
    </>
  )
}

function appendCond(cond: string | undefined, s: string): string {
  return (cond ?? '') + (cond && !/\s$/.test(cond) ? ' ' : '') + s
}
/**
 * IF·ASSERT 공용 조건식 편집기 — 라벨 + 토큰 입력 + 빠른 삽입 스니펫 + 빈-조건 경고.
 * 두 노드가 같은 SpEL 조건 UI 를 쓰므로 한 곳으로 통합(중복 제거). 노드별 안내는 children 으로.
 */
function ConditionEditor({
  label: lbl, ariaLabel, value, onChange, sources, placeholder, emptyWarn, children, readOnly = false,
}: {
  label: string
  ariaLabel: string
  value: string | undefined
  onChange: (v: string) => void
  sources: BindableSource[]
  placeholder: string
  emptyWarn: string
  children?: ReactNode
  readOnly?: boolean
}) {
  const links = useMemo(() => availableLinks(sources, [], false), [sources])
  const current = parseSimpleCondition(value, links)
  const [direct, setDirect] = useState(false)
  const canBuild = !readOnly && links.length > 0 && (!value?.trim() || !!current)
  const manual = direct || !canBuild
  function edit(next: string) {
    if (readOnly) return
    setDirect(true)
    onChange(next)
  }
  return (
    <>
      {manual ? <>
        <label style={label}>{lbl}</label>
        <TokenInput readOnly={readOnly} ariaLabel={ariaLabel} value={value ?? ''} onChange={edit} sources={sources} placeholder={placeholder} />
        {!!value?.trim() && <CondSnippets readOnly={readOnly} onInsert={s => edit(appendCond(value, s))} />}
        {!readOnly && !links.length && !value?.trim() && <p className="fl-condition-help">앞 단계에 입력 항목이나 출력 키를 추가하면 여기에서 선택할 수 있습니다.</p>}
      </> : <ConditionBuilder key={value} links={links} current={current} onApply={onChange} />}
      {canBuild && <div className="fl-condition-mode">
        <span role="status">{current && !manual && `적용됨 · ${current.summary}`}</span>
        <button type="button" onClick={() => setDirect(!direct)}>{manual ? '앞 단계 값으로 만들기' : '조건식 직접 입력'}</button>
      </div>}
      {value?.trim() ? children : <p style={{ ...hintP, marginTop: 6 }}>{emptyWarn}</p>}
    </>
  )
}
// IF/ASSERT 조건식 자주 쓰는 비교 스니펫 — 클릭하면 조건식 끝에 붙는다.
function CondSnippets({ onInsert, readOnly = false }: { onInsert: (s: string) => void; readOnly?: boolean }) {
  const snips = ['!= null', '== 200', '!= 404', "== '0000'", '== true']
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 6 }}>
      <span style={{ fontSize: 11, color: 'var(--fl-text-muted)', alignSelf: 'center' }}>빠른 삽입:</span>
      {snips.map((s) => (
        <button key={s} type="button" disabled={readOnly} onClick={() => { if (!readOnly) onInsert(s) }} title={`조건식 끝에 "${s}" 추가`} style={snippetChip}>{s}</button>
      ))}
    </div>
  )
}

type OutputDestination = { id:string; name:string; page?:boolean }

function OutputsEditor({ outputs, onChange: applyChange, nodeId, usageOf, onGoto, readOnly = false }: {
  outputs: NodeOutput[]
  onChange: (o: NodeOutput[]) => void
  nodeId?: string
  usageOf?: (key: string) => OutputDestination[] // 하류 사용처(키/하위 경로 참조 노드)
  onGoto?: (dest:OutputDestination) => void
  readOnly?: boolean
}) {
  const onChange = (next: NodeOutput[]) => { if (!readOnly) applyChange(next) }
  const upd = (i: number, patch: Partial<NodeOutput>) => onChange(outputs.map((o, idx) => (idx === i ? { ...o, ...patch } : o)))
  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkText, setBulkText] = useState('')
  const [usageMenuKey, setUsageMenuKey] = useState<string | null>(null) // 사용처 2곳+ 선택 메뉴
  const dup = duplicateKeys(outputs.map((o) => o.key))
  // 여러 키 한꺼번에 — 쉼표/줄바꿈 나열 또는 샘플 JSON 응답(키+타입 추론). 기존 키는 건너뛴다.
  const applyBulk = () => {
    const parsed = parseOutputKeys(bulkText)
    if (!parsed.length) { toast('추가할 키를 찾지 못했습니다.', 'error'); return }
    const existing = new Set(outputs.map((o) => o.key.trim()).filter(Boolean))
    const added = parsed.filter((p) => !existing.has(p.key))
    if (!added.length) { toast('전부 이미 있는 키입니다.', 'ok'); return }
    onChange([...outputs, ...added])
    setBulkText(''); setBulkOpen(false)
    toast(`출력 키 ${added.length}개 추가${parsed.length !== added.length ? ` (중복 ${parsed.length - added.length}개 건너뜀)` : ''}`, 'ok')
  }
  return (
    <div className="fl-editor-field-list">
      {outputs.map((o, i) => (
        <div key={i} className="fl-editor-field-row"><div className="fl-editor-field-main">
          <input readOnly={readOnly} aria-label={`출력 키 ${i + 1}`}
            style={{ ...mono, flex: 1, minWidth: 0, ...(o.key.trim() && dup.has(o.key.trim()) ? { borderColor: 'var(--fl-put)', boxShadow: '0 0 0 1px var(--fl-put) inset' } : null) }}
            value={o.key} placeholder="키"
            title={o.key.trim() && dup.has(o.key.trim()) ? '중복 키 — 같은 키가 여러 번 선언돼 있습니다' : undefined}
            onChange={(e) => upd(i, { key: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && i === outputs.length - 1) { e.preventDefault(); onChange([...outputs, { key: '', type: 'string' }]) } }}
          />
          <select disabled={readOnly} aria-label={`출력 타입 ${i + 1}`} style={{ ...field, width: 96 }} value={o.type ?? 'string'} onChange={(e) => upd(i, { type: e.target.value })}>
            {OUTPUT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          </div><div className="fl-editor-field-actions">
          {nodeId && o.key?.trim() && (
            <button
              onClick={() => { void navigator.clipboard?.writeText(`{{ ${o.key}@${nodeId} }}`).then(() => toast(`{{ ${o.key}@${nodeId} }} 복사`, 'ok')).catch(() => {}) }}
              aria-label="바인딩 토큰 복사" title={`{{ ${o.key}@${nodeId} }} 복사 — 하위 노드에 붙여넣기`}
              style={{ ...ui.icon, width: 26, height: 26 }}
            ><CopyIcon /></button>
          )}
          {/* 사용처 배지 — 모든 행에 같은 폭으로 항상 표시(레이아웃 일관). 0곳=흐림·비클릭,
              1곳=바로 이동, 2곳+=클릭 시 사용처 목록에서 골라 이동 */}
          {usageOf && (() => {
            const rowKey = `u-${i}`
            const u = o.key?.trim() ? usageOf(o.key) : []
            const used = u.length > 0
            return (
              <span style={{ position: 'relative', flexShrink: 0, display: 'inline-flex' }}>
                <button
                  disabled={!used}
                  onClick={used ? () => (u.length === 1 ? onGoto?.(u[0]) : setUsageMenuKey(usageMenuKey === rowKey ? null : rowKey)) : undefined}
                  title={used
                    ? (u.length === 1 ? `사용처: ${u[0].name} — 클릭하면 이동` : `사용처 ${u.length}곳 · 이동할 곳 선택`)
                    : '이 값을 사용하는 다음 단계나 페이지 결과가 없습니다'}
                  style={{
                    width: 44, padding: '3px 0', textAlign: 'center', borderRadius: 999,
                    fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap',
                    ...(used
                      ? { border: '1px solid color-mix(in srgb, var(--fl-ok) 45%, var(--fl-border))', background: 'color-mix(in srgb, var(--fl-ok) 10%, transparent)', color: 'var(--fl-ok)', cursor: 'pointer' }
                      : { border: '1px solid var(--fl-border)', background: 'transparent', color: 'var(--fl-text-muted)' }),
                  }}
                >{u.length}곳</button>
                {usageMenuKey === rowKey && u.length > 1 && (
                  <>
                    <div style={{ position: 'fixed', inset: 0, zIndex: 90 }} onClick={() => setUsageMenuKey(null)} />
                    <div style={{ position: 'absolute', top: '110%', right: 0, zIndex: 91, minWidth: 180, background: 'var(--fl-surface)', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', boxShadow: 'var(--fl-shadow-lg)', padding: 5, display: 'flex', flexDirection: 'column', gap: 1 }}>
                      <div style={{ padding: '4px 9px', fontSize: 11, fontWeight: 700, color: 'var(--fl-text-muted)' }}>이 값이 쓰이는 곳</div>
                      {u.map((x) => (
                        <button key={x.id} onClick={() => { setUsageMenuKey(null); onGoto?.(x) }}
                          style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 9px', border: 'none', borderRadius: 6, background: 'transparent', color: 'var(--fl-text)', cursor: 'pointer', fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {x.name}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </span>
            )
          })()}
          {!readOnly && <RowMove i={i} len={outputs.length} onMove={(d) => onChange(moveInList(outputs, i, d))} />}
          <button disabled={readOnly} onClick={() => onChange(outputs.filter((_, idx) => idx !== i))} aria-label="삭제" title="삭제" style={{ ...ui.icon, width: 26, height: 26 }}><AppIcon name="close" size={14} /></button>
          </div>
        </div>
      ))}
      <div style={{ display: 'flex', gap: 6 }}>
        <button disabled={readOnly} onClick={() => onChange([...outputs, { key: '', type: 'string' }])} style={addDashed}>+ 출력 항목</button>
        <button onClick={() => setBulkOpen((v) => !v)} style={addDashed} title="키 나열(쉼표/줄바꿈) 또는 샘플 JSON 응답을 붙여넣어 한꺼번에 추가">여러 키 추가</button>
      </div>
      {bulkOpen && (
        <div style={{ marginTop: 6 }}>
          <textarea readOnly={readOnly}
            value={bulkText} onChange={(e) => setBulkText(e.target.value)} autoFocus
            placeholder={'code, tid, message\n또는 샘플 JSON 응답 붙여넣기 → 키+타입 자동'}
            aria-label="여러 키 추가"
            style={{ ...mono, width: '100%', minHeight: 72, resize: 'vertical', boxSizing: 'border-box' }}
          />
          <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
            <button disabled={readOnly} onClick={applyBulk} style={{ padding: '6px 12px', border: 'none', borderRadius: 'var(--fl-radius-sm)', background: 'var(--fl-action-primary-bg)', color: 'var(--fl-action-primary-ink)', cursor: 'pointer', fontSize: 12, fontWeight: 600 }}>추가</button>
            <button onClick={() => { setBulkOpen(false); setBulkText('') }} style={{ padding: '6px 12px', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', background: 'transparent', color: 'var(--fl-text-muted)', cursor: 'pointer', fontSize: 12 }}>취소</button>
          </div>
        </div>
      )}
    </div>
  )
}

function VarsEditor({ vars, onChange: applyChange, sources, sourceType, readOnly = false }: { vars: NodeVar[]; onChange: (v: NodeVar[]) => void; sources: BindableSource[]; sourceType: (b: Binding) => string | undefined; readOnly?: boolean }) {
  const onChange = (next: NodeVar[]) => { if (!readOnly) applyChange(next) }
  // 시크릿 행은 마스킹(password) 유지가 우선이라 인라인 칩 대신 기존 [값|칩 + { }] 방식을 유지한다.
  const [pickVar, setPickVar] = useState<string | null>(null)
  const [revealed, setRevealed] = useState<Set<string>>(new Set())
  const toggleReveal = (vid: string) => setRevealed((p) => { const n = new Set(p); if (n.has(vid)) n.delete(vid); else n.add(vid); return n })
  const upd = (vid: string, patch: Partial<NodeVar>) => onChange(vars.map((v) => (v.id === vid ? { ...v, ...patch } : v)))
  return (
    <>
      <label style={label}>변수</label>
      {vars.map((v, vi) => (
        <div key={v.id} style={{ display: 'flex', gap: 6, marginBottom: 6, alignItems: 'center' }}>
          <input readOnly={readOnly} style={{ ...mono, flex: 1 }} value={v.key} placeholder="key" onChange={(e) => upd(v.id, { key: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && vi === vars.length - 1) { e.preventDefault(); onChange([...vars, { id: newId(), key: '', value: '', secret: false }]) } }} />
          {v.secret ? (
            v.bound ? (
              <div style={{ flex: 1 }}><BindingChip binding={v.bound} sourceType={sourceType(v.bound)} onRemove={readOnly ? undefined : () => upd(v.id, { bound: null })} onClick={readOnly ? undefined : () => setPickVar(v.id)} /></div>
            ) : (
              <>
                <input readOnly={readOnly} style={{ ...mono, flex: 1 }} type={revealed.has(v.id) ? 'text' : 'password'} value={v.value ?? ''} placeholder="value" onChange={(e) => upd(v.id, { value: e.target.value })} />
                <button onClick={() => toggleReveal(v.id)} title={revealed.has(v.id) ? '값 숨기기' : '값 보기'} aria-label={revealed.has(v.id) ? '값 숨기기' : '값 보기'} style={braceBtn}>{revealed.has(v.id) ? '숨김' : '보기'}</button>
                <button disabled={readOnly} onClick={() => setPickVar(v.id)} title="데이터 삽입" style={braceBtn}><DataInsertIcon /></button>
              </>
            )
          ) : v.bound && !isTokenizable(v.bound) ? (
            <div style={{ flex: 1 }}><BindingChip binding={v.bound} sourceType={sourceType(v.bound)} onRemove={readOnly ? undefined : () => upd(v.id, { bound: null })} /></div>
          ) : (
            <div style={{ flex: 1, minWidth: 0, display: 'flex' }}>
              <TokenInput readOnly={readOnly}
                ariaLabel={`변수 ${v.key || 'value'}`}
                value={v.bound ? bindingToToken(v.bound) : (v.value ?? '')}
                onChange={(val) => upd(v.id, { value: val, bound: null })}
                sources={sources}
                placeholder="value 또는 { } 로 삽입"
              />
            </div>
          )}
          <label title="시크릿(마스킹)" style={{ fontSize: 11, color: 'var(--fl-text-muted)', display: 'flex', alignItems: 'center', gap: 3 }}>
            <input disabled={readOnly} type="checkbox" checked={!!v.secret} onChange={(e) => upd(v.id, { secret: e.target.checked })} />시크릿
          </label>
          <button disabled={readOnly} onClick={() => onChange(vars.filter((x) => x.id !== v.id))} aria-label="삭제" style={{ width: 28, border: '1px solid var(--fl-border)', borderRadius: 6, background: 'var(--fl-surface)', cursor: 'pointer' }}>×</button>
          {pickVar === v.id && (
            <BindingPicker sources={sources} onClose={() => setPickVar(null)} onPick={(b) => { upd(v.id, { bound: b, value: '' }); setPickVar(null) }} />
          )}
        </div>
      ))}
      <button disabled={readOnly} onClick={() => onChange([...vars, { id: newId(), key: '', value: '', secret: false }])} style={addDashed}>+ 변수 추가</button>
    </>
  )
}


// 목록 행 위/아래 이동 — 순서가 load-bearing 인 편집기(TCP 바이트 배치·출력·입력)에서 재정렬용
function moveInList<T>(arr: T[], i: number, dir: -1 | 1): T[] {
  const j = i + dir
  if (j < 0 || j >= arr.length) return arr
  const next = arr.slice()
  const tmp = next[i]; next[i] = next[j]; next[j] = tmp
  return next
}
function RowMove({ i, len, onMove }: { i: number; len: number; onMove: (dir: -1 | 1) => void }) {
  return (
    <span className="fl-row-move" style={{ display: 'inline-flex', flexDirection: 'column', flexShrink: 0 }}>
      <button onClick={() => onMove(-1)} disabled={i === 0} aria-label="위로" title="위로" style={rowMoveBtn(i === 0)}>▲</button>
      <button onClick={() => onMove(1)} disabled={i === len - 1} aria-label="아래로" title="아래로" style={rowMoveBtn(i === len - 1)}>▼</button>
    </span>
  )
}

const shell: CSSProperties = { flexShrink: 0, background: 'var(--fl-surface)', display: 'flex', flexDirection: 'column', height: '100%' }
// 전체화면 모달 2단 레이아웃 — 요청(좌) | 응답(우) 워크벤치
// 칼럼 제목은 안쪽 섹션 제목(12.5px)보다 강하게 — 위계 역전 방지
const colHead: CSSProperties = { fontSize: 13, fontWeight: 800, color: 'var(--fl-text)', letterSpacing: '.04em', paddingBottom: 9, marginTop: 10, borderBottom: '2px solid var(--fl-border)' }
// 워크벤치 URL 바 — [메서드 | Base URL | Path | ▶ 실행] 한 줄(포스트맨 어휘)
const wbRunBtn: CSSProperties = { ...ui.primary, alignSelf: 'flex-start', flexShrink: 0, minWidth: 96 }
// 응답 패널 빈 상태 — 아직 실행 전
const respEmpty: CSSProperties = { padding: '22px 16px', border: '1px dashed var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', color: 'var(--fl-text-muted)', fontSize: 13, textAlign: 'center', lineHeight: 1.6 }
const closeBtn: CSSProperties = { ...ui.close, width: 30, height: 30 }
const iconBtn: CSSProperties = { ...ui.icon, width: 30, height: 30, flexShrink: 0 }
const singleBtn: CSSProperties = { ...ui.secondary, width: '100%', color: 'var(--fl-primary)' }
const singlePre: CSSProperties = { margin: 0, padding: '8px 10px', fontSize: 12, fontFamily: 'var(--fl-font-mono)', color: 'var(--fl-text)', background: 'var(--fl-surface)', whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: 200, overflow: 'auto' }
// 모달 하단 액션 — 풀폭 알약 대신 컴팩트(우측 정렬)
const addDashed: CSSProperties = { ...ui.dashed, marginTop: 2 }
const hintP: CSSProperties = { fontSize: 12, color: 'var(--fl-text-muted)', marginTop: 12, lineHeight: 1.5 }
// URL 행의 메서드 셀렉트 — 좁은 고정폭 + 메서드 색 강조(모노)
function methodSel(m?: string): CSSProperties {
  return { ...field, width: 82, flexShrink: 0, fontFamily: 'var(--fl-font-mono)', fontWeight: 700, color: METHOD_COLOR[(m ?? 'GET') as HttpMethod] ?? 'var(--fl-text)', padding: '8px 6px' }
}
const ghostMini: CSSProperties = { padding: '5px 10px', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', background: 'var(--fl-surface)', color: 'var(--fl-text-muted)', cursor: 'pointer', fontSize: 12, fontWeight: 500 }
const smartLink: CSSProperties = { marginTop: 6, padding: '4px 8px', border: 'none', background: 'transparent', color: 'var(--fl-primary)', cursor: 'pointer', fontSize: 12, fontWeight: 600, textAlign: 'left' }
const snippetChip: CSSProperties = { padding: '2px 8px', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-pill)', background: 'var(--fl-surface-2)', color: 'var(--fl-text)', cursor: 'pointer', fontSize: 12, fontFamily: 'var(--fl-font-mono)' }
function rowMoveBtn(disabled: boolean): CSSProperties {
  return { width: 18, height: 11, border: 'none', background: 'transparent', color: disabled ? 'var(--fl-border)' : 'var(--fl-text-muted)', cursor: disabled ? 'default' : 'pointer', fontSize: 11, lineHeight: '11px', padding: 0 }
}
const advToggle: CSSProperties = { marginTop: 12, padding: '4px 0', border: 'none', background: 'transparent', color: 'var(--fl-text-muted)', cursor: 'pointer', fontSize: 12, fontWeight: 600, textAlign: 'left', width: '100%', display: 'block' }
// 연결(바로가기) 이웃 노드 칩
const navChip: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 9px', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-pill)', background: 'var(--fl-surface-2)', color: 'var(--fl-text)', cursor: 'pointer', fontSize: 12, maxWidth: 180 }
// 이웃 칩의 분기 갈래 태그(IF T/F·스위치 트랙명)
const portTag: CSSProperties = { flexShrink: 0, fontSize: 11, fontWeight: 700, fontFamily: 'var(--fl-font-mono)', color: 'var(--fl-put)', border: '1px solid color-mix(in srgb, var(--fl-put) 45%, var(--fl-border))', borderRadius: 999, padding: '0 5px', maxWidth: 72, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
// HTTP 요청 3파트 통합 — 탭 대신 항상 보이는 접을 수 있는 섹션(쿼리/헤더/본문/응답)
const secHeadBtn: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, border: 'none', background: 'transparent', color: 'var(--fl-text)', cursor: 'pointer', fontSize: 13, fontWeight: 700, padding: 0 }
const secBadge: CSSProperties = { marginLeft: 4, fontSize: 11, fontFamily: 'var(--fl-font-mono)', color: 'var(--fl-primary)', fontWeight: 600 }
const ctChip: CSSProperties = { display: 'inline-block', fontSize: 11, fontFamily: 'var(--fl-font-mono)', color: 'var(--fl-text-muted)', background: 'var(--fl-surface-2)', border: '1px solid var(--fl-border)', borderRadius: 6, padding: '2px 6px', whiteSpace: 'nowrap', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }
function HttpSection({ fixed, hidden, title, badge, open, onToggle, right, children }: {
  fixed?: boolean; hidden?: boolean; title: string; badge?: string; open: boolean; onToggle: () => void; right?: ReactNode; children: ReactNode
}) {
  if (hidden) return null
  return (
    <div style={{ borderTop: '1px solid var(--fl-border)', marginTop: 10, paddingTop: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 30, flexWrap: 'wrap' }}>
        {fixed ? <strong style={{ fontSize: 12, fontWeight: 600 }}>{title}</strong> : <button onClick={onToggle} aria-expanded={open} style={{ ...secHeadBtn, minWidth: 160, flexShrink: 0 }}>
          <span aria-hidden style={{ width: 10, display: 'inline-block', fontSize: 11, color: 'var(--fl-text-muted)' }}><AppIcon name={open ? 'chevronDown' : 'chevronRight'} size={13} style={{ color: 'var(--fl-text-muted)', verticalAlign: '-2px' }} /></span>
          {title}
          {badge ? <span style={secBadge}>{badge === '•' ? '•' : `(${badge})`}</span> : null}
        </button>}
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, maxWidth: '100%', flexShrink: 0 }}>{right}</div>
      </div>
      {open && <div style={{ marginTop: 8 }}>{children}</div>}
    </div>
  )
}
const miniSeg: CSSProperties = { display: 'inline-flex', flexWrap: 'wrap', minWidth: 0, maxWidth: '100%', gap: 2, background: 'var(--fl-surface-2)', borderRadius: 6, padding: 2, flexShrink: 0 }
function miniSegBtn(active: boolean): CSSProperties {
  return {
    padding: '5px 12px', border: 'none', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer',
    background: active ? 'var(--fl-surface)' : 'transparent',
    color: active ? 'var(--fl-primary)' : 'var(--fl-text-muted)',
    boxShadow: active ? 'var(--fl-shadow)' : 'none',
  }
}

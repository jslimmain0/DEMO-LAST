import { useApi, useWorkspace } from '../app/WorkspaceContext'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { CSSProperties } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import type { HttpMethod, MockRequestLog, MockRouteSpec, MockServerDetail, MockServerSpec, MockTcpRuleSpec, MockTcpSpec, ProtocolSpec, TcpLogEntry } from '../api/types'

import type { SecretView } from '../api/client'
import { AppShellTier1 } from '../app/AppShell'
import { useAuth, usePermissions } from '../auth/AuthContext'
import { METHOD_COLOR } from '../canvas/nodeMeta'
import { AskDialog } from '../components/AskDialog'
import type { AskSpec } from '../components/AskDialog'
import { MockCodecEditor } from '../components/MockCodecEditor'
import { RouteCard } from '../components/MockRouteEditor'
import { TcpConnPanel, TcpLogPanel, TcpRuleDetail, TcpSendPanel, tcpRuleSummary } from '../components/TcpMockEditor'
import { TcpMockSessions } from '../components/TcpMockSessions'
import { MockPlanPreview } from '../components/MockPlanPreview'
import { MockExportDialog, MockReplaceSpecDialog } from '../components/MockTransferDialog'
import { MockVersionHistoryDialog } from '../components/MockVersionHistoryDialog'
import { Modal } from '../components/Modal'
import { toast } from '../components/toast'
import { apiErrorMessage } from '../lib/apiError'
import { useReadableInk } from '../lib/contrast'
import { newId } from '../lib/ids'
import { stepCount } from '../lib/mockCodecOps'
import { openApiToMockRoutes } from '../lib/mockOpenApi'
import { bodyKeys, findRouteIndex, interestingHeaders, mergeExpect } from '../lib/mockRequestLog'
import { applicableSecretNames, mockSources, envKeys } from '../lib/mockSources'
import { lintTcpRules } from '../lib/protocolSpec'
import { useProtocol } from '../panels/TcpNodePanel'
import { relTime } from '../lib/format'
import { useCatalogNavigation, useCatalogReturn } from '../lib/useCatalogNavigation'
import { useUnsavedNavigation } from '../components/UnsavedNavigation'
import { AppIcon } from '../components/AppIcon'
import { ui } from '../design/ui'
import { MockNavigator } from '../components/MockNavigator'
import { AgentBadge } from '../components/AgentSettings'
import './mock-editor.css'

const methodColor = (m: string): string => METHOD_COLOR[m as HttpMethod] ?? 'var(--fl-cat-generic)'
const EMPTY_TCP: MockTcpSpec = { port: 9091, protocolId: null, upstream: null, timeoutMs: 5000, rules: [] }

/** 좌측 탐색 선택 — HTTP: 라우트 = 노드 / TCP: 규칙 = 노드. 우측 상세 = 속성 패널 은유. */
type NavSel =
  | { kind: 'route'; id: string }   // HTTP 라우트
  | { kind: 'conn' }                // TCP 연결(포트·프로토콜·upstream)
  | { kind: 'sessions' }            // TCP 연결 현황·대기 기한 연장
  | { kind: 'preview' }
  | { kind: 'rule'; id: string }    // TCP 규칙
  | { kind: 'codec' } | { kind: 'settings' } | { kind: 'overview' }

/**
 * Mock 편집기 — **HTTP 는 HTTP 만, TCP 는 TCP 만**(섞이지 않음). 좌 목록 | 우 상세 | 하단 트래픽 패널.
 * - HTTP: 좌 라우트 목록(메서드·경로·히트) · 본문·헤더 코덱 · 설정 · 개요. 우 = 라우트 상세(예상 요청·규칙·필드 ◈ 코덱).
 * - TCP: 좌 연결 설정 · 연결 세션 · 규칙 목록(조건 요약·히트) · 설정. 전문 규격은 프로토콜(/protocols)이 소유.
 * - CUSTOM(레거시, HTTP+TCP 혼합): HTTP 편집기로 열리고 상단 안내 + [TCP Mock 으로 분리].
 * 헤더: 이름 인라인·미저장 표시·자동 저장·Ctrl+S·버전·⋯ 도구.
 */
export function MockServerEditor() {
  const scope = useWorkspace()
  const { mocksApi, workspacesApi, secretsApi, environmentsApi, mockBaseUrl } = useApi()

  const { id = '' } = useParams()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const returnToList = useCatalogReturn('mocks')
  const catalog = useCatalogNavigation('mocks')
  const { canEdit: canEditGlobal } = usePermissions()
  const { me } = useAuth()
  const badgeInk = useReadableInk('var(--fl-cat-generic)')
  const detail = useQuery({ queryKey: ['mock-server', id], queryFn: () => mocksApi.get(id), enabled: !!id, retry: false })
  const wss = useQuery({ queryKey: ['workspaces'], queryFn: workspacesApi.list })
  const wsRole = detail.data?.workspaceId ? (wss.data?.find((w) => w.id === detail.data!.workspaceId)?.myRole ?? 'VIEWER') : 'EDITOR'
  const canEdit = canEditGlobal && wsRole !== 'VIEWER'

  const [spec, setSpec] = useState<MockServerSpec>({ routes: [] })
  const [name, setName] = useState('')
  const [dirty, setDirty] = useState(false)
  const draftRef = useRef({ id, name, spec, dirty }); draftRef.current = { id, name, spec, dirty }
  const activeRef = useRef(true)
  useEffect(() => { activeRef.current = true; return () => { activeRef.current = false } }, [])
  const [note, setNote] = useState<string | null>(null)
  const [transfer, setTransfer] = useState<'export' | 'import' | null>(null)
  const [versionsOpen, setVersionsOpen] = useState(false)
  const [jsonOpen, setJsonOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [ask, setAsk] = useState<AskSpec | null>(null)
  const [autosave, setAutosave] = useState(() => { try { return localStorage.getItem('fl:mock:autosave') === '1' } catch { return false } })
  const [nav, setNav] = useState<NavSel>({ kind: 'overview' })
  const [navQ, setNavQ] = useState('')
  const [trafficOpen, setTrafficOpen] = useState(() => { try { return localStorage.getItem('fl:mock:traffic') === '1' } catch { return false } })
  const [trafficTab, setTrafficTab] = useState<'log' | 'send'>('log')
  const envSource = spec.envSource ?? scope.current.origin
  const invalidLocalSource = scope.current.origin === 'server' && envSource === 'local'
  const isLocal = scope.current.origin === 'local'
  const { agentApi } = scope
  const serverEnvs = useMemo(() => agentApi('server', 'public').environmentsApi, [agentApi])
  const secretsQ = useQuery({ queryKey: ['secrets'], queryFn: secretsApi.list, retry: false, enabled: scope.connected })
  const localQ = useQuery({
    queryKey: ['mock-environments', 'local', 'pc', scope.current.id], queryFn: environmentsApi.list, retry: false,
    enabled: isLocal && (envSource === 'local' || nav.kind === 'settings'),
  })
  const serverQ = useQuery({
    queryKey: ['mock-environments', 'server', scope.remoteKey, 'public'], queryFn: serverEnvs.list, retry: false,
    enabled: scope.connected && (envSource === 'server' || nav.kind === 'settings'),
  })
  const envGroups = ([
    { source: 'local', label: '내 PC', query: localQ, available: isLocal },
    { source: 'server', label: '서버', query: serverQ, available: scope.connected },
  ] as const).filter(group => group.source === 'server' || isLocal)
  const selectedGroup = envGroups.find(group => group.source === envSource)
  const envs = selectedGroup?.available && selectedGroup.query.isSuccess ? selectedGroup.query.data : undefined
  const envValue = `${envSource}:${spec.environment ?? ''}`
  const envLabel = `${envSource === 'local' ? '내 PC' : '서버'} · ${spec.environment || '공통만'}`
  const missingEnv = !!spec.environment && !envs?.some(env => env.name === spec.environment)
  const secrets: SecretView[] = (scope.connected ? secretsQ.data ?? [] : []).filter(secret => envSource === 'server' || !secret.environment)
  const resourceSpec = (value: MockServerSpec): MockServerSpec => ({ ...value, resourceWorkspaceId: 'public', envSource: value.envSource ?? scope.current.origin })

  const invalidate = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ['mock-server', id] })
    void qc.invalidateQueries({ queryKey: ['mock-servers'] })
    void qc.invalidateQueries({ queryKey: ['mock-fleet'] })
    void qc.invalidateQueries({ queryKey: ['mock-explorer'] })
    void qc.invalidateQueries({ queryKey: ['mock-versions', id] })
  }, [qc, id])

  // 서버 정의 로드 → 로컬 편집 상태. 첫 로드 시 첫 라우트/규칙(있으면) 선택.
  const loadedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!detail.data) return
    if (loadedRef.current === detail.data.id && draftRef.current.dirty) return
    setSpec(detail.data.spec ?? { routes: [] })
    setName(detail.data.name)
    setDirty(false)
    if (loadedRef.current !== detail.data.id) {
      loadedRef.current = detail.data.id
      if (detail.data.kind === 'TCP') {
        const firstRule = detail.data.spec?.tcp?.rules?.[0]
        setNav(firstRule ? { kind: 'rule', id: firstRule.id } : { kind: 'conn' })
      } else {
        const first = detail.data.spec?.routes?.[0]
        setNav(first ? { kind: 'route', id: first.id } : { kind: 'overview' })
      }
    }
  }, [detail.data])

  const save = useMutation({
    mutationFn: async () => {
      const snapshot = structuredClone(draftRef.current)
      if (snapshot.name.trim() && snapshot.name.trim() !== detail.data?.name) await mocksApi.update(snapshot.id, { name: snapshot.name.trim() })
      await mocksApi.updateSpec(snapshot.id, resourceSpec(snapshot.spec))
      return snapshot
    },
    onSuccess: (snapshot) => {
      const current = draftRef.current
      if (!activeRef.current || current.id !== snapshot.id) return
      const unchanged = current.name === snapshot.name && JSON.stringify(current.spec) === JSON.stringify(snapshot.spec)
      draftRef.current.dirty = !unchanged
      setDirty(!unchanged)
      setNote(unchanged ? '저장됨 — 즉시 서빙에 반영됩니다.' : '이전 변경은 저장됐습니다. 추가 편집을 저장하세요.')
      invalidate()
    },
    onError: (e) => setNote(apiErrorMessage(e, '저장에 실패했습니다')),
  })
  useUnsavedNavigation({ dirty, saving: save.isPending, label: 'Mock 정의' })
  const applyVersion = (saved: MockServerDetail, snapshot: MockServerSpec) => {
    const current = draftRef.current
    if (!activeRef.current || current.id !== saved.id) return
    if (JSON.stringify(current.spec) !== JSON.stringify(snapshot)) {
      setNote('버전은 Mock 저장소에 반영됐습니다. 추가 편집은 유지됩니다.')
      return
    }
    const next = saved.spec ?? { routes: [] }
    const remainsDirty = current.name !== saved.name
    draftRef.current = { ...current, spec: next, dirty: remainsDirty }
    setSpec(next); setDirty(remainsDirty)
    setNote(remainsDirty ? '버전은 반영됐습니다. 이름 변경을 저장하세요.' : '저장됨 — 선택한 버전을 반영했습니다.')
    invalidate()
  }
  const toggleBusy = useRef(false)
  const toggle = useMutation({
    mutationFn: async () => {
      const mockId = id, enabled = !detail.data?.enabled
      if (enabled && !(await ensureSaved())) throw new Error('설정을 저장하지 못해 Mock을 켜지 않았습니다.')
      if (!activeRef.current || draftRef.current.id !== mockId) throw new Error('선택한 Mock이 변경되었습니다.')
      await mocksApi.update(mockId, { enabled })
      return { mockId, enabled }
    },
    onSuccess: ({ mockId, enabled }) => {
      if (!activeRef.current || draftRef.current.id !== mockId) return
      invalidate()
      void qc.invalidateQueries({ queryKey: ['mock-tcp-sessions'] })
      toast(enabled ? 'Mock을 켰습니다.' : detail.data?.kind === 'TCP' ? 'Mock을 껐습니다. 연결된 세션은 종료됩니다.' : 'Mock을 껐습니다.', 'ok')
      setNote(null)
    },
    onError: error => {
      if (!activeRef.current || draftRef.current.id !== id) return
      if (error instanceof Error && error.message === '설정을 저장하지 못해 Mock을 켜지 않았습니다.') return
      setNote(apiErrorMessage(error, 'Mock 상태 변경 실패'))
    },
    onSettled: () => { toggleBusy.current = false },
  })
  const toggleMock = () => { if (!toggleBusy.current && !save.isPending) { toggleBusy.current = true; toggle.mutate() } }
  const reset = useMutation({ mutationFn: () => mocksApi.reset(id), onSuccess: () => { toast('상태·요청 기록을 초기화했습니다.', 'ok'); qc.invalidateQueries({ queryKey: ['mock-requests', id] }); qc.invalidateQueries({ queryKey: ['mock-state', id] }) } })
  const duplicate = useMutation({
    mutationFn: async () => {
      const d = detail.data!
      let candidate = `${d.slug}-2`
      for (let n = 2; n < 30; n++) { candidate = `${d.slug.slice(0, 40 - String(n).length - 1)}-${n}`; if ((await mocksApi.slugCheck(candidate)).available) break }
      const created = await mocksApi.create({ name: `${d.name} (복제)`, slug: candidate, type: d.kind === 'TCP' ? 'TCP' : 'HTTP', workspaceId: d.workspaceId ?? null })
      const s = spec.tcp ? { ...spec, tcp: { ...spec.tcp, port: (spec.tcp.port ?? 9091) + 1 } } : spec // TCP 포트 충돌 방지 — 포트 +1 · 꺼서 복제(연결 화면에서 확인 후 켬)
      await mocksApi.updateSpec(created.id, resourceSpec(s), { note: `${d.slug} 복제` })
      if (spec.tcp) await mocksApi.update(created.id, { enabled: false })
      return created
    },
    onSuccess: (c) => { toast(`'${c.name}' 으로 복제했습니다.`, 'ok'); qc.invalidateQueries({ queryKey: ['mock-servers'] }); const link = catalog.detail(c.id); navigate(link.to, { state: link.state }) },
    onError: (e) => toast(apiErrorMessage(e, '복제 실패'), 'error'),
  })
  const mutate = useCallback((fn: (s: MockServerSpec) => MockServerSpec) => { setSpec((s) => fn(s)); setDirty(true); setNote(null) }, [])
  const d = detail.data
  const base = d ? mockBaseUrl(d.slug, me?.tenant, d.basePath) : ''
  const tcpHost = d?.listener?.advertisedAddress?.replace(/:\d+$/, '') ?? (base ? new URL(base).hostname : window.location.hostname)
  const hostForAddress = tcpHost.includes(':') && !tcpHost.startsWith('[') ? `[${tcpHost}]` : tcpHost
  const tcpAddress = `${hostForAddress}:${spec.tcp?.port ?? 9091}`
  const savedTcpAddress = `${hostForAddress}:${d?.spec?.tcp?.port ?? d?.tcpPort ?? 9091}`
  const kind = d?.kind ?? 'HTTP'
  const isTcp = kind === 'TCP'
  const isHttp = !isTcp
  const legacyMixed = !isTcp && !!spec.tcp // HTTP(또는 레거시 CUSTOM) Mock 에 TCP 섹션이 섞여 있음 — 분리 안내
  const routes = useMemo(() => spec.routes ?? [], [spec.routes])
  const tcp = useMemo(() => spec.tcp ?? EMPTY_TCP, [spec.tcp])
  const tcpRules = useMemo(() => tcp.rules ?? [], [tcp.rules])
  const setTcp = useCallback((patch: Partial<MockTcpSpec>) => mutate((s) => ({ ...s, tcp: { ...(s.tcp ?? EMPTY_TCP), ...patch } })), [mutate])

  const proto = useProtocol(tcp.protocolId || undefined)
  const protoSpec: ProtocolSpec | undefined = proto.data?.spec
  const secretNames = useMemo(() => applicableSecretNames(scope.connected ? secretsQ.data : undefined, envSource === 'server' ? spec.environment : null), [scope.connected, secretsQ.data, spec.environment, envSource])
  const envKeyList = useMemo(() => envKeys(envs, spec.environment), [envs, spec.environment])
  const tcpLints = useMemo(() => (isTcp && protoSpec ? lintTcpRules(tcp, protoSpec) : []), [isTcp, protoSpec, tcp])

  // 테스트/트래픽 액션은 저장된 mock 을 호출하므로 미저장 편집이 있으면 먼저 저장(권한 없으면 거절)
  const ensureSaved = async (): Promise<boolean> => {
    if (save.isPending) { toast('저장이 끝나면 다시 시도하세요.', 'error'); return false }
    if (!draftRef.current.dirty) return true
    if (!canEdit) { toast('편집 권한이 없어 변경 사항을 저장할 수 없습니다.', 'error'); return false }
    try {
      await save.mutateAsync()
      if (!activeRef.current || draftRef.current.id !== id) return false
      if (draftRef.current.dirty) { toast('저장 중 추가 편집이 있습니다. 먼저 저장을 완료하세요.', 'error'); return false }
      return true
    } catch { toast('저장 실패 — 미저장 편집을 반영하지 못했습니다.', 'error'); return false }
  }

  // Ctrl+S 저장(입력 중에도) · Esc 메뉴 닫기
  const saveRef = useRef<() => void>(() => {})
  useEffect(() => { saveRef.current = () => { if (dirty && canEdit && !save.isPending && !toggle.isPending) save.mutate() } }, [dirty, canEdit, save, toggle.isPending])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.code === 'KeyS' || e.key === 's')) { e.preventDefault(); saveRef.current() }
      if (e.key === 'Escape') setToolsOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // 미저장 이탈 경고(브라우저 닫기/새로고침)
  useEffect(() => {
    if (!dirty) return
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [dirty])
  // 자동 저장 — dirty 후 1.5초 debounce(워크플로 편집기와 동일)
  useEffect(() => {
    if (!autosave || !canEdit || !dirty || save.isPending || toggle.isPending) return
    const t = setTimeout(() => saveRef.current(), 1500)
    return () => clearTimeout(t)
  }, [autosave, canEdit, dirty, spec, name, save.isPending, toggle.isPending])
  useEffect(() => { if (!note?.startsWith('저장됨')) return; const t = setTimeout(() => setNote(null), 2500); return () => clearTimeout(t) }, [note])
  const leave = () => navigate(returnToList.to, { state: returnToList.state })

  // 트래픽(요청 기록) — 좌측 목록 히트 수·무매칭 배지·하단 패널 공용. 3초 폴링.
  const reqs = useQuery({ queryKey: ['mock-requests', id], queryFn: () => mocksApi.requests(id), enabled: !!id && !isTcp, refetchInterval: 3000, retry: false })
  // TCP 규칙 히트 — 전문 로그의 ruleId 집계(TcpLogPanel 과 같은 쿼리 키라 요청은 한 번)
  const tcpLogQ = useQuery({ queryKey: ['mock-tcp-log', id], queryFn: () => mocksApi.tcpLog(id), enabled: !!id && isTcp, refetchInterval: 3000, retry: false })
  const journal = useMemo(() => reqs.data ?? [], [reqs.data])
  const hitsByRoute = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of journal) { const i = findRouteIndex(routes, r.method, r.path); if (i >= 0) m.set(routes[i].id, (m.get(routes[i].id) ?? 0) + 1) }
    return m
  }, [journal, routes])
  const hitsByRule = useMemo(() => {
    const m = new Map<string, number>()
    for (const e of tcpLogQ.data ?? []) if (e.dir === 'in' && e.ruleId) m.set(e.ruleId, (m.get(e.ruleId) ?? 0) + 1)
    return m
  }, [tcpLogQ.data])
  const unmatched = journal.filter((r) => r.matchedRuleId == null).length

  // ── HTTP 라우트 조작 ──
  const selRoute = nav.kind === 'route' ? routes.find((r) => r.id === nav.id) ?? null : null
  useEffect(() => { if (nav.kind === 'route' && !routes.some((r) => r.id === nav.id)) setNav(routes[0] ? { kind: 'route', id: routes[0].id } : { kind: 'overview' }) }, [routes, nav])
  const addRoute = () => {
    const r: MockRouteSpec = { id: newId(), method: 'GET', path: '/new', rules: [{ id: newId(), status: 200, contentType: 'json', body: '{"ok":true}' }] }
    mutate((s) => ({ ...s, routes: [...(s.routes ?? []), r] })); setNav({ kind: 'route', id: r.id })
  }
  const setRoute = (rid: string, nr: MockRouteSpec) => mutate((s) => ({ ...s, routes: (s.routes ?? []).map((x) => (x.id === rid ? nr : x)) }))
  const removeRoute = (rid: string) => mutate((s) => ({ ...s, routes: (s.routes ?? []).filter((x) => x.id !== rid) }))
  const dupRoute = (rid: string) => mutate((s) => { const rs = s.routes ?? []; const i = rs.findIndex((x) => x.id === rid); if (i < 0) return s; const src = rs[i]; const copy: MockRouteSpec = { ...src, id: newId(), rules: src.rules.map((u) => ({ ...u, id: newId() })) }; queueMicrotask(() => setNav({ kind: 'route', id: copy.id })); return { ...s, routes: [...rs.slice(0, i + 1), copy, ...rs.slice(i + 1)] } })
  const moveRoute = (rid: string, dir: -1 | 1) => mutate((s) => { const rs = [...(s.routes ?? [])]; const i = rs.findIndex((x) => x.id === rid); const j = i + dir; if (i < 0 || j < 0 || j >= rs.length) return s; const t = rs[i]; rs[i] = rs[j]; rs[j] = t; return { ...s, routes: rs } })
  // ── TCP 규칙 조작 ──
  const selRule = nav.kind === 'rule' ? tcpRules.find((r) => r.id === nav.id) ?? null : null
  useEffect(() => { if (nav.kind === 'rule' && !tcpRules.some((r) => r.id === nav.id)) setNav(tcpRules[0] ? { kind: 'rule', id: tcpRules[0].id } : { kind: 'conn' }) }, [tcpRules, nav])
  const addRule = () => {
    const r: MockTcpRuleSpec = { id: newId(), when: [], then: { mode: 'mock', fields: {} } }
    setTcp({ rules: [...tcpRules, r] }); setNav({ kind: 'rule', id: r.id })
  }
  const setRule = (rid: string, patch: Partial<MockTcpRuleSpec>) => mutate((s) => { const t = s.tcp ?? EMPTY_TCP; return { ...s, tcp: { ...t, rules: (t.rules ?? []).map((x) => (x.id === rid ? { ...x, ...patch } : x)) } } })
  const removeRule = (rid: string) => setTcp({ rules: tcpRules.filter((x) => x.id !== rid) })
  const dupRule = (rid: string) => { const i = tcpRules.findIndex((x) => x.id === rid); if (i < 0) return; const src = tcpRules[i]; const copy: MockTcpRuleSpec = { ...src, id: newId(), when: src.when?.map((c) => ({ ...c })), then: { ...src.then, fields: { ...(src.then?.fields ?? {}) } } }; setTcp({ rules: [...tcpRules.slice(0, i + 1), copy, ...tcpRules.slice(i + 1)] }); setNav({ kind: 'rule', id: copy.id }) }
  /** 전문 로그 행 → 그 전문 코드에 매칭되는 규칙 초안(응답 전문은 사용자가 고른다). */
  const makeRuleFromLog = (e: TcpLogEntry) => {
    const disc = protoSpec?.discriminator
    const r: MockTcpRuleSpec = {
      id: newId(),
      when: disc && e.key ? [{ field: disc, op: 'eq', value: e.key }] : [],
      then: { mode: 'mock', fields: disc ? { [disc]: '' } : {} },
    }
    setTcp({ rules: [...tcpRules, r] })
    setNav({ kind: 'rule', id: r.id })
    toast(e.key ? `전문 ${e.key} 규칙 초안을 추가했습니다 — 응답 전문을 고르세요.` : '규칙 초안을 추가했습니다.', 'ok')
  }
  const moveRule = (rid: string, dir: -1 | 1) => { const rs = [...tcpRules]; const i = rs.findIndex((x) => x.id === rid); const j = i + dir; if (i < 0 || j < 0 || j >= rs.length) return; const t = rs[i]; rs[i] = rs[j]; rs[j] = t; setTcp({ rules: rs }) }
  // 드래그 정렬(좌측 목록 — 라우트/규칙 공용)
  const dragId = useRef<string | null>(null)
  const dropOn = (targetId: string) => {
    const from = dragId.current; dragId.current = null
    if (!from || from === targetId) return
    if (isTcp) { const rs = [...tcpRules]; const fi = rs.findIndex((x) => x.id === from); const ti = rs.findIndex((x) => x.id === targetId); if (fi < 0 || ti < 0) return; const [it] = rs.splice(fi, 1); rs.splice(ti, 0, it); setTcp({ rules: rs }); return }
    mutate((s) => { const rs = [...(s.routes ?? [])]; const fi = rs.findIndex((x) => x.id === from); const ti = rs.findIndex((x) => x.id === targetId); if (fi < 0 || ti < 0) return s; const [it] = rs.splice(fi, 1); rs.splice(ti, 0, it); return { ...s, routes: rs } })
  }
  const nq = navQ.trim().toLowerCase()
  const navRoutes = routes.filter((r) => !nq || `${r.method} ${r.path}`.toLowerCase().includes(nq))
  const codecCnt = stepCount(spec.codec)
  const codecActive = codecCnt.request + codecCnt.response > 0
  const sourcesFor = (route?: MockRouteSpec | null) => mockSources({ spec, route, secrets, envs, environment: spec.environment })
  const httpFieldHints = { request: [...new Set(routes.flatMap((r) => (r.expect?.body ?? []).map((f) => f.key)).filter(Boolean))], response: [] as string[] }

  return (
    <AppShellTier1 sidebarExtra={<MockNavigator />}>
      {!d ? (
        <div style={{ padding: 24 }}>
          {detail.isError ? <><p role="alert" style={{ color: 'var(--fl-fail)' }}>Mock을 불러오지 못했습니다. {apiErrorMessage(detail.error)}</p><button onClick={() => void detail.refetch()} style={ghostBtn}>다시 불러오기</button> <button onClick={leave} style={ghostBtn}>목록으로</button></> : <p role="status" style={{ color: 'var(--fl-text-muted)' }}>Mock을 불러오는 중…</p>}
        </div>
      ) : (
        <div className="fl-mock-editor" style={{ display: 'flex', flexDirection: 'column', height: '100dvh', minHeight: 0 }}>
          {/* ── 헤더 ── */}
          <header style={hdr}>
            <button onClick={leave} title="Mock 목록으로" aria-label="목록으로" style={{ ...ghostBtn, padding: '6px 10px' }}>←</button>
            <input value={name} onChange={(e) => { setName(e.target.value); setDirty(true) }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur() }}
              disabled={!canEdit} aria-label="이름" style={{ ...input, fontSize: 16, fontWeight: 700, minWidth: 0, width: 240, flex: '1 1 180px', maxWidth: 360, background: 'transparent', border: '1px solid transparent' }} />
            <span style={{ ...badge, background: isTcp ? 'var(--fl-cat-tcp)' : 'var(--fl-cat-generic)', color: badgeInk }}>{legacyMixed ? 'HTTP Mock · 레거시(TCP 혼합)' : isTcp ? 'TCP Mock' : 'HTTP Mock'}</span>
            <AgentBadge agent={scope.current.origin} label={scope.current.origin === 'local' ? '내 PC' : `서버 · ${scope.current.name}`} />
            <button style={{ ...miniBtn, color: d.enabled ? 'var(--fl-ok)' : 'var(--fl-text-muted)' }} disabled={!canEdit || toggle.isPending || save.isPending} onClick={toggleMock} title={!canEdit ? '편집 권한이 필요합니다.' : save.isPending ? '설정 저장을 기다려 주세요.' : d.enabled ? (isTcp ? '중지하면 연결된 세션도 종료됩니다.' : '클릭하면 서빙을 중지합니다.') : '미저장 설정을 저장한 뒤 Mock을 켭니다.'}>{toggle.isPending ? '상태 변경 중…' : d.enabled ? (isTcp ? '● 리스너 열림' : '● 서빙 중') : '○ 꺼짐'}</button>
            {isHttp && (
              <button onClick={() => { void navigator.clipboard?.writeText(base).then(() => toast('base URL 복사됨', 'ok')).catch(() => {}) }} title={`base URL 복사 — ${base}`} style={{ ...miniBtn, fontFamily: 'var(--fl-font-mono)', fontSize: 12, maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{base} ⧉</button>
            )}
            {isTcp && (
              <button onClick={() => { void navigator.clipboard?.writeText(savedTcpAddress).then(() => toast('주소 복사됨', 'ok')).catch(() => toast('주소를 복사하지 못했습니다. 연결 화면에서 선택해 복사하세요.', 'error')) }} title={`TCP 주소 복사 — ${savedTcpAddress}`} style={{ ...miniBtn, fontFamily: 'var(--fl-font-mono)', fontSize: 12, maxWidth: '100%', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{savedTcpAddress} ⧉</button>
            )}
            <span style={{ fontSize: 12, color: dirty ? 'var(--fl-put, #f5a623)' : note?.startsWith('저장됨') ? 'var(--fl-ok)' : 'var(--fl-text-muted)', fontWeight: dirty || note?.startsWith('저장됨') ? 700 : 500 }} role="status">
              {save.isPending ? '저장 중…' : dirty ? (autosave ? '● 미저장 (자동 저장 대기)' : '● 미저장') : note?.startsWith('저장됨') ? '✓ 저장됨' : `v${d.currentVersion ?? 0} · ${relTime(d.updatedAt ?? '') || '방금'}`}
            </span>
            {note && !note.startsWith('저장됨') && <span role={save.isError || toggle.isError ? 'alert' : 'status'} style={{ fontSize: 12, color: save.isError || toggle.isError ? 'var(--fl-fail)' : 'var(--fl-text-muted)', overflowWrap: 'anywhere' }}>{note}</span>}
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 6, position: 'relative', alignItems: 'center' }}>
              <button onClick={() => setVersionsOpen(true)} style={ghostBtn} title="버전 기록 — 저장마다 쌓인 정의 스냅샷 열람·비교·복원">버전</button>
              <button onClick={() => setToolsOpen((v) => !v)} style={ghostBtn} aria-label="도구 메뉴" aria-expanded={toolsOpen}>⋯ 도구</button>
              {toolsOpen && (
                <>
                  <div style={{ position: 'fixed', inset: 0, zIndex: 90 }} onClick={() => setToolsOpen(false)} />
                  <div style={toolsMenu} role="menu">
                    {canEdit && <button style={toolItem} onClick={() => { duplicate.mutate(); setToolsOpen(false) }}>⧉ 이 Mock 복제</button>}
                    <button style={toolItem} onClick={() => { setJsonOpen(true); setToolsOpen(false) }}>{'{ } 정의 JSON 보기'}</button>
                    <button style={toolItem} onClick={() => { setTransfer('export'); setToolsOpen(false) }}>⬆ 내보내기(복사)</button>
                    {canEdit && <button style={toolItem} onClick={() => { setTransfer('import'); setToolsOpen(false) }}>⬇ 가져오기(덮어쓰기)</button>}
                    {canEdit && <button style={toolItem} onClick={() => { reset.mutate(); setToolsOpen(false) }}>↺ 상태·요청 기록 초기화</button>}
                    {canEdit && <button style={toolItem} onClick={() => { setAutosave((v) => { try { localStorage.setItem('fl:mock:autosave', v ? '0' : '1') } catch { /* */ } return !v }); setToolsOpen(false) }}>{autosave ? '☑ 자동 저장 켜짐' : '☐ 자동 저장'}</button>}
                    <button style={toolItem} onClick={() => { setNav({ kind: 'settings' }); setToolsOpen(false) }}>설정(주소 · 환경 · 삭제)</button>
                    <button style={toolItem} onClick={() => { setShortcutsOpen(true); setToolsOpen(false) }}>⌨ 단축키 도움말</button>
                  </div>
                </>
              )}
              <button style={{ ...primaryBtn, opacity: dirty && canEdit ? 1 : 0.55 }} disabled={!dirty || save.isPending || toggle.isPending || !canEdit} title={!canEdit ? 'viewer 역할은 저장할 수 없습니다' : toggle.isPending ? 'Mock 상태 변경을 기다려 주세요.' : '저장 (Ctrl+S)'} onClick={() => save.mutate()}>저장</button>
            </div>
          </header>

          {/* ── 본문: 좌 목록 | 우 상세 ── */}
          <div className="fl-mock-editor-body" style={{ flex: 1, display: 'flex', minHeight: 0 }}>
            <nav className="fl-mock-config-nav" style={leftNav} aria-label="Mock 구성">
              {isHttp && (
                <>
                  <div style={navHead}>
                    <span>라우트 <span style={{ fontWeight: 400, color: 'var(--fl-text-muted)' }}>{routes.length}</span></span>
                    {canEdit && <button style={{ ...miniBtn, padding: '3px 8px' }} onClick={addRoute} title="라우트 추가">+</button>}
                  </div>
                  {routes.length >= 6 && <input value={navQ} onChange={(e) => setNavQ(e.target.value)} placeholder="라우트 검색…" aria-label="라우트 검색" style={{ ...input, width: '100%', boxSizing: 'border-box', margin: '0 0 6px', padding: '5px 9px', fontSize: 12 }} />}
                  <div style={{ display: 'grid', gap: 2 }}>
                    {navRoutes.map((r) => {
                      const active = nav.kind === 'route' && nav.id === r.id
                      const hits = hitsByRoute.get(r.id) ?? 0
                      return (
                        <button key={r.id} onClick={() => setNav({ kind: 'route', id: r.id })} draggable={canEdit} onDragStart={() => { dragId.current = r.id }} onDragOver={(e) => e.preventDefault()} onDrop={() => dropOn(r.id)}
                          style={{ ...navItem, ...(active ? navActive : null) }} title={`${r.method} ${r.path}${hits ? ` · 요청 ${hits}` : ''}`}>
                          <span style={{ ...mchip, color: methodColor(r.method) }}>{r.method}</span>
                          <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'var(--fl-font-mono)', fontSize: 12 }}>{r.path}</span>
                          {r.codec && <span title="이 라우트만 코덱" style={{ fontSize: 11, color: 'var(--fl-primary)' }}>◈</span>}
                          {hits > 0 && <span style={hitBadge} title={`요청 기록 ${hits}건`}>{hits}</span>}
                        </button>
                      )
                    })}
                    {routes.length === 0 && <div style={{ fontSize: 12, color: 'var(--fl-text-muted)', padding: '6px 8px' }}>라우트 없음</div>}
                  </div>
                  <div style={divider} />
                  <button onClick={() => setNav({ kind: 'codec' })} style={{ ...navItem, ...(nav.kind === 'codec' ? navActive : null) }}>
                    <span aria-hidden>◈</span><span style={{ flex: 1 }}>본문·헤더 코덱</span>{codecActive && <span style={{ ...hitBadge, background: 'var(--fl-action-primary-bg)', color: 'var(--fl-action-primary-ink)' }}>{codecCnt.request + codecCnt.response}</span>}
                  </button>
                </>
              )}
              {isTcp && (
                <>
                  <button type="button" aria-label="연결 설정" aria-current={nav.kind === 'conn' ? 'page' : undefined} onClick={() => setNav({ kind: 'conn' })} style={{ ...navItem, ...(nav.kind === 'conn' ? navActive : null) }}>
                    <AppIcon name="link" size={14} /><span style={{ flex: 1 }}>연결 설정</span><span style={{ ...metaMono, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '48%' }} title={`:${tcp.port ?? '?'} · ${proto.data?.name ?? (tcp.protocolId ? '…' : '프로토콜 없음')}`}>:{tcp.port ?? '?'}</span>
                  </button>
                  <button type="button" aria-label="연결 세션" aria-current={nav.kind === 'sessions' ? 'page' : undefined} onClick={() => setNav({ kind: 'sessions' })} style={{ ...navItem, ...(nav.kind === 'sessions' ? navActive : null) }}>
                    <AppIcon name="arrows" size={14} /><span style={{ flex: 1 }}>연결 세션</span>
                  </button>
                  <div style={divider} />
                  <div style={navHead}>
                    <span>규칙 <span style={{ fontWeight: 400, color: 'var(--fl-text-muted)' }}>{tcpRules.length}</span></span>
                    {canEdit && <button style={{ ...miniBtn, padding: '3px 8px' }} onClick={addRule} title="규칙 추가">+</button>}
                  </div>
                  <div style={{ display: 'grid', gap: 2 }}>
                    {tcpRules.map((r, i) => {
                      const active = nav.kind === 'rule' && nav.id === r.id
                      const hits = hitsByRule.get(r.id) ?? 0
                      const summary = tcpRuleSummary(r, protoSpec)
                      return (
                        <button key={r.id} onClick={() => setNav({ kind: 'rule', id: r.id })} draggable={canEdit} onDragStart={() => { dragId.current = r.id }} onDragOver={(e) => e.preventDefault()} onDrop={() => dropOn(r.id)}
                          style={{ ...navItem, ...(active ? navActive : null), alignItems: 'flex-start' }} title={`규칙 ${i + 1} — ${summary}${hits ? ` · 요청 ${hits}` : ''}`}>
                          <span style={{ ...mchip, color: 'var(--fl-cat-tcp)', minWidth: 28 }}>#{i + 1}</span>
                          <span style={{ flex: 1, minWidth: 0, display: 'grid', gap: 1 }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12 }}>{summary}</span>
                          </span>
                          {hits > 0 && <span style={hitBadge} title={`요청 기록 ${hits}건`}>{hits}</span>}
                        </button>
                      )
                    })}
                    {tcpRules.length === 0 && <div style={{ fontSize: 12, color: 'var(--fl-text-muted)', padding: '6px 8px' }}>규칙 없음 — 모든 전문에 빈 응답</div>}
                  </div>
                </>
              )}
              <button aria-label="검증 · 미리보기" aria-current={nav.kind === 'preview' ? 'page' : undefined} onClick={() => { setNav({ kind: 'preview' }); setTrafficOpen(false) }} style={{ ...navItem, ...(nav.kind === 'preview' ? navActive : null) }}><AppIcon name="search" size={14} /><span style={{ flex: 1 }}>검증 · 미리보기</span></button>
              <button onClick={() => setNav({ kind: 'settings' })} style={{ ...navItem, ...(nav.kind === 'settings' ? navActive : null) }}>
                <AppIcon name="settings" size={14} /><span style={{ flex: 1 }}>설정</span>{spec.environment && <span title={envLabel} style={{ ...metaMono, maxWidth: '65%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{envLabel}</span>}
              </button>
              {isHttp && <button onClick={() => setNav({ kind: 'overview' })} style={{ ...navItem, ...(nav.kind === 'overview' ? navActive : null) }}><span aria-hidden>☰</span><span style={{ flex: 1 }}>개요 · 시작하기</span></button>}
            </nav>

            <section className="fl-mock-detail" style={rightPane} aria-label="상세">
              {legacyMixed && (
                <div style={legacyBanner} role="note">
                  <span style={{ fontSize: 16 }}>⚠</span>
                  <span style={{ flex: 1, fontSize: 13, lineHeight: 1.5 }}>
                    <b>HTTP 라우트와 TCP 전문이 함께 있는 예전 형식</b>입니다(포트 {spec.tcp?.port ?? '?'} · 규칙 {spec.tcp?.rules?.length ?? 0}). 이제 HTTP 와 TCP 는 따로 관리합니다 — TCP 는 [+ TCP Mock] 으로 새로 만들고 프로토콜을 골라 주세요.
                  </span>
                </div>
              )}
              {nav.kind === 'route' && selRoute && (
                <RouteCard key={selRoute.id} base={base} ensureSaved={ensureSaved} mockId={id} spec={spec} secrets={secrets} envs={envs} route={selRoute} readOnly={!canEdit}
                  onChange={(nr) => setRoute(selRoute.id, nr)} onRemove={() => removeRoute(selRoute.id)} onDup={() => dupRoute(selRoute.id)} onUp={() => moveRoute(selRoute.id, -1)} onDown={() => moveRoute(selRoute.id, 1)}
                  onServerCodec={(codec) => mutate((s) => ({ ...s, codec }))} onGoCodec={() => setNav({ kind: 'codec' })} />
              )}
              {isTcp && (nav.kind === 'conn' || nav.kind === 'rule') && tcpLints.length > 0 && (
                <div style={{ ...legacyBanner, display: 'block' }} role="note">
                  <b style={{ fontSize: 13 }}>⚠ 규칙 경고 {tcpLints.length}건</b>
                  <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 12, lineHeight: 1.6 }}>{tcpLints.slice(0, 8).map((m, i) => <li key={i}>{m}</li>)}</ul>
                  <div style={{ fontSize: 12, color: 'var(--fl-text-muted)', marginTop: 4 }}>{protoSpec?.schemaVersion === 2 ? '저장 전에 거래·응답 필드를 확인하세요. v2의 누락·길이 오류는 저장·전송을 차단합니다.' : '저장은 막지 않습니다 — 응답이 비거나 잘릴 수 있습니다.'}</div>
                </div>
              )}
              {nav.kind === 'conn' && (
                <>
                  {!d.enabled && (
                    <div style={{ ...legacyBanner, marginBottom: 12 }} role="note">
                      <span style={{ fontSize: 16 }}>○</span>
                      <span style={{ flex: 1, fontSize: 13 }}><b>리스너가 꺼져 있습니다.</b> {canEdit ? '포트와 프로토콜을 확인한 뒤 리스너를 켜세요. 미저장 설정은 먼저 저장합니다.' : '편집 권한이 있는 사용자가 리스너를 켜면 외부 앱이 연결할 수 있습니다.'}</span>
                      {canEdit && <button style={{ ...primaryBtn, padding: '6px 12px', fontSize: 12 }} disabled={toggle.isPending || save.isPending} onClick={toggleMock}>{toggle.isPending ? '켜는 중…' : '리스너 켜기'}</button>}
                    </div>
                  )}
                  <TcpConnPanel tcp={tcp} spec={protoSpec} sources={sourcesFor()} address={tcpAddress} savedAddress={savedTcpAddress} readOnly={!canEdit} onChange={setTcp} />
                </>
              )}
              {isTcp && nav.kind === 'sessions' && <TcpMockSessions key={`${scope.scopeKey}:${id}`} mockId={id} readOnly={!canEdit} onOpenConnection={() => setNav({ kind: 'conn' })} />}
              {nav.kind === 'preview' && <MockPlanPreview key={`${scope.scopeKey}:${id}:${tcp.protocolId}`} id={id} slug={d.slug} type={isTcp ? 'TCP' : 'HTTP'} spec={resourceSpec(spec)} protocol={proto.isError ? undefined : protoSpec} readOnly={!canEdit} onAddRule={rule => { setTcp({ rules: [rule, ...tcpRules] }); setNav({ kind: 'rule', id: rule.id }); toast(autosave ? '규칙 초안을 추가했습니다. 자동 저장됩니다.' : '규칙 초안을 추가했습니다. 확인 후 저장하세요.', 'ok') }} />}
              {nav.kind === 'rule' && selRule && (
                <TcpRuleDetail key={selRule.id} rule={selRule} index={tcpRules.findIndex((r) => r.id === selRule.id)} total={tcpRules.length}
                  spec={protoSpec} secrets={secretNames} envKeys={envKeyList} readOnly={!canEdit}
                  onChange={(patch) => setRule(selRule.id, patch)} onMove={(dir) => moveRule(selRule.id, dir)} onDup={() => dupRule(selRule.id)} onDelete={() => removeRule(selRule.id)} />
              )}
              {nav.kind === 'codec' && (
                <section style={panel}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <h2 style={h2}>본문·헤더 코덱 <span style={{ fontWeight: 400, fontSize: 12, color: 'var(--fl-text-muted)' }}>(플러그인 — 요청 전 · 응답 후)</span></h2>
                    {codecActive && <span style={{ ...badge, background: 'var(--fl-primary)' }}>사용 중</span>}
                  </div>
                  <p style={hint}>
                    요청 본문이 <b>매칭·템플릿에 들어가기 전</b>에 풀고(예: Base64 디코딩·AES 복호화), 응답을 <b>다 만든 뒤 나가기 전</b>에 감쌉니다(예: 인코딩·HMAC 서명).
                    단계마다 무엇을(전체/특정 필드/헤더)·어떤 플러그인·값(키·IV 는 <code style={code}>{'{{ 이름@secret }}'}</code>)을 정합니다.
                    필드 하나만 걸 때는 라우트의 예상 요청·응답 필드 옆 ◈ 가 더 빠릅니다. 라우트별로 다른 코덱은 라우트 상세의 [이 라우트만 코덱].
                  </p>
                  <div style={{ marginTop: 12 }}>
                    <MockCodecEditor codec={spec.codec} readOnly={!canEdit} mockId={id} environment={spec.environment}
                      envSource={envSource} ensureSaved={ensureSaved}
                      sources={sourcesFor(null)} fieldHints={httpFieldHints}
                      onChange={(codec) => mutate((s) => ({ ...s, codec }))} />
                  </div>
                </section>
              )}
              {nav.kind === 'settings' && (
                <section style={panel}>
                  <h2 style={h2}>설정</h2>
                  <div style={{ display: 'grid', gap: 14, marginTop: 12 }}>
                    <div>
                      <div style={lbl}>{isTcp ? '리스너 주소' : '서빙 주소'}</div>
                      {isHttp && <div style={{ display: 'flex', gap: 6 }}><input readOnly value={base} onFocus={(e) => e.currentTarget.select()} style={{ ...input, flex: 1, fontFamily: 'var(--fl-font-mono)', fontSize: 12 }} /><button style={miniBtn} onClick={() => { void navigator.clipboard?.writeText(base).then(() => toast('복사됨', 'ok')).catch(() => {}) }}>⧉ 복사</button></div>}
                      {isTcp && <div style={{ display: 'flex', gap: 6 }}><input readOnly value={tcpAddress} onFocus={(e) => e.currentTarget.select()} style={{ ...input, flex: 1, fontFamily: 'var(--fl-font-mono)', fontSize: 12 }} /><button style={miniBtn} onClick={() => setNav({ kind: 'conn' })}>포트 바꾸기 →</button></div>}
                      <div style={{ fontSize: 12, color: 'var(--fl-text-muted)', marginTop: 4 }}>slug <code style={code}>{d.slug}</code> 는 {isHttp ? '서빙 주소라' : '식별자라'} 바꿀 수 없습니다(전역 유일). 다른 {isHttp ? '주소' : 'slug'}가 필요하면 [⋯ 도구 → 복제]로 새 slug 를 만드세요. {isHttp ? '서빙은 무인증(외부 시스템이 호출하는 대상).' : '리스너는 무인증(사내망 전제).'}</div>
                    </div>
                    <div>
                      <div style={lbl}>적용 환경</div>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <select aria-label="Mock 적용 환경" style={{ ...input, minWidth: 160, maxWidth: '100%' }} value={envValue} disabled={!canEdit}
                          onChange={e => {
                            const value = e.target.value
                            const group = envGroups.find(g => g.available && value.startsWith(`${g.source}:`))
                            if (!group) return
                            const environment = value.slice(group.source.length + 1) || null
                            if (environment && (!group.query.isSuccess || !group.query.data.some(env => env.name === environment))) return
                            mutate(s => ({ ...s, envSource: group.source, environment }))
                          }}>
                          {(missingEnv || !selectedGroup?.available) && <option disabled value={envValue}>{envLabel} · 확인 필요</option>}
                          {envGroups.filter(group => group.available).map(({ source, label, query }) => (
                            <optgroup key={source} label={label}>
                              <option value={`${source}:`}>{label} · 공통만</option>
                              {query.isSuccess && query.data.map(env => env.name).sort((a, b) => a.localeCompare(b, 'ko')).map(name =>
                                <option key={name} value={`${source}:${name}`}>{label} · {name}</option>)}
                            </optgroup>
                          ))}
                        </select>
                        {scope.connected && secretsQ.data && <span style={{ fontSize: 12, color: 'var(--fl-text-muted)' }}>{envSource === 'local' || !spec.environment ? '공통 시크릿' : '적용 시크릿'} {secretNames.length}개</span>}
                      </div>
                      {invalidLocalSource && <p role="alert" style={hint}>서버 Mock에서는 서버 환경을 선택하세요.</p>}
                      {envGroups.map(({ source, label, query, available }) => {
                        if (!available) return <p key={source} style={hint}>서버 환경을 사용하려면 서버에 연결하세요.</p>
                        if (query.isPending) return <p key={source} role="status" style={hint}>{label} 환경을 불러오는 중…</p>
                        if (!query.isError && !(source === envSource && missingEnv)) return null
                        return <p key={source} role="alert" style={hint}>
                          {query.isError ? `${label} 환경을 불러오지 못했습니다. ${apiErrorMessage(query.error, '환경 조회 실패')}` : `${label}에 선택한 환경이 없습니다.`}{' '}
                          <button style={miniBtn} onClick={() => void query.refetch()}>다시 불러오기</button>
                        </p>
                      })}
                    </div>
                    {isHttp && canEdit && (
                      <div>
                        <div style={lbl}>라우트 자동 생성</div>
                        <OpenApiImportBox onRoutes={(generated) => { mutate((s) => ({ ...s, routes: [...(s.routes ?? []), ...generated] })); setNav({ kind: 'route', id: generated[0].id }) }} />
                      </div>
                    )}
                    <div>
                      <div style={lbl}>정의 이동</div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button style={miniBtn} onClick={() => setTransfer('export')}>⬆ 내보내기(복사)</button>
                        {canEdit && <button style={miniBtn} onClick={() => setTransfer('import')}>⬇ 가져오기(덮어쓰기)</button>}
                        <button style={miniBtn} onClick={() => setVersionsOpen(true)}>버전 기록</button>
                      </div>
                    </div>
                    {canEdit && (
                      <div style={{ borderTop: '1px solid var(--fl-border)', paddingTop: 12 }}>
                        <div style={{ ...lbl, color: 'var(--fl-fail)' }}>위험 구역</div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button style={miniBtn} onClick={() => reset.mutate()} title="state·seq·hits·요청 기록 초기화">↺ 상태·요청 기록 초기화</button>
                          <button style={{ ...miniBtn, color: 'var(--fl-fail)' }} onClick={() => setAsk({ title: 'Mock 서버 삭제', danger: true, confirmLabel: '삭제', message: `'${d.name}' 을 삭제할까요? 이 Mock 을 호출하는 워크플로는 실패하게 됩니다. 되돌릴 수 없습니다.`, onConfirm: () => { void mocksApi.remove(id).then(() => { toast('삭제했습니다.', 'ok'); qc.invalidateQueries({ queryKey: ['mock-servers'] }); leave() }).catch((e) => toast(apiErrorMessage(e, '삭제 실패'), 'error')) } })}>이 Mock 삭제</button>
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              )}
              {nav.kind === 'overview' && (
                <section style={panel}>
                  <h2 style={h2}>{routes.length ? '개요' : '첫 라우트를 만들어 보세요'}</h2>
                  <p style={hint}>왼쪽 목록에서 라우트를 고르면 오른쪽에서 예상 요청·규칙·코덱을 편집합니다(라우트 = 노드, 상세 = 속성 패널). 아래 트래픽 패널에는 실제 요청이 실시간으로 쌓입니다.</p>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, marginTop: 12 }}>
                    {canEdit && <button style={tile} onClick={addRoute}><b>+ 라우트 추가</b><span>메서드·경로·응답 규칙을 직접 정의</span></button>}
                    {canEdit && <button style={tile} onClick={() => setNav({ kind: 'settings' })}><b>OpenAPI 에서 생성</b><span>Swagger/OpenAPI JSON 을 붙여넣어 라우트 자동 생성</span></button>}
                    <button style={tile} onClick={() => setTrafficOpen(true)}><b>요청 기록에서 만들기</b><span>워크플로가 먼저 호출하게 두고, 기록의 [규칙 초안]으로 라우트를 만든다{unmatched ? ` — 무매칭 ${unmatched}건 대기 중` : ''}</span></button>
                  </div>
                  {routes.length > 0 && (
                    <div style={{ marginTop: 16, display: 'grid', gap: 4 }}>
                      {routes.map((r) => (
                        <button key={r.id} onClick={() => setNav({ kind: 'route', id: r.id })} style={{ ...navItem, border: '1px solid var(--fl-border)' }}>
                          <span style={{ ...mchip, color: methodColor(r.method) }}>{r.method}</span>
                          <span style={{ flex: 1, fontFamily: 'var(--fl-font-mono)', fontSize: 12 }}>{r.path}</span>
                          <span style={metaMono}>규칙 {r.rules.length}{r.codec ? ' · 코덱' : ''}{(hitsByRoute.get(r.id) ?? 0) ? ` · 요청 ${hitsByRoute.get(r.id)}` : ''}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </section>
          </div>

          {/* ── 하단 트래픽 패널 ── */}
          <TrafficPanel key={`${scope.scopeKey}:${id}`} id={id} canEdit={canEdit} base={base} spec={spec} onSpec={mutate} journal={journal} open={trafficOpen}
            onToggle={() => setTrafficOpen((v) => { try { localStorage.setItem('fl:mock:traffic', v ? '0' : '1') } catch { /* */ } return !v })}
            tab={trafficTab} onTab={setTrafficTab}
            routeFilter={selRoute} ensureSaved={ensureSaved} isTcp={isTcp} protocolId={tcp.protocolId} protoSpec={protoSpec}
            onSelectRoute={(rid) => setNav({ kind: 'route', id: rid })} onMakeRule={makeRuleFromLog} unmatched={unmatched} />

          {transfer === 'export' && <MockExportDialog mock={d} spec={spec} onClose={() => setTransfer(null)} />}
          {transfer === 'import' && <MockReplaceSpecDialog onClose={() => setTransfer(null)} onReplace={(newSpec, warnings) => { mutate(() => newSpec); toast(`정의를 교체했습니다 — 저장하면 반영됩니다.${warnings.length ? ' ' + warnings.join(' ') : ''}`, warnings.length ? 'info' : 'ok') }} />}
          {versionsOpen && <MockVersionHistoryDialog mockId={id} currentSpec={spec} readOnly={!canEdit} onClose={() => setVersionsOpen(false)} onRestored={applyVersion} />}
          {jsonOpen && (
            <Modal onClose={() => setJsonOpen(false)} ariaLabel="정의 JSON" width={720}>
              <div style={{ padding: 18, display: 'grid', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><strong style={{ flex: 1 }}>정의 JSON (현재 편집 중)</strong><button style={miniBtn} onClick={() => { void navigator.clipboard?.writeText(JSON.stringify(spec, null, 2)).then(() => toast('복사됨', 'ok')) }}>⧉ 복사</button><button style={miniBtn} onClick={() => setJsonOpen(false)}>닫기</button></div>
                <pre style={{ margin: 0, padding: 12, fontSize: 12, fontFamily: 'var(--fl-font-mono)', background: 'var(--fl-surface-2)', border: '1px solid var(--fl-border)', borderRadius: 6, maxHeight: '60vh', overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{JSON.stringify(spec, null, 2)}</pre>
              </div>
            </Modal>
          )}
          {shortcutsOpen && (
            <Modal onClose={() => setShortcutsOpen(false)} ariaLabel="단축키" width={420}>
              <div style={{ padding: 18, display: 'grid', gap: 6, fontSize: 13 }}>
                <strong>단축키</strong>
                <div><kbd style={kbd}>Ctrl+S</kbd> 저장</div>
                <div><kbd style={kbd}>Esc</kbd> 메뉴/모달 닫기</div>
                <div><kbd style={kbd}>Enter</kbd> 이름 확정 · 보내보기 전송</div>
                <div style={{ fontSize: 12, color: 'var(--fl-text-muted)' }}>좌측 {isTcp ? '규칙' : '라우트'}은 드래그로 순서를 바꿀 수 있습니다(위→아래 첫 매칭).</div>
                <button style={{ ...miniBtn, justifySelf: 'end' }} onClick={() => setShortcutsOpen(false)}>닫기</button>
              </div>
            </Modal>
          )}
          {ask && <AskDialog spec={ask} onClose={() => setAsk(null)} />}
        </div>
      )}
    </AppShellTier1>
  )
}

// ---------- OpenAPI 가져오기 ----------

function OpenApiImportBox({ onRoutes }: { onRoutes: (r: MockRouteSpec[]) => void }) {
  const [text, setText] = useState('')
  return (
    <div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="OpenAPI 3 / Swagger 2 JSON 을 붙여넣으세요… (path+method 마다 첫 성공 응답 예시로 규칙 1개)"
        style={{ ...input, width: '100%', minHeight: 80, fontFamily: 'var(--fl-font-mono)', fontSize: 12, boxSizing: 'border-box' }} />
      <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
        <button style={{ ...miniBtn, color: 'var(--fl-primary)' }} disabled={!text.trim()} onClick={() => {
          const generated = openApiToMockRoutes(text)
          if (!generated.length) { toast('라우트를 추출하지 못했습니다 — 유효한 OpenAPI/Swagger JSON 인지 확인하세요.', 'error'); return }
          onRoutes(generated); setText(''); toast(`라우트 ${generated.length}개를 생성했습니다.`, 'ok')
        }}>라우트 생성</button>
      </div>
    </div>
  )
}

// ---------- 트래픽 패널(HTTP: 요청 기록·보내보기 / TCP: 전문 로그·보내보기) ----------

function TrafficPanel({ id, canEdit, base, spec, onSpec, journal, open, onToggle, tab, onTab, routeFilter, ensureSaved, isTcp, protocolId, protoSpec, onSelectRoute, onMakeRule, unmatched }: {
  id: string; canEdit: boolean; base: string; spec: MockServerSpec; onSpec: (fn: (s: MockServerSpec) => MockServerSpec) => void
  journal: MockRequestLog[]; open: boolean; onToggle: () => void; tab: 'log' | 'send'; onTab: (t: 'log' | 'send') => void
  routeFilter: MockRouteSpec | null; ensureSaved: () => Promise<boolean>; isTcp: boolean
  protocolId: string | null | undefined; protoSpec: ProtocolSpec | undefined
  onSelectRoute: (routeId: string) => void; onMakeRule: (e: TcpLogEntry) => void; unmatched: number
}) {
  const { mocksApi } = useApi()

  const qc = useQueryClient()
  const [onlyRoute, setOnlyRoute] = useState(false)
  const [openReq, setOpenReq] = useState<number | null>(null)
  const st = useQuery({ queryKey: ['mock-state', id], queryFn: () => mocksApi.state(id), enabled: open && !isTcp, refetchInterval: open && !isTcp ? 3000 : false, retry: false })
  const clear = useMutation({ mutationFn: () => mocksApi.clearRequests(id), onSuccess: () => qc.invalidateQueries({ queryKey: ['mock-requests', id] }) })
  const routes = useMemo(() => spec.routes ?? [], [spec.routes])
  const shown = useMemo(() => (onlyRoute && routeFilter ? journal.filter((r) => { const i = findRouteIndex(routes, r.method, r.path); return i >= 0 && routes[i].id === routeFilter.id }) : journal), [journal, onlyRoute, routeFilter, routes])
  const expectFrom = (r: MockRequestLog) => {
    const idx = findRouteIndex(routes, r.method, r.path)
    if (idx < 0) { toast('이 요청에 맞는 라우트가 없습니다 — [규칙 초안]으로 라우트부터 만드세요.', 'error'); return }
    const add = { body: bodyKeys(r.decodedBody ?? r.bodyText), query: r.query, header: interestingHeaders(r.headers) }
    onSpec((s) => ({ ...s, routes: (s.routes ?? []).map((x, i) => (i === idx ? { ...x, expect: mergeExpect(x.expect, add) } : x)) }))
    toast(`라우트 ${routes[idx].method} ${routes[idx].path} 의 예상 요청에 ${Object.keys(add.body).length + Object.keys(add.query).length + Object.keys(add.header).length}개 필드를 반영했습니다.`, 'ok')
    onSelectRoute(routes[idx].id)
  }
  const draftRule = (r: MockRequestLog) => {
    const idx = findRouteIndex(routes, r.method, r.path)
    const body = bodyKeys(r.decodedBody ?? r.bodyText)
    const add = { body, query: r.query, header: interestingHeaders(r.headers) }
    const conds = [...Object.entries(body).slice(0, 3).map(([k, v]) => ({ source: 'body' as const, key: k, op: 'eq' as const, value: v })), ...Object.entries(r.query).slice(0, 2).map(([k, v]) => ({ source: 'query' as const, key: k, op: 'eq' as const, value: v }))]
    if (idx < 0) {
      const route: MockRouteSpec = { id: newId(), method: r.method, path: r.path, expect: mergeExpect(null, add), rules: [{ id: newId(), status: 200, contentType: 'json', body: '{"ok":true}' }] }
      onSpec((s) => ({ ...s, routes: [...(s.routes ?? []), route] }))
      toast(`라우트 ${r.method} ${r.path} 를 만들었습니다(기본 규칙 + 예상 요청). 저장하면 반영됩니다.`, 'ok')
      onSelectRoute(route.id)
      return
    }
    onSpec((s) => ({ ...s, routes: (s.routes ?? []).map((x, i) => (i === idx ? { ...x, expect: mergeExpect(x.expect, add), rules: [{ id: newId(), when: conds, status: 200, contentType: 'json', body: '{"ok":true}' }, ...x.rules] } : x)) }))
    toast(`라우트 ${routes[idx].method} ${routes[idx].path} 위에 조건 ${conds.length}개짜리 규칙 초안을 추가했습니다.`, 'ok')
    onSelectRoute(routes[idx].id)
  }
  const replay = async (r: MockRequestLog) => {
    if (!(await ensureSaved())) return
    const qs = Object.entries(r.query).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
    const hasBody = r.method !== 'GET' && r.method !== 'HEAD'
    const headers: Record<string, string> = {}
    for (const [k, v] of Object.entries(r.headers)) if (!['host', 'content-length', 'connection', 'accept-encoding'].includes(k)) headers[k] = v
    try {
      const res = await fetch(base + r.path + (qs ? `?${qs}` : ''), { method: r.method, headers, body: hasBody ? r.bodyText : undefined })
      toast(`재전송 → HTTP ${res.status}`, res.ok ? 'ok' : 'error')
      qc.invalidateQueries({ queryKey: ['mock-requests', id] })
    } catch (e) { toast(`재전송 실패: ${(e as Error).message}`, 'error') }
  }
  const stateKeys = Object.keys(st.data?.state ?? {})
  const tabs: Array<['log' | 'send', string]> = isTcp ? [['log', '전문 로그'], ['send', '보내보기']] : [['log', '요청 기록'], ['send', '보내보기']]
  return (
    <section style={{ ...trafficWrap, height: open ? 'min(300px, 32vh)' : 'auto' }} aria-label="트래픽 패널">
      <div style={trafficBar}>
        <button style={{ ...miniBtn, fontWeight: 700, border: 'none', background: 'transparent' }} onClick={onToggle} aria-expanded={open}><AppIcon name={open ? 'chevronDown' : 'chevronRight'} size={13} style={{ color: 'var(--fl-text-muted)', verticalAlign: '-2px' }} /> 트래픽</button>
        <span style={metaMono}>{isTcp ? '전문 로그' : `요청 기록 ${journal.length}${unmatched ? ` · 무매칭 ${unmatched}` : ''}${stateKeys.length ? ` · 상태 ${stateKeys.length}` : ''}${st.data ? ` · seq ${st.data.seq}` : ''}`}</span>
        {open && (
          <div style={{ display: 'inline-flex', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', overflow: 'hidden', marginLeft: 8 }}>
            {tabs.map(([t, label]) => (
              <button key={t} onClick={() => onTab(t)} style={{ padding: '3px 10px', border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 600, background: tab === t ? 'var(--fl-action-primary-bg)' : 'transparent', color: tab === t ? 'var(--fl-action-primary-ink)' : 'var(--fl-text-muted)' }}>{label}</button>
            ))}
          </div>
        )}
        {open && tab === 'log' && !isTcp && routeFilter && <label style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4, marginLeft: 8 }}><input type="checkbox" checked={onlyRoute} onChange={(e) => setOnlyRoute(e.target.checked)} />선택한 라우트만</label>}
        <span style={{ marginLeft: 'auto' }} />
        {open && stateKeys.length > 0 && <span style={{ ...metaMono, maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={stateKeys.map((k) => `${k}=${st.data!.state[k]}`).join(' · ')}>{stateKeys.map((k) => `${k}=${st.data!.state[k]}`).join(' · ')}</span>}
        {open && canEdit && !isTcp && journal.length > 0 && <button style={{ ...miniBtn, padding: '3px 8px' }} onClick={() => clear.mutate()}>기록 비우기</button>}
      </div>
      {open && isTcp && tab === 'log' && <TcpLogPanel mockId={id} protocolId={protocolId} canEdit={canEdit} onMakeRule={canEdit ? onMakeRule : undefined} />}
      {open && isTcp && tab === 'send' && <TcpSendPanel key={protocolId ?? 'none'} mockId={id} spec={protoSpec} ensureSaved={ensureSaved} />}
      {open && !isTcp && tab === 'log' && (
        <div style={{ flex: 1, overflowY: 'auto', padding: '6px 12px 10px' }}>
          {shown.length === 0 ? <div style={{ fontSize: 12, color: 'var(--fl-text-muted)', padding: '8px 0' }}>{journal.length ? '선택한 라우트로 온 요청이 없습니다.' : 'base URL 을 워크플로 HTTP 노드에 넣고 실행하거나 [보내보기]로 호출해 보세요.'}</div>
            : <div style={{ display: 'grid', gap: 3 }}>{shown.map((r, i) => {
                const ri = findRouteIndex(routes, r.method, r.path)
                return (
                  <div key={`${r.at}-${i}`} style={{ border: `1px solid ${r.matchedRuleId == null ? 'color-mix(in srgb, var(--fl-fail) 45%, var(--fl-border))' : 'var(--fl-border)'}`, borderRadius: 6, overflow: 'hidden' }}>
                    <button style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '5px 10px', background: 'transparent', border: 'none', cursor: 'pointer', textAlign: 'left', color: 'var(--fl-text)' }} onClick={() => setOpenReq(openReq === i ? null : i)}>
                      <span style={{ fontSize: 11, fontWeight: 700, color: methodColor(r.method), minWidth: 44 }}>{r.method}</span>
                      <code style={{ fontFamily: 'var(--fl-font-mono)', fontSize: 12, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.path}{Object.keys(r.query).length ? '?' + Object.entries(r.query).map(([k, v]) => `${k}=${v}`).join('&') : ''}</code>
                      {ri >= 0 && <span style={{ ...metaMono, cursor: 'pointer' }} onClick={(e) => { e.stopPropagation(); onSelectRoute(routes[ri].id) }} title="이 라우트 열기">{routes[ri].path}</span>}
                      <span style={{ fontSize: 11, color: r.status >= 400 ? 'var(--fl-fail)' : 'var(--fl-ok)', fontFamily: 'var(--fl-font-mono)' }}>{r.status}</span>
                      {r.matchedRuleId == null && <span style={{ fontSize: 11, color: 'var(--fl-fail)', fontWeight: 700 }}>무매칭</span>}
                      <span style={metaMono}>{relTime(r.at)}</span>
                    </button>
                    {openReq === i && (
                      <div style={{ padding: '0 10px 8px', display: 'grid', gap: 5 }}>
                        {Object.keys(r.headers).length > 0 && <pre style={reqPre}>{Object.entries(interestingHeaders(r.headers)).map(([k, v]) => `${k}: ${v}`).join('\n') || '(표준 헤더만)'}</pre>}
                        {r.bodyText && <pre style={reqPre}>body: {r.bodyText}</pre>}
                        {r.decodedBody != null && <pre style={{ ...reqPre, background: 'color-mix(in srgb, var(--fl-primary) 6%, var(--fl-surface-2))' }}>코덱 적용 후: {r.decodedBody}</pre>}
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                          <span style={{ fontSize: 11, color: 'var(--fl-text-muted)' }}>{r.matchedRuleId ? `규칙 ${r.matchedRuleId}` : '매칭 규칙 없음(404)'}{r.callbackFired ? ' · 콜백 발사' : ''}{r.delayMs ? ` · 지연 ${r.delayMs}ms` : ''}</span>
                          {canEdit && <button style={{ ...miniBtn, padding: '3px 8px' }} onClick={() => expectFrom(r)} title="이 요청의 본문/쿼리/헤더 키를 라우트의 예상 요청 필드로">예상 필드로</button>}
                          {canEdit && <button style={{ ...miniBtn, padding: '3px 8px' }} onClick={() => draftRule(r)} title="이 요청에 맞는 라우트/규칙 초안(요청 값 eq 조건)">규칙 초안</button>}
                          <button style={{ ...miniBtn, padding: '3px 8px' }} onClick={() => { void replay(r) }} title="같은 요청을 다시 보냅니다">재전송</button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}</div>}
        </div>
      )}
      {open && !isTcp && tab === 'send' && <SendBox base={base} ensureSaved={ensureSaved} routeFilter={routeFilter} onSent={() => qc.invalidateQueries({ queryKey: ['mock-requests', id] })} />}
    </section>
  )
}

function SendBox({ base, ensureSaved, routeFilter, onSent }: { base: string; ensureSaved: () => Promise<boolean>; routeFilter: MockRouteSpec | null; onSent: () => void }) {
  const [method, setMethod] = useState('GET')
  const [path, setPath] = useState('/')
  const [body, setBody] = useState('')
  const [result, setResult] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  useEffect(() => { if (routeFilter) { setMethod(routeFilter.method === 'ANY' ? 'POST' : routeFilter.method); setPath(routeFilter.path.replace(/\{[^}/]+\}/g, '1')) } }, [routeFilter])
  const send = async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true); setResult(null)
    try {
      if (!(await ensureSaved())) return
      const res = await fetch(base + path, { method, headers: method === 'GET' || method === 'HEAD' ? undefined : { 'Content-Type': body.trim().startsWith('{') ? 'application/json' : 'application/x-www-form-urlencoded' }, body: method === 'GET' || method === 'HEAD' ? undefined : body })
      const text = await res.text()
      const hdrs = ['x-signature', 'x-sig', 'x-auth', 'content-type'].map((h) => res.headers.get(h) ? `${h}: ${res.headers.get(h)}` : null).filter(Boolean).join('\n')
      setResult(`HTTP ${res.status}\n${hdrs}\n\n${text.slice(0, 4000)}`)
      onSent()
    } catch (e) { setResult(`요청 실패: ${(e as Error).message}`) } finally { busyRef.current = false; setBusy(false) }
  }
  return (
    <div className="fl-mock-sendbox" style={{ flex: 1, overflowY: 'auto', padding: '6px 12px 10px', display: 'grid', gap: 10, gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' }}>
      <div style={{ display: 'grid', gap: 6, alignContent: 'start' }}>
        <div style={{ display: 'flex', gap: 6, minWidth: 0 }}>
          <select aria-label="보낼 요청 메서드" style={{ ...input, minWidth: 80 }} value={method} onChange={(e) => setMethod(e.target.value)}>{['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => <option key={m}>{m}</option>)}</select>
          <input aria-label="보낼 요청 경로" style={{ ...input, flex: 1, minWidth: 0, width: 0, fontFamily: 'var(--fl-font-mono)' }} value={path} onChange={(e) => setPath(e.target.value)} placeholder="/hello?name=kim" onKeyDown={(e) => { if (e.key === 'Enter' && !busy) { e.preventDefault(); void send() } }} />
          <button style={{ ...primaryBtn, flexShrink: 0 }} disabled={busy} onClick={() => { void send() }}>전송</button>
        </div>
        {method !== 'GET' && <textarea aria-label="보낼 요청 본문" style={{ ...input, width: '100%', minHeight: 70, fontFamily: 'var(--fl-font-mono)', fontSize: 12, resize: 'vertical', boxSizing: 'border-box' }} value={body} onChange={(e) => setBody(e.target.value)} placeholder='요청 본문 — {"otp":"111111"} 또는 a=1&b=2' />}
      </div>
      <pre style={{ ...reqPre, maxHeight: 200, minHeight: 60, margin: 0 }}>{result ?? '응답이 여기에 표시됩니다.'}</pre>
    </div>
  )
}

// ---------- 스타일 ----------

const hdr: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px', borderBottom: '1px solid var(--fl-border)', background: 'var(--fl-surface)', flexWrap: 'wrap', flexShrink: 0 }
const leftNav: CSSProperties = { width: 'clamp(150px, 22vw, 268px)', flexShrink: 0, borderRight: '1px solid var(--fl-border)', background: 'var(--fl-surface)', padding: 10, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }
const navHead: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, fontWeight: 700, color: 'var(--fl-text)', padding: '4px 6px 6px' }
const navItem: CSSProperties = { display: 'flex', alignItems: 'center', gap: 7, width: '100%', padding: '7px 8px', border: '1px solid transparent', borderRadius: 'var(--fl-radius)', background: 'transparent', color: 'var(--fl-text)', cursor: 'pointer', textAlign: 'left', fontSize: 13 }
const navActive: CSSProperties = { background: 'var(--fl-surface-2)', border: '1px solid var(--fl-border)', color: 'var(--fl-text)', fontWeight: 650 }
const mchip: CSSProperties = { fontSize: 11, fontWeight: 800, fontFamily: 'var(--fl-font-mono)', minWidth: 40 }
const hitBadge: CSSProperties = { fontSize: 11, fontWeight: 700, padding: '1px 6px', borderRadius: 999, background: 'var(--fl-surface-2)', border: '1px solid var(--fl-border)', color: 'var(--fl-text-muted)', fontFamily: 'var(--fl-font-mono)' }
const divider: CSSProperties = { height: 1, background: 'var(--fl-border)', margin: '6px 0' }
const rightPane: CSSProperties = { flex: 1, minWidth: 0, overflowY: 'auto', padding: '14px 18px 24px', background: 'var(--fl-bg)' }
const trafficWrap: CSSProperties = { flexShrink: 0, borderTop: '1px solid var(--fl-border)', background: 'var(--fl-surface)', display: 'flex', flexDirection: 'column', minHeight: 0, transition: 'height .15s' }
const trafficBar: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, padding: '4px 10px', borderBottom: '1px solid var(--fl-border)', minHeight: 36, flexWrap: 'wrap' }
const toolsMenu: CSSProperties = { position: 'absolute', top: 40, right: 120, width: 240, background: 'var(--fl-surface)', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', boxShadow: 'var(--fl-shadow-lg)', padding: 5, zIndex: 100, display: 'grid', gap: 2 }
const toolItem: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '7px 10px', border: 'none', background: 'transparent', color: 'var(--fl-text)', fontSize: 13, cursor: 'pointer', textAlign: 'left', borderRadius: 6 }
const tile: CSSProperties = { display: 'grid', gap: 4, textAlign: 'left', padding: 14, border: '1px dashed var(--fl-border)', borderRadius: 'var(--fl-radius)', background: 'var(--fl-surface)', color: 'var(--fl-text)', cursor: 'pointer', fontSize: 13 }
const kbd: CSSProperties = { fontFamily: 'var(--fl-font-mono)', fontSize: 12, padding: '1px 6px', border: '1px solid var(--fl-border)', borderRadius: 6, background: 'var(--fl-surface-2)', marginRight: 6 }
const lbl: CSSProperties = { fontSize: 12, fontWeight: 700, marginBottom: 6 }
const metaMono: CSSProperties = { fontSize: 11, color: 'var(--fl-text-muted)', fontFamily: 'var(--fl-font-mono)' }
const reqPre: CSSProperties = { margin: 0, padding: '6px 8px', fontSize: 11, fontFamily: 'var(--fl-font-mono)', color: 'var(--fl-text)', background: 'var(--fl-surface-2)', borderRadius: 6, whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: 140, overflow: 'auto' }
const panel: CSSProperties = { padding: 18, border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius)', background: 'var(--fl-surface)' }
const h2: CSSProperties = { fontFamily: 'var(--fl-font-head)', fontSize: 16, margin: 0 }
const hint: CSSProperties = { fontSize: 12, color: 'var(--fl-text-muted)', marginTop: 6, lineHeight: 1.6 }
const code: CSSProperties = { fontFamily: 'var(--fl-font-mono)', fontSize: 11, background: 'var(--fl-surface-2)', padding: '1px 5px', borderRadius: 6 }
const input: CSSProperties = { padding: '7px 10px', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', background: 'var(--fl-surface)', color: 'var(--fl-text)', fontSize: 13 }
const primaryBtn: CSSProperties = { ...ui.primary }
const ghostBtn: CSSProperties = { ...ui.secondary }
const miniBtn: CSSProperties = { ...ui.mini }
const badge: CSSProperties = { padding: '3px 9px', borderRadius: 'var(--fl-radius-pill)', color: '#fff', fontSize: 11, fontWeight: 700 }
const legacyBanner: CSSProperties = { display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', marginBottom: 12, border: '1px solid color-mix(in srgb, var(--fl-put, #f5a623) 60%, var(--fl-border))', background: 'color-mix(in srgb, var(--fl-put, #f5a623) 10%, var(--fl-surface))', borderRadius: 'var(--fl-radius-sm)', color: 'var(--fl-text)' }

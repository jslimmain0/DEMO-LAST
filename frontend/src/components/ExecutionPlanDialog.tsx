import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { useWorkspace } from '../app/WorkspaceContext'
import { useAuth } from '../auth/AuthContext'
import { useEditorStore } from '../store/editorStore'
import { asGraphNode, toRF } from '../canvas/graphAdapter'
import { typeLabel } from '../canvas/nodeMeta'
import { topoOrder } from '../lib/runProgress'
import { computeReachInfo } from '../lib/reachable'
import { useEnvStore, useEnvironment } from '../lib/environments'
import type { FlowGraph, RunRequest } from '../api/types'
import { usesWorkflowContext } from '../lib/executionAgentSelection'
import { AgentBadge, nodeAgent, isBrowserRequest, usesOwnerResources } from './AgentSettings'
import { agentEnvironmentSource, destinationKey, resolveAgentEnvironment } from '../lib/agentEnvironments'
import { useAgentEnvironmentBindings } from '../lib/useAgentEnvironmentBindings'
import { Modal } from './Modal'
import { ActionButton } from './ActionButton'
import { ui } from '../design/ui'
import { AppIcon } from './AppIcon'
import { FRONTEND_MOCK } from '../lib/frontendMock'

export function ExecutionPlanDialog({ onClose, onRun, graph, quick = false }: { graph?: FlowGraph; quick?: boolean; onClose: () => void; onRun: (dependencies: RunRequest['agentDependencies'], environments: Record<string, string>) => void }) {
  const scope = useWorkspace()
  const { desktop } = useAuth()
  const environment = useEnvStore()
  const localEnvironments = useEnvStore('local')
  const environmentStore = useEnvironment()
  const environmentSource = environmentStore.origin ?? scope.current.origin
  const bindings = useAgentEnvironmentBindings()
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const preparation = useQuery({ queryKey: ['execution-environment-ready', scope.scopeKey, scope.remoteKey, environmentSource, environment.active], queryFn: async () => { await environmentStore.prepareForRun(); return true }, staleTime: 0, gcTime: 0, retry: false })
  const editorNodes = useEditorStore(s => s.nodes)
  const editorEdges = useEditorStore(s => s.edges)
  const snapshot = useMemo(() => graph ? toRF(graph) : undefined, [graph])
  const nodes = snapshot?.nodes ?? editorNodes
  const edges = snapshot?.edges ?? editorEdges
  const plan = useMemo(() => {
    const reach = computeReachInfo(nodes, edges)
    return topoOrder(nodes, edges).map(id => asGraphNode(nodes.find(n => n.id === id)!.data))
      .filter(n => !['start', 'end', 'note', 'group'].includes(n.type) && (!reach.hasStart || reach.reachable.has(n.id)))
  }, [nodes, edges])
  const identity = JSON.stringify([scope.scopeKey, scope.remoteKey, scope.resourceIdentity, environmentSource, environment.active, plan])
  const planIdentity = JSON.stringify([identity, bindings.bindings, environmentSource === 'local' && environment.active && localEnvironments.envs[environment.active]])
  const latestPlan = useRef(planIdentity)
  latestPlan.current = planIdentity
  const isAvailable = (n: typeof plan[number]) => {
    const agent = nodeAgent(n, scope.current.origin)
    return isBrowserRequest(n) || (agent === 'local' ? !!desktop || ['form', 'input'].includes(n.type) : scope.connected && !scope.remoteError)
  }
  const ownerResources = usesOwnerResources
  const resourceSpace = (n: typeof plan[number]) => n.type === 'transform' ? 'public' : ownerResources(n) ? scope.current.id : nodeAgent(n, scope.current.origin) === 'local' ? scope.workspaces.find(w => w.origin === 'local')?.id ?? 'local' : n.agentWorkspaceId ?? (scope.current.origin === 'server' ? scope.current.id : 'public')
  const environmentSelection = (n: typeof plan[number]) => n.type === 'transform' || ownerResources(n) ? { name: environment.active ?? '', source: n.type === 'transform' ? '중앙 플러그인 · 워크플로 환경' : usesWorkflowContext(n) ? '워크플로 환경에서 계산' : '워크플로 공간에서 값 조립' } : resolveAgentEnvironment(n, nodeAgent(n, scope.current.origin), resourceSpace(n), scope.current, environment.active, bindings.bindings)
  const environmentName = (n: typeof plan[number]) => environmentSelection(n).name
  const destinations = [...new Map(plan.filter(n => !isBrowserRequest(n) && ['http', 'tcp'].includes(n.type)).map(n => [destinationKey(nodeAgent(n, scope.current.origin), resourceSpace(n)), { agent: nodeAgent(n, scope.current.origin), workspaceId: resourceSpace(n) }])).entries()]
  const overrides = destinations.filter(([key]) => Object.hasOwn(bindings.bindings, key)).length
  const transfersPC = environmentSource === 'local' && !!environment.active &&
    (scope.current.origin === 'server' || plan.some(n => nodeAgent(n, scope.current.origin) === 'server'
        && agentEnvironmentSource(n, 'server', resourceSpace(n), environmentSource, bindings.bindings) === 'local'))
  const prepared = preparation.isSuccess && !preparation.isFetching && !preparation.isPaused
  const [consent, setConsent] = useState('')
  const needsConsent = prepared && bindings.ready && transfersPC && consent !== planIdentity
  const checks = plan.map(n => {
    const agent = ownerResources(n) ? scope.current.origin : nodeAgent(n, scope.current.origin)
    const workspaceId = ownerResources(n) ? scope.current.id : resourceSpace(n)
    const envName = environmentName(n)
    const envSource = agentEnvironmentSource(n, agent, workspaceId, environmentSource, bindings.bindings)
    const env = envSource === 'local' ? envName ? localEnvironments.envs[envName] : {} : undefined
    const enabled = prepared && bindings.ready && !needsConsent && isAvailable(n) && ['http', 'tcp', 'set', 'if', 'assert', 'transform', 'form', 'input'].includes(n.type)
    return { queryKey: ['agent-inspection', agent, agent === 'server' ? scope.remoteKey : 'pc', workspaceId, envName, envSource, env, scope.resourceIdentity, n], queryFn: () => scope.agentApi(agent, workspaceId).runsApi.inspectAgent(ownerResources(n) ? n : { ...n, executionAgent: agent }, envName, envSource, env, scope.resourceIdentity), enabled, retry: false, staleTime: 0 }
  })
  const inspections = useQueries({ queries: checks })
  const required = inspections.filter((_, i) => checks[i].enabled)
  const paused = preparation.isPaused || required.some(r => r.isPaused)
  const checking = preparation.isPending || preparation.isFetching || required.some(r => r.isPending || r.isFetching)
  const invalid = preparation.isError || required.some(r =>
    (!r.isPending && !r.isFetching && (r.isSuccess === false || r.data?.ready !== true)) || r.isError
  )
  const unavailable = plan.some(n => !isAvailable(n))
  const blocked = !prepared || needsConsent || !bindings.ready || !!bindings.error || saving || unavailable || paused || checking || invalid
  const dependencies = useMemo(() => {
    const result: NonNullable<RunRequest['agentDependencies']> = {}
    inspections.forEach((inspection, i) => {
      const hashes = inspection.data?.dependencyHashes
      if (inspection.isEnabled && hashes && Object.keys(hashes).length) result[plan[i].id] = hashes
    })
    return result
  }, [plan, inspections])
  const locations = [...new Set(plan.filter(n => !usesWorkflowContext(n)).map(n => isBrowserRequest(n) ? '브라우저' : nodeAgent(n, scope.current.origin) === 'local' ? '내 PC' : '서버'))]
  const sent = useRef(false)
  const [manual, setManual] = useState(!quick)
  const [expired, setExpired] = useState(false)
  const [deadline] = useState(() => Date.now() + 15_000)
  const [initialIdentity] = useState(identity)
  const actionNeeded = manual || expired || initialIdentity !== identity || needsConsent || invalid || paused || !!bindings.error || bindings.dirty || unavailable
  useEffect(() => {
    if (actionNeeded) { setManual(true); return }
    const cancel = (event: KeyboardEvent) => { if (event.key === 'Escape') { sent.current = true; onClose() } }
    window.addEventListener('keydown', cancel)
    const timer = setTimeout(() => setExpired(true), Math.max(0, deadline - Date.now()))
    return () => { window.removeEventListener('keydown', cancel); clearTimeout(timer) }
  }, [actionNeeded, deadline, onClose])
  useEffect(() => {
    if (actionNeeded || blocked || sent.current) return
    if (Date.now() >= deadline) { setExpired(true); return }
    sent.current = true
    onClose()
    onRun(dependencies, bindings.bindings)
  }, [actionNeeded, blocked, deadline, dependencies, bindings.bindings, onClose, onRun])
  if (!actionNeeded) return <div role="status" className="wk-check">실행 준비 중… <button type="button" onClick={() => { sent.current = true; onClose() }}>취소</button></div>
  if (needsConsent) return <Modal onClose={onClose} ariaLabel="환경 전송 확인" card={{ padding:24 }}>
    <h2>내 PC 환경을 서버에 보낼까요?</h2>
    <p>이번 실행의 설정 확인과 처리에 {environment.active} 환경의 변수를 사용합니다.</p>
    <p style={{overflowWrap:'anywhere'}}>{scope.resourceIdentity?.serverUrl}</p>
    <div className="wk-actions"><button className="wk-btn" onClick={onClose}>취소</button>
    <button className="wk-btn primary" onClick={() => { setConsent(planIdentity); setManual(false) }}>이번만 허용하고 실행</button></div>
  </Modal>
  return <Modal onClose={onClose} ariaLabel="실행 계획" width={880} card={{ padding: 22, overflowY: 'auto' }}>
    <header style={{ display: 'flex', gap: 12, alignItems: 'center' }}><strong style={{ fontSize: 18 }}>실행 계획</strong><button aria-label="실행 계획 닫기" title="닫기" onClick={onClose} style={{ ...ui.close, marginLeft: 'auto' }}><AppIcon name="close" size={16} /></button></header>
    {expired && <p role="alert">확인이 오래 걸려 자동 실행을 멈췄습니다. 준비가 끝나면 직접 실행하세요.</p>}
    <dl className="fl-execution-plan-summary" aria-label="실행 요약">
      <div><dt>워크플로 저장 위치</dt><dd>{scope.current.origin === 'local' ? '내 PC' : `서버 · ${scope.current.name}`}</dd></div>
      <div><dt>실행 위치</dt><dd>{locations.join(' · ') || '워크플로 내부 계산'}</dd></div>
      <div><dt>워크플로 환경</dt><dd>{environment.active ? `${environmentSource === 'local' ? '내 PC' : '서버'} · ${environment.active}` : '선택 안 함 · 공통 환경만'}</dd></div>
      <div><dt>공통 자원</dt><dd>서버 · 공용 시크릿·프로토콜·플러그인</dd></div>
    </dl>
    <p role="status" className={`fl-execution-plan-status${blocked ? ' is-pending' : ''}`}>{paused ? '연결이 끊겨 실행을 멈췄습니다. 연결을 확인하세요.' : checking ? '환경과 자원을 확인하고 있습니다…' : blocked ? '아래의 연결·환경 설정을 확인하세요.' : '실행 준비가 끝났습니다.'}</p>
    {destinations.length > 0 && <details className="fl-execution-plan-details" open={!!bindings.error || bindings.dirty || !!saveError}>
      <summary>위치별 환경 연결{overrides > 0 && ` · 별도 지정 ${overrides}곳`}{bindings.dirty && ' · 저장 필요'}</summary>
      <section aria-label="이 PC의 연결 설정" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, padding: '12px 0' }}><b style={{ width: '100%', fontSize: 12 }}>{environment.active || '공통 환경'} 단계 {bindings.persistent ? '· PC에 저장' : '· 현재 세션에서 사용'}</b>
      {destinations.map(([key, target]) => <DestinationEnvironment key={key} destination={key} target={target} bindings={bindings} />)}
      <button style={button} disabled={!bindings.ready || !bindings.dirty || saving} onClick={async () => { setSaving(true); setSaveError(''); try { await bindings.save() } catch (error) { setSaveError(isAxiosError(error) ? error.response?.data?.message ?? error.message : error instanceof Error ? error.message : '연결 설정 저장 실패') } finally { setSaving(false) } }}>{saving ? '저장 중…' : bindings.dirty ? '연결 설정 저장' : '연결 설정 저장됨'}</button>
    </section></details>}
      {bindings.error && <p role="alert">연결 설정을 불러오지 못했습니다. {bindings.error instanceof Error ? bindings.error.message : ''} <button style={button} onClick={() => void bindings.reload()}>다시 불러오기</button></p>}
      {saveError && <p role="alert" style={{ color: 'var(--fl-fail)' }}>{saveError} <button style={button} disabled={saving} onClick={async () => { if (bindings.dirty && !window.confirm('내 연결 선택을 취소하고 마지막으로 저장된 설정을 불러올까요?')) return; const result = await bindings.reload(true); if (result.isSuccess) setSaveError('') }}>저장된 설정 다시 불러오기</button></p>}
    <details className="fl-execution-plan-details" open={invalid || paused || unavailable}>
    <summary>노드별 실행 상세 · {plan.length}개{invalid ? ' · 확인 필요' : ''}</summary>
    <div className="fl-execution-plan-table" style={{ maxHeight: '45vh', overflow: 'auto' }}><table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 13, textAlign: 'left' }}>
      <thead><tr>{['순서·노드', '실행·수신 위치', '실행 공간', '환경·대상', '위치 간 전달', '준비 상태'].map(t => <th key={t} style={{ ...cell, color: 'var(--fl-text-muted)', fontWeight: 600 }}>{t}</th>)}</tr></thead>
      <tbody>{plan.map((n, i) => {
        const agent = isBrowserRequest(n) ? scope.current.origin : nodeAgent(n, scope.current.origin)
        const spaceId = resourceSpace(n)
        const resourceAgent = ownerResources(n) ? scope.current.origin : agent
        const space = scope.workspaces.find(w => w.origin === resourceAgent && w.id === spaceId)
        const selectedSource = agentEnvironmentSource(n, resourceAgent, spaceId, environmentSource, bindings.bindings)
        const available = isAvailable(n)
        const inspection = inspections[i]
        const issue = inspection.isError ? (isAxiosError(inspection.error) ? inspection.error.response?.data?.message ?? '자원 확인 실패' : inspection.error.message) : inspection.data?.issues?.join(' · ')
        const presentation = n.type === 'form' ? '브라우저 팝업 · 실행 시 주소 조립' : n.type === 'input' ? '사용자 입력 · 대상 주소 없음' : n.type === 'wait' ? '콜백 수신 대기' : n.type === 'switch' ? `저장된 선택 경로 · ${n.switchActive || '1'}` : undefined
        return <tr key={n.id}><td style={cell}><b>{i + 1}. {n.name || typeLabel(n.type)}</b><small style={{ display: 'block', marginTop: 4, color: 'var(--fl-text-muted)' }}>{typeLabel(n.type)}</small></td>
          <td style={cell}>{usesWorkflowContext(n) ? <span style={{ color: 'var(--fl-text-muted)' }}>—</span> : <AgentBadge agent={agent} label={isBrowserRequest(n) ? '브라우저 요청' : n.type === 'wait' ? `${agent === 'local' ? '내 PC' : '서버'} 수신` : undefined} />}</td>
          <td style={{ ...cell, minWidth: 140, maxWidth: 230, overflowWrap: 'anywhere' }}><b>{space?.name ?? (spaceId === 'public' ? '공용' : '접근 확인 필요')}</b><small style={{ display: 'block', marginTop: 4, color: 'var(--fl-text-muted)' }} title={spaceId}>{`${resourceAgent === 'local' ? '내 PC' : '서버'} · ${spaceId.slice(0, 8)}`}</small></td>
          <td style={{ ...cell, maxWidth: 250, overflowWrap: 'anywhere' }}>{n.type === 'input' ? '사용자 입력 · 대상 주소 없음' : `${selectedSource === 'local' ? '내 PC' : '서버'} · ${environmentName(n) || '공통 환경'}`}{n.type !== 'input' && <small style={{ display: 'block', marginTop: 4 }}>{environmentSelection(n).source}</small>}<small style={{ display: 'block', marginTop: 4 }}>{inspection.data?.targetDiagnostics?.resolvedTarget ?? (inspection.data?.targetDiagnostics?.source === 'upstream-binding' ? '상류 출력에 따라 실행 시 결정' : presentation ?? (['http', 'tcp'].includes(n.type) ? '대상 주소 구성 확인 필요' : '—'))}</small>{inspection.data?.targetDiagnostics?.warnings.map(warning => <small key={warning} style={{ display: 'block', marginTop: 4 }}>{warning}</small>)}</td>
          <td style={{ ...cell, maxWidth: 190, overflowWrap: 'anywhere' }}>{usesWorkflowContext(n) ? '흐름 내 출력' : n.agentOutputs == null ? '필요한 출력 키 자동 선택' : n.agentOutputs.length ? n.agentOutputs.join(', ') : '전달 없음'}</td>
          <td style={{ ...cell, maxWidth: 230, overflowWrap: 'anywhere', color: available && !issue ? 'var(--fl-ok)' : 'var(--fl-waiting)' }}>{!available ? agent === 'local' ? 'PC 앱 필요' : '서버 연결 필요' : inspection.isPaused ? '연결 대기 중' : inspection.isFetching ? '구성 확인 중…' : issue || (inspection.data?.ready ? isBrowserRequest(n) ? '브라우저 요청 구성 확인' : '구성 확인 완료' : presentation ?? '연결 준비')}</td></tr>
      })}</tbody>
    </table></div></details>
    <p style={{ fontSize: 12, color: 'var(--fl-text-muted)', lineHeight: 1.65 }}>{FRONTEND_MOCK ? '프론트 개발 모드입니다. 선택한 환경 출처와 서버 공통 자원을 확인하며, 실행 결과는 샘플입니다.' : '구성 확인은 실제 네트워크 접속 확인이 아닙니다. 시크릿·프로토콜·플러그인은 서버 공통 자원이며, 워크플로에는 선택한 출처의 환경만 적용합니다.'}</p>
    {preparation.isError && <p role="alert" style={{ color: 'var(--fl-fail)', fontSize: 12 }}>환경을 준비하지 못해 실행하지 않습니다. {preparation.error.message}</p>}
    {invalid && <button style={button} disabled={checking || paused} onClick={() => {
      if (preparation.isError) void preparation.refetch()
      else required.filter(r => !r.isSuccess || r.data?.ready !== true).forEach(r => void r.refetch())
    }}>환경·자원 다시 확인</button>}
    <footer className="fl-execution-plan-actions"><ActionButton disabled={saving} onClick={onClose}>취소</ActionButton><ActionButton variant="primary" disabled={blocked} onClick={async () => {
      if (blocked || sent.current) return
      sent.current = true
      const inspectedPlan = latestPlan.current
      setSaving(true); setSaveError('')
      try { const environments = await bindings.save(); if (!mounted.current) return; if (latestPlan.current !== inspectedPlan) throw new Error('실행 준비 중 공간·환경·노드 설정이 바뀌었습니다. 현재 계획을 다시 확인하세요.'); onClose(); onRun(dependencies, environments) }
      catch (error) { sent.current = false; setSaveError(isAxiosError(error) ? error.response?.data?.message ?? error.message : error instanceof Error ? error.message : '연결 설정을 저장하지 못했습니다. 다시 실행 버튼을 눌러 재시도하세요.') }
      finally { setSaving(false) }
    }}>{bindings.dirty ? '저장 후 실행' : '실행'}</ActionButton></footer>
  </Modal>
}
function DestinationEnvironment({ destination, target, bindings }: { destination: string; target: { agent: 'local' | 'server'; workspaceId: string }; bindings: ReturnType<typeof useAgentEnvironmentBindings> }) {
  const scope = useWorkspace()
  const environment = useEnvStore()
  const [search, setSearch] = useState('')
  const { agentApi } = scope
  const environmentWorkspace = target.agent === 'server' ? 'public' : target.workspaceId
  const api = useMemo(() => agentApi(target.agent, environmentWorkspace), [agentApi, target.agent, environmentWorkspace])
  const connected = target.agent === 'local' ? scope.desktop !== false : scope.connected && !scope.remoteError
  const query = useQuery({ queryKey: ['destination-environments', target.agent, target.agent === 'server' ? scope.remoteKey : 'pc', environmentWorkspace], queryFn: api.environmentsApi.list, enabled: connected, retry: false })
  const workflowSource = useEnvironment().origin ?? scope.current.origin
  const selected = Object.hasOwn(bindings.bindings, destination) ? bindings.bindings[destination] : undefined
  const options = connected && query.isSuccess ? query.data : []
  const name = scope.workspaces.find(w => w.origin === target.agent && w.id === target.workspaceId)?.name ?? (target.workspaceId === 'public' ? '공용' : target.workspaceId.slice(0, 8))
  return <label style={{ fontSize: 12, flex: '1 1 240px' }}>{target.agent === 'local' ? '내 PC' : '서버'} · {name}
    {options.length > 10 && <input type="search" aria-label={`${name} 환경 검색`} value={search} onChange={e => setSearch(e.target.value)} placeholder="환경 이름 검색" style={{ ...button, width: '100%', boxSizing: 'border-box', marginTop: 6 }} />}
    <select aria-label={`${name} 연결 환경`} disabled={!bindings.ready} value={selected === undefined ? '' : `override:${selected}`} onChange={e => bindings.update(destination, e.target.value === '' ? undefined : e.target.value.slice('override:'.length))} style={{ ...button, display: 'block', width: '100%', marginTop: 6 }}>
      <option value="">워크플로 환경 따르기 · {workflowSource === 'local' ? '내 PC' : '서버'} · {environment.active || '공통 환경'}</option>
      <option value="override:" disabled={!connected}>공통 환경만</option>
      {options.filter(env => env.name === selected || env.name.toLocaleLowerCase().includes(search.toLocaleLowerCase())).map(env => <option key={env.name} value={`override:${env.name}`}>{env.name}</option>)}
      {selected && !options.some(env => env.name === selected) && <option value={`override:${selected}`} disabled>{selected} · 존재 확인 필요</option>}
    </select>
    {!connected ? <span role="alert">{target.agent === 'local' ? '내 PC 실행에는 Windows 앱이 필요합니다.' : '서버 연결이 필요합니다.'}</span> : query.isError && <span role="alert">환경 목록을 읽지 못했습니다. <button style={button} onClick={() => void query.refetch()}>다시 확인</button></span>}
  </label>
}
const cell: CSSProperties = { padding: '12px 8px', borderBottom: '1px solid var(--fl-border)', verticalAlign: 'top' }
const button: CSSProperties = { padding: '8px 12px', border: '1px solid var(--fl-border)', borderRadius: 6, background: 'var(--fl-surface)', color: 'var(--fl-text)', font: 'inherit', fontSize: 13, cursor: 'pointer' }

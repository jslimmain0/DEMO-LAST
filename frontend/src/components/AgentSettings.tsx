import { useMemo, type CSSProperties } from 'react'
import type { GraphNode } from '../api/types'
import { useCentralApi, useWorkspace, type WorkspaceOrigin } from '../app/WorkspaceContext'
import { useAuth } from '../auth/AuthContext'
import { destinationOverride } from '../lib/agentEnvironments'
import { useEnvStore, useEnvironmentSource } from '../lib/environments'
import { executionAgentPatch, usesWorkflowContext } from '../lib/executionAgentSelection'
import type { useAgentEnvironmentBindings } from '../lib/useAgentEnvironmentBindings'
import { AppIcon } from './AppIcon'
import './execution-ui.css'
export const isBrowserRequest = (node: GraphNode) => node.type === 'http' && node.reqMode === 'client'
export const usesOwnerResources = (node: GraphNode) => isBrowserRequest(node) || usesWorkflowContext(node) || ['form', 'input', 'wait'].includes(node.type)

export function nodeAgent(node: GraphNode, owner: WorkspaceOrigin): WorkspaceOrigin {
  if (node.type === 'transform') return 'server'
  if (node.type === 'input' || node.type === 'form') return 'local'
  if (node.type === 'wait' || usesWorkflowContext(node)) return owner
  return node.executionAgent ?? owner
}
export function AgentBadge({ agent, label }: { agent: WorkspaceOrigin; label?: string }) {
  return <span className={`fl-agent-badge fl-agent-badge--${agent}`}><AppIcon name={agent === 'local' ? 'monitor' : 'server'} size={13} />{label ?? (agent === 'local' ? '내 PC' : '서버')}</span>
}
export function NodeAgentBadge({ node }: { node: GraphNode }) {
  const { current } = useWorkspace()
  if (!['http', 'tcp', 'transform', 'wait', 'form', 'input'].includes(node.type)) return null
  return <AgentBadge agent={nodeAgent(node, current.origin)} label={isBrowserRequest(node) ? '브라우저 요청' : node.type === 'wait' ? `${current.origin === 'local' ? '내 PC' : '서버'} 수신` : node.type === 'form' || node.type === 'input' ? '내 PC 화면' : undefined} />
}
function destinationWorkspace(scope: ReturnType<typeof useWorkspace>, agent: WorkspaceOrigin, node?: GraphNode | null) {
  if (agent === 'local') return scope.workspaces.find(w => w.origin === 'local')?.id ?? 'local'
  return node?.agentWorkspaceId ?? (scope.current.origin === 'server' ? scope.current.id : 'public')
}
export function useNodeResources(node?: GraphNode | null) {
  const scope = useWorkspace()
  const central = useCentralApi()
  const { desktop } = useAuth()
  const browser = !!node && isBrowserRequest(node)
  const ownerResources = !!node && usesOwnerResources(node)
  const agent = node && !ownerResources ? nodeAgent(node, scope.current.origin) : scope.current.origin
  const workspaceId = node?.type === 'transform' ? 'public' : ownerResources ? scope.current.id : destinationWorkspace(scope, agent, node)
  const { agentApi } = scope
  const api = useMemo(() => {
    const destination = agentApi(agent, workspaceId)
    return { ...destination, secretsApi: central.secretsApi, protocolsApi: central.protocolsApi, pluginsApi: central.pluginsApi, transformsApi: central.transformsApi, codecsApi: central.codecsApi }
  }, [agentApi, agent, workspaceId, central])
  return { agent, workspaceId, api, crossBoundary: agent !== scope.current.origin || workspaceId !== scope.current.id,
    key: ['agent-resources', 'central', scope.remoteKey, 'public'] as const,
    environmentKey: ['agent-environments', agent, agent === 'server' ? scope.remoteKey : 'pc', workspaceId] as const,
    available: ['tcp', 'transform'].includes(node?.type ?? '') ? scope.connected : browser || (agent === 'local' ? !!desktop : scope.connected) }
}

type SettingsProps = {
  node: GraphNode
  update: (patch: Partial<GraphNode>) => void
  disabled: boolean
  bindings: Pick<ReturnType<typeof useAgentEnvironmentBindings>, 'bindings' | 'ready' | 'error'>
}

function environmentText(source: WorkspaceOrigin, name: string | null) {
  return `${source === 'local' ? '내 PC' : '서버'} · ${name === '' ? '공통 환경만' : name ?? '공통 환경'}`
}

function NodeEnvironment({ node, update, disabled, bindings }: SettingsProps) {
  const scope = useWorkspace()
  const agent = nodeAgent(node, scope.current.origin)
  const { origin } = useEnvironmentSource()
  const { active } = useEnvStore()
  const inherited = destinationOverride({ ...node, agentEnvironment: undefined }, agent, destinationWorkspace(scope, agent, node), bindings.bindings)
  const explicit = node.agentEnvironment
  const pinned = explicit != null
  const fallback = inherited ? '연결 환경' : '워크플로 환경'
  const fallbackName = inherited ? environmentText(agent, inherited.name) : environmentText(origin, active)
  if (!pinned && !bindings.ready) return <p style={hint}>{bindings.error ? '환경 연결 확인 필요' : '환경 확인 중…'}</p>
  return <div style={{ ...hint, display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: '6px 10px', overflowWrap: 'anywhere' }}>
    <span>{pinned ? '노드 지정 환경' : fallback}</span>
    <strong style={{ color: 'var(--fl-text)' }}>{pinned ? environmentText(agent, explicit) : fallbackName}</strong>
    {pinned && <button type="button" disabled={disabled} onClick={() => update({ agentEnvironment: undefined })}
      style={{ ...field, margin: 0, gridColumn: '1 / -1', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
      {bindings.ready ? `${fallback} 사용 · ${fallbackName}` : '노드 환경 지정 해제'}
    </button>}
  </div>
}

export function AgentSettings({ node, update, disabled, bindings }: SettingsProps) {
  const scope = useWorkspace()
  const { desktop } = useAuth()
  const selectable = ['http', 'tcp'].includes(node.type)
  const agent = nodeAgent(node, scope.current.origin)
  const browser = isBrowserRequest(node)
  const legacyMock = !!node.agentMock && !browser
  const available = browser || (agent === 'local' ? !!desktop : scope.connected)
  const exceptions = [
    node.agentWorkspaceId ? `자원 공간 ${scope.workspaces.find(w => w.origin === 'server' && w.id === node.agentWorkspaceId)?.name ?? node.agentWorkspaceId}` : null,
    browser && node.agentEnvironment != null ? `환경 ${node.agentEnvironment || '공통 환경만'}` : null,
    node.agentOutputs != null ? `위치 간 출력 ${node.agentOutputs.length ? node.agentOutputs.join(', ') : '전달 안 함'}` : null,
  ].filter(Boolean)
  if (!selectable && !['wait', 'form', 'input'].includes(node.type)) return null
  return <section className="fl-agent-settings" aria-label="노드 실행 위치" style={{ border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius)', padding: 12, marginBottom: 16, background: 'var(--fl-surface-2)' }}>
    {!selectable && <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}><strong style={{ fontSize: 14 }}>{node.type === 'wait' ? '콜백을 받는 위치' : '실행 위치'}</strong><NodeAgentBadge node={node} /></div>}
    {!selectable ? <p style={hint}>{node.type === 'wait' ? `현재 공간의 ${agent === 'local' ? '내 PC' : '서버'} 에이전트가 콜백을 받습니다.` : '사용자의 PC 화면에서 입력하거나 폼을 엽니다.'}</p> : <>
      <label style={label}>실행 위치<select aria-label="실행 위치" value={browser ? 'browser' : agent} disabled={disabled || scope.loading || legacyMock} onChange={e => {
        const patch = executionAgentPatch(node, e.target.value as WorkspaceOrigin, scope.current.origin)
        if (patch) update(patch)
      }} style={field}>
        {browser && <option value="browser" disabled>기존 브라우저 직접 요청</option>}
        <option value="local">내 PC</option><option value="server">서버</option>
      </select></label>
      {browser ? <p style={hint}>기존 브라우저 직접 요청입니다.</p> : <NodeEnvironment node={node} update={update} disabled={disabled} bindings={bindings} />}
      <details style={hint}><summary style={{ cursor: 'pointer' }}>실행 위치 안내</summary><p style={hint}>{browser ? '내 PC 또는 서버를 선택하면 해당 위치에서 요청합니다.' : agent === 'local' ? 'localhost는 이 흐름을 실행하는 사람의 PC를 가리킵니다.' : 'localhost는 사내 서버를 가리킵니다.'}</p></details>
      {legacyMock && <p role="status" style={hint}>기존 Mock 연결이 있습니다. 주소 설정에서 ‘주소 직접 입력’으로 전환한 뒤 실행 위치를 바꾸세요.</p>}
      {!available && <p role="status" style={{ ...hint, color: 'var(--fl-waiting)' }}>{agent === 'local' ? 'PC 실행에는 FlowLink Windows 앱이 필요합니다.' : 'Windows 앱에서 서버에 로그인하세요.'}</p>}
      {exceptions.length > 0 && <p style={{ ...hint, overflowWrap: 'anywhere' }}>기존 예외 설정: {exceptions.join(' · ')}{browser && (node.agentWorkspaceId || node.agentEnvironment != null) ? ' · 자원 공간·환경 예외는 브라우저 요청에 적용되지 않습니다.' : ''}</p>}
    </>}
  </section>
}
const label: CSSProperties = { display: 'block', fontSize: 14, fontWeight: 600 }
const field: CSSProperties = { display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 5, minHeight: 36, padding: '8px 10px', background: 'var(--fl-surface)', color: 'var(--fl-text)', border: '1px solid var(--fl-border)', borderRadius: 6, font: 'inherit', fontSize: 13 }
const hint: CSSProperties = { fontSize: 12, lineHeight: 1.55, color: 'var(--fl-text-muted)', margin: '7px 0 0' }

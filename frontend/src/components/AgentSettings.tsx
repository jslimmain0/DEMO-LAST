import { useMemo } from 'react'
import type { GraphNode } from '../api/types'
import { useCentralApi, useWorkspace, type WorkspaceOrigin } from '../app/WorkspaceContext'
import { useAuth } from '../auth/AuthContext'
import { destinationOverride } from '../lib/agentEnvironments'
import { useEnvStore, useEnvironmentSource } from '../lib/environments'
import { executionAgentPatch, usesWorkflowContext } from '../lib/executionAgentSelection'
import type { useAgentEnvironmentBindings } from '../lib/useAgentEnvironmentBindings'
import { AppIcon } from './AppIcon'
import './execution-ui.css'
import './agent-settings.css'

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
  if (!pinned && !bindings.ready) return <span role="status" className={bindings.error ? 'fl-agent-warning' : undefined}>{bindings.error ? '환경 연결 확인 필요' : '환경 확인 중…'}</span>
  return <>
    <div className="fl-agent-environment">
      <span>{pinned ? '노드 지정 환경' : fallback}</span>
      <strong>{pinned ? environmentText(agent, explicit) : fallbackName}</strong>
    </div>
    {pinned && <button type="button" disabled={disabled} onClick={() => update({ agentEnvironment: undefined })}>
      {bindings.ready ? `${fallback} 사용 · ${fallbackName}` : '노드 환경 지정 해제'}
    </button>}
  </>
}

export function AgentSettings({ node, update, disabled, bindings }: SettingsProps) {
  const scope = useWorkspace()
  const { desktop } = useAuth()
  const selectable = ['http', 'tcp'].includes(node.type)
  const agent = nodeAgent(node, scope.current.origin)
  const browser = isBrowserRequest(node)
  const usesMock = !!node.agentMock && !browser
  const available = browser || (agent === 'local' ? !!desktop : scope.connected)
  const exceptions = [
    node.agentWorkspaceId ? `자원 공간 ${scope.workspaces.find(w => w.origin === 'server' && w.id === node.agentWorkspaceId)?.name ?? node.agentWorkspaceId}` : null,
    browser && node.agentEnvironment != null ? `환경 ${node.agentEnvironment || '공통 환경만'}` : null,
    node.agentOutputs != null ? `위치 간 출력 ${node.agentOutputs.length ? node.agentOutputs.join(', ') : '전달 안 함'}` : null,
  ].filter(Boolean)
  if (!selectable && !['wait', 'form', 'input'].includes(node.type)) return null
  return <section className="fl-agent-settings" aria-label="노드 실행 위치">
    {!selectable ? <div className="fl-agent-line">
      <strong>{node.type === 'wait' ? '콜백을 받는 위치' : '실행 위치'}</strong>
      <NodeAgentBadge node={node} />
    </div> : <>
      <div className="fl-agent-line">
        <label>실행 위치
          <select aria-label="실행 위치" value={browser ? 'browser' : agent} disabled={disabled || scope.loading || usesMock} onChange={e => {
            const patch = executionAgentPatch(node, e.target.value as WorkspaceOrigin, scope.current.origin)
            if (patch) update(patch)
          }}>
            {browser && <option value="browser" disabled>기존 브라우저 직접 요청</option>}
            <option value="local">내 PC</option><option value="server">서버</option>
          </select>
        </label>
        {!browser && <NodeEnvironment node={node} update={update} disabled={disabled} bindings={bindings} />}
      </div>
      <details>
        {/* React Flow의 캔버스 이동 단축키가 펼침 버튼의 스페이스 키를 가로채지 않게 한다. */}
        <summary className="nokey" aria-label="실행 위치 안내" title="실행 위치 안내">안내</summary>
        <p>{browser ? '내 PC 또는 서버를 선택하면 해당 위치에서 요청합니다.' : agent === 'local' ? 'localhost는 이 흐름을 실행하는 사람의 PC를 가리킵니다.' : 'localhost는 사내 서버를 가리킵니다.'}</p>
      </details>
      {usesMock && <p role="status">실행 위치를 바꾸려면 먼저 ‘주소 직접 입력’을 누르세요.</p>}
      {!available && <p role="status" className="fl-agent-warning">{agent === 'local' ? 'PC 실행에는 FlowLink Windows 앱이 필요합니다.' : 'Windows 앱에서 서버에 로그인하세요.'}</p>}
      {exceptions.length > 0 && <p>기존 예외 설정: {exceptions.join(' · ')}{browser && (node.agentWorkspaceId || node.agentEnvironment != null) ? ' · 자원 공간·환경 예외는 브라우저 요청에 적용되지 않습니다.' : ''}</p>}
    </>}
  </section>
}

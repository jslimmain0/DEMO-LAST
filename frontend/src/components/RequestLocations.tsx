import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { GraphNode } from '../api/types'
import { useWorkspace } from '../app/WorkspaceContext'
import { destinationOverride, destinationWorkspace } from '../lib/agentEnvironments'
import { useEnvironmentSource, useEnvStore } from '../lib/environments'
import { getReachInfoCached } from '../lib/reachable'
import { requestAgent, requestLabel, requestNames } from '../lib/requestLocations'
import { useAgentEnvironmentBindings } from '../lib/useAgentEnvironmentBindings'
import { useEditorStore } from '../store/editorStore'
import { AppIcon } from './AppIcon'
import { useAnchoredPopover } from './useAnchoredPopover'

/** 위치는 실시간 그래프로 판단한다. 저장된 요약이나 선택한 환경으로 추측하지 않는다. */
export function RequestLocations({ onSelect }: { onSelect: (id: string) => void }) {
  const { current } = useWorkspace()
  const label = useEditorStore(s => {
    const { reachable } = getReachInfoCached(s.nodes, s.edges)
    return requestLabel(s.nodes.flatMap(n => {
      const agent = reachable.has(n.id) && requestAgent(n.data as unknown as GraphNode, current.origin)
      return agent ? [agent] : []
    }))
  })
  return label ? <LocationMenu label={label} onSelect={onSelect} /> : null
}

function LocationMenu({ label, onSelect }: { label: string; onSelect: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const anchored = useAnchoredPopover(anchor, open, 356)
  const close = () => { setOpen(false); anchor.current?.focus({ preventScroll: true }) }
  useEffect(() => {
    if (open && anchored.ready) anchored.popupRef.current?.querySelector('button')?.focus({ preventScroll: true })
  }, [open, anchored.ready, anchored.popupRef])
  return <>
    <button ref={anchor} type="button" className="fl-action-button fl-request-trigger" aria-expanded={open} aria-haspopup="dialog"
      onClick={() => setOpen(o => !o)} title={'노드별 요청 위치 · ' + label}>
      <span className="fl-run-setting"><small>요청 위치</small><b>{label}</b></span><AppIcon name="chevronDown" size={14}/>
    </button>
    {open && createPortal(<>
      <div style={{ position: 'fixed', inset: 0, zIndex: 90 }} onClick={close} />
      <div role="dialog" aria-label="노드별 요청 위치" className="fl-request-menu" ref={anchored.popupRef} style={anchored.style}
        onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false) }}
        onKeyDown={e => {
          e.stopPropagation()
          if (e.key === 'Escape') { e.preventDefault(); close() }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const items = Array.from(e.currentTarget.querySelectorAll('button'))
            const i = items.indexOf(document.activeElement as HTMLButtonElement)
            items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
          }
        }}>
        <div className="fl-env-menu__context"><strong>노드별 요청 위치</strong><span>선택하면 노드 설정으로 이동</span></div>
        <LocationRows onSelect={id => { close(); onSelect(id) }}/>
      </div>
    </>, document.body)}
  </>
}

function LocationRows({ onSelect }: { onSelect: (id: string) => void }) {
  const scope = useWorkspace()
  const nodes = useEditorStore(s => s.nodes)
  const edges = useEditorStore(s => s.edges)
  const { reachable } = getReachInfoCached(nodes, edges)
  const { origin } = useEnvironmentSource()
  const { active } = useEnvStore()
  const bindings = useAgentEnvironmentBindings()
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const n of nodes) {
    if (!reachable.has(n.id) || !['http', 'tcp'].includes(String(n.data.type))) continue
    const name = String(n.data.name)
    if (seen.has(name)) duplicates.add(name)
    seen.add(name)
  }
  return nodes.map(n => {
    if (!reachable.has(n.id)) return null
    const node = n.data as unknown as GraphNode
    const agent = requestAgent(node, scope.current.origin)
    if (!agent) return null
    const override = agent === 'browser' ? undefined : destinationOverride(node, agent, destinationWorkspace(scope, agent, node), bindings.bindings)
    const env = override ? requestNames[agent] + ' · ' + (override.name || '공통') :
      agent !== 'browser' && !bindings.ready ? (bindings.error ? '연결 확인 필요' : '확인 중…') :
      requestNames[origin] + ' · ' + (active || '공통')
    return <button type="button" key={n.id} onClick={() => onSelect(n.id)}>
      <span><strong>{node.name || n.id}{node.name && duplicates.has(node.name) && ' · ' + n.id}</strong>
        <small>{override ? node.agentEnvironment != null ? '노드 지정' : '연결 설정' : '환경 변수'}　{env}</small></span>
      <b><AppIcon name={agent === 'server' ? 'server' : agent === 'local' ? 'monitor' : 'globe'} size={14}/>{requestNames[agent]}</b>
      <AppIcon name="chevronRight" size={13}/>
    </button>
  })
}

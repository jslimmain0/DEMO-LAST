import { StepButtons, StepHandle } from './StepButtons'
import { stopPortSelection } from './stepActions'
import { ConditionCaption } from './ConditionCaption'
import { Position } from '@xyflow/react'
import type { NodeProps } from '@xyflow/react'
import { useEditorStore } from '../store/editorStore'
import { asGraphNode } from './graphAdapter'
import { NODE_W } from './nodeMeta'
import { RunBadge } from './NodeCard'
import { NodeAgentBadge } from '../components/AgentSettings'
import { NodeTypeIcon } from '../components/AppIcon'
import './node-visuals.css'

// IF 분기 노드 — true/false 두 source 핸들. fromPort='true'|'false' 라운드트립.
export function BranchNode({ data, selected }: NodeProps) {
  const n = asGraphNode(data)
  const vertical = useEditorStore(s => s.layoutDirection === 'TB')
  const waitingId = useEditorStore((s) => s.waitingNodeId)
  const runState = useEditorStore((s) => s.runView?.nodeStates[n.id])
  const waiting = waitingId === n.id || runState === 'waiting'
  const running = runState === 'running'
  const borderColor = waiting ? 'var(--fl-waiting)' : running
    ? 'var(--fl-running)'
    : runState === 'failed'
      ? 'var(--fl-fail)'
      : selected
        ? 'var(--fl-cat-if)'
        : runState === 'success'
          ? 'var(--fl-ok)'
          : 'var(--fl-border)'
  return (
    <div
      onClick={stopPortSelection}
      className={`fl-editor-node${selected ? ' fl-editor-node--selected' : ''}${running ? ' fl-node-running' : ''}`}
      style={{
        width: NODE_W, // NodeCard 와 동일 고정 폭
        background: 'var(--fl-surface)',
        border: `1px solid ${borderColor}`,
        borderRadius: 'var(--fl-radius)',
        boxShadow: selected ? 'var(--fl-shadow-lg)' : 'var(--fl-shadow)',
        fontFamily: 'var(--fl-font-ui)',
        position: 'relative',
        opacity: runState === 'skipped' ? 0.55 : 1,
      }}
    >
      <StepHandle type="target" position={vertical ? Position.Top : Position.Left} style={{ borderColor: 'var(--fl-cat-if)' }} />

      <div className="fl-task-header">
        <NodeTypeIcon type="if" size={36} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="fl-task-title" title={n.name ?? 'IF 조건'}>{n.name ?? 'IF 조건'}</div>
          {waiting ? <div className="fl-task-subtitle">에이전트 작업 대기…</div>
            : <ConditionCaption expression={n.condition} fallback="조건 없음 · 항상 참"/>}
        </div>
        <RunBadge state={waiting ? 'waiting' : runState} waitingLabel="에이전트 작업 대기" />
      </div>
      <div className="fl-task-footer"><NodeAgentBadge node={n} /></div>

      {!vertical && <div style={{ position: 'absolute', right: -6, top: '34%', fontSize: 9, fontWeight: 700, color: 'var(--fl-ok)' }}>T</div>}
      {!vertical && <div style={{ position: 'absolute', right: -6, top: '64%', fontSize: 9, fontWeight: 700, color: 'var(--fl-fail)' }}>F</div>}
      <StepHandle id="true" type="source" position={vertical ? Position.Bottom : Position.Right} title="T · 조건이 참일 때" style={{ ...(vertical ? { left: '33%' } : { top: '38%' }), borderColor: 'var(--fl-ok)' }} />
      <StepHandle id="false" type="source" position={vertical ? Position.Bottom : Position.Right} title="F · 조건이 거짓일 때" style={{ ...(vertical ? { left: '67%' } : { top: '68%' }), borderColor: 'var(--fl-fail)' }} />
      <StepButtons node={n}/>
    </div>
  )
}

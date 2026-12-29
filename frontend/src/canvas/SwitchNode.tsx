import { stopPortSelection, useStepActions } from './stepActions'
import { StepButtons, StepHandle } from './StepButtons'
import { Position, useUpdateNodeInternals } from '@xyflow/react'
import type { NodeProps } from '@xyflow/react'
import { useEffect } from 'react'
import { useEditorStore } from '../store/editorStore'
import { asGraphNode } from './graphAdapter'
import { NODE_W, catColor } from './nodeMeta'
import { RunBadge } from './NodeCard'
import { NodeTypeIcon } from '../components/AppIcon'
import './node-visuals.css'

// 스위치 기본 트랙 — switchPorts 없이 저장된(손편집) 그래프 방어
const DEFAULT_PORTS = [{ id: '1', label: '1' }, { id: '2', label: '2' }]

/**
 * 경로 스위치(선로 전환기) — 조건 없이 사용자가 젖혀둔 트랙으로만 실행이 흐른다.
 * 트랙 행을 클릭하면 레버가 그 트랙으로 젖혀진다(switchActive). 엣지 fromPort=트랙 id.
 */
export function SwitchNode({ data, selected }: NodeProps) {
  const n = asGraphNode(data)
  const steps = useStepActions()
  const vertical = useEditorStore(s => s.layoutDirection === 'TB')
  const update = useEditorStore((s) => s.updateNodeData)
  const runState = useEditorStore((s) => s.runView?.nodeStates[n.id])
  const running = runState === 'running'
  const accent = catColor('switch')
  const ports = n.switchPorts?.length ? n.switchPorts : DEFAULT_PORTS
  const active = n.switchActive ?? ports[0].id
  // 트랙(핸들) 수가 바뀌면 RF 에 핸들 위치 재측정을 알린다 — 엣지 앵커가 옛 위치에 붙는 것 방지
  const updateNodeInternals = useUpdateNodeInternals()
  useEffect(() => {
    updateNodeInternals(n.id)
  }, [ports.length, n.id, vertical, updateNodeInternals])
  const borderColor = running
    ? 'var(--fl-running)'
    : runState === 'failed'
      ? 'var(--fl-fail)'
      : selected
        ? accent
        : runState === 'success'
          ? 'var(--fl-ok)'
          : 'var(--fl-border)'

  return (
    <div
      onClick={stopPortSelection}
      className={running ? 'fl-node-running' : undefined}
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
      <StepHandle type="target" position={vertical ? Position.Top : Position.Left} style={{ borderColor: accent }} />

      <div className="fl-task-header">
        <NodeTypeIcon type="switch" size={36} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="fl-task-title" title={n.name ?? '스위치'}>{n.name ?? '스위치'}</div>
          <div className="fl-task-subtitle">실행 경로 · {ports.find(p=>p.id===active)?.label || active}</div>
        </div>
        <RunBadge state={runState} />
      </div>

      <div role="radiogroup" aria-label="실행 경로" style={{ borderTop: '1px solid var(--fl-border)', padding: '4px 0' }}>
        {ports.map((p,i) => {
          const on = p.id === active
          return (
            <div
              key={p.id}
              className="nodrag nokey fl-switch-track"
              tabIndex={steps.enabled && on ? 0 : -1}
              aria-disabled={!steps.enabled}
              onKeyDown={e=>{
                if (!steps.enabled || e.currentTarget.closest('.fl-canvas[data-picking]') || e.target!==e.currentTarget) return
                const delta = e.key==='ArrowLeft' || e.key==='ArrowUp' ? -1 : e.key==='ArrowRight' || e.key==='ArrowDown' ? 1 : 0
                if (!delta && e.key!=='Enter' && e.key!==' ') return
                e.preventDefault()
                e.stopPropagation()
                const index=(i+delta+ports.length)%ports.length
                if (active!==ports[index].id) update(n.id,{switchActive:ports[index].id})
                const radio=e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role=radio]')[index]
                radio?.focus({preventScroll:true})
              }}
              role="radio"
              aria-checked={on}
              aria-label={`트랙 ${p.label || p.id}`}
              title={on ? '현재 실행 경로' : '이 경로로 실행'}
              onClick={(e) => {
                if (!steps.enabled || (e.target as Element).closest('.react-flow__handle') || e.currentTarget.closest('.fl-canvas[data-picking]')) return
                e.stopPropagation()
                if (!on) update(n.id, { switchActive: p.id })
              }}
              style={{
                position: 'relative',
                height: 26,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                // 오른쪽 여유 18px — 핸들(호버 시 16px 로 커짐)이 라벨 끝 글자를 덮지 않게
                padding: '0 18px 0 12px',
                cursor: steps.enabled ? 'pointer' : 'default',
              }}
            >
              {/* 선로 — 젖혀진 트랙은 진한 실선, 나머지는 흐린 점선. 라벨이 길어도 선로 토막은 남긴다 */}
              <span
                aria-hidden
                style={{
                  flex: 1,
                  minWidth: 14,
                  borderTop: on ? `2.5px solid ${accent}` : '2px dashed var(--fl-border)',
                  opacity: on ? 1 : 0.9,
                }}
              />
              <span
                title={p.label || p.id}
                style={{
                  flexShrink: 1,
                  minWidth: 0,
                  maxWidth: 150,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  fontSize: 11,
                  fontWeight: on ? 700 : 500,
                  fontFamily: 'var(--fl-font-mono)',
                  color: on ? accent : 'var(--fl-text-muted)',
                }}
              >
                {on ? '▶ ' : ''}{p.label || p.id}
              </span>
              {!vertical && <StepHandle
                id={p.id}
                type="source"
                position={Position.Right}
                style={{ top: '50%', borderColor: on ? accent : 'var(--fl-border)' }}
              />}
            </div>
          )
        })}
      </div>
      {vertical && ports.map((p, i) => <StepHandle key={p.id} id={p.id} type="source" position={Position.Bottom} title={p.label || p.id} style={{ left: `${100 * (i + 1) / (ports.length + 1)}%`, borderColor: p.id === active ? accent : 'var(--fl-border)' }} />)}
      <StepButtons node={n}/>
    </div>
  )
}

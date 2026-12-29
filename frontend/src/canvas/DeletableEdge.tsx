import { BaseEdge, EdgeLabelRenderer, getBezierPath } from '@xyflow/react'
import type { EdgeProps } from '@xyflow/react'
import { useShallow } from 'zustand/react/shallow'
import { wireDetour } from './wirePath'
import { sameWire } from './wireEdit'
import { useStepActions } from './stepActions'
import { edgeOption, atButton } from './stepTargets'
import { AppIcon } from '../components/AppIcon'
import { useEditorStore } from '../store/editorStore'

// 선의 +에서 단계를 넣는다. 삭제는 선택 시 또는 메뉴와 Delete에서만 노출한다.
// 분기(IF: T/F)·스위치(트랙) 엣지는 소스 끝에 포트 칩을 띄워 어느 갈래인지 표시 + 클릭으로 갈래 전환.
export function DeletableEdge(props: EdgeProps) {
  const { id, source, target, sourceHandleId, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, style, selected } = props
  const steps = useStepActions()
  const active = selected || (steps.menuPlace?.target.kind==='edge' && steps.menuPlace.target.edgeId===id)
  const removeEdge = useEditorStore((s) => s.removeEdge)
  const updateEdge = useEditorStore((s) => s.updateEdge)
  const sourceNode = useEditorStore((s) => s.nodes.find((n) => n.id === source))
  const detour = useEditorStore(useShallow(s => wireDetour(s.nodes,props)))
  const [edgePath, labelX, labelY] = detour ?? getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition })

  const vertical = sourcePosition==='bottom'
  const length = Math.abs(vertical ? targetY - sourceY : targetX - sourceX)
  const shift = Math.abs(vertical ? targetX - sourceX : targetY - sourceY)
  const srcType = (sourceNode?.data as { type?: string } | undefined)?.type
  const handle = sourceHandleId ?? 'out'
  const current = () => steps.enabled && useEditorStore.getState().edges.some(e =>
    sameWire(e,{id,source,target,sourceHandle:handle,targetHandle:props.targetHandleId}))
  const switchPorts = (sourceNode?.data as { switchPorts?: { id: string; label?: string }[] } | undefined)?.switchPorts ?? []
  let portLabel: string | null = null
  let portColor = 'var(--fl-text-muted)'
  let cycle: (() => void) | null = null
  // 같은 소스→타깃에 그 포트로 이미 다른 엣지가 있으면 전환은 dedup-삭제로 이 엣지를 잃게 되므로 그런 포트는 건너뛴다.
  const collides = (port: string) => useEditorStore.getState().edges.some((e) => e.id !== id && e.source === source && e.target === target && (e.sourceHandle ?? 'out') === port)
  if (srcType === 'if' && (handle === 'true' || handle === 'false')) {
    portLabel = handle === 'true' ? '참' : '거짓'
    portColor = handle === 'true' ? 'var(--fl-ok)' : 'var(--fl-fail)'
    cycle = () => {
      const next = handle === 'true' ? 'false' : 'true'
      if (collides(next)) return // 반대 갈래가 이미 같은 타깃에 연결됨 → 무시(엣지 유실 방지)
      updateEdge(id, { source, target, sourceHandle: next, targetHandle: null })
    }
  } else if (srcType === 'switch' && switchPorts.length > 0) {
    const p = switchPorts.find((x) => x.id === handle)
    portLabel = String(p?.label || handle)
    portColor = 'var(--fl-put)'
    cycle = () => {
      const i0 = switchPorts.findIndex((x) => x.id === handle)
      for (let k = 1; k < switchPorts.length; k++) {
        const cand = switchPorts[(i0 + k) % switchPorts.length]
        if (!collides(cand.id)) { updateEdge(id, { source, target, sourceHandle: cand.id, targetHandle: null }); return }
      }
      // 남은 트랙이 전부 같은 타깃에 이미 연결됨 → 무시
    }
  }

  // Keep the branch switch clear of both the reconnect grip and the insert button.
  const tight = !detour && length < (portLabel ? 106 : 50) && shift < 64
  const labelWidth = vertical
    ? Math.min(130, Math.floor(320 / (switchPorts.length + 1)) - 4)
    : Math.min(130, Math.max(25, length / 2 - 40))
  const labelOffset = srcType === 'if' && vertical ? (handle === 'true' ? -25 : 25) : 0
  return (
    <>
      {/* 실행 경과 표시(FlowCanvas)가 넘긴 strokeWidth 는 존중 — 지나간/진행 중 경로가 굵게 보인다 */}
      <BaseEdge id={id} path={edgePath} markerEnd={markerEnd} style={{ ...style, strokeWidth: active ? 2.5 : (style?.strokeWidth ?? 1.5) }} />
      <EdgeLabelRenderer>
        {portLabel && cycle && (
          <button
            type="button" className="fl-wire-label nodrag nopan nokey" disabled={!steps.enabled}
            onClick={(e) => { e.stopPropagation(); if (current()) cycle!() }}
            onContextMenu={e=>{ e.preventDefault(); e.stopPropagation(); steps.editWire(atButton(e.currentTarget),id) }}
            title={`${portLabel} — ${srcType === 'if' ? '참·거짓 전환' : '연결 경로 전환'}`}
            style={{
              position: 'absolute',
              transform: vertical
                ? `translate(-50%, 0) translate(${sourceX + labelOffset}px, ${sourceY + (labelOffset ? 12 : 22)}px)`
                : `translate(0, -50%) translate(${sourceX + 22}px, ${sourceY}px)`,
              pointerEvents: 'all',
              minWidth: 18,
              maxWidth: Math.max(22, labelWidth),
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              height: 18,
              padding: '0 6px',
              borderRadius: 'var(--fl-radius-pill)',
              border: `1px solid ${portColor}`,
              background: 'var(--fl-surface)',
              color: portColor,
              cursor: 'pointer',
              fontSize: 10.5,
              fontWeight: 700,
              lineHeight: '16px',
              boxShadow: 'var(--fl-shadow)',
              fontFamily: 'var(--fl-font-mono)',
            }}
          >
            {portLabel}
          </button>
        )}
        {steps.enabled && <div className="fl-wire-actions nodrag nopan nokey" data-tight={tight ? vertical ? 'y' : 'x' : undefined} data-selected={!!active} data-side={detour && vertical ? 'vertical' : undefined}
          onContextMenu={e=>{ e.preventDefault(); e.stopPropagation(); steps.editWire(atButton(e.currentTarget),id) }}
          style={{transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`}}>
          <button type="button" className="fl-insert-step" aria-label="사이에 단계 추가" title="사이에 단계 추가 · 연결 변경" aria-haspopup="dialog"
            data-edge={id} onClick={e=>{
              e.stopPropagation()
              const state = useEditorStore.getState()
              const edge = state.edges.find(item=>item.id===id)
              if (edge) steps.open(atButton(e.currentTarget),edgeOption(edge,state.nodes))
            }}>
            <AppIcon name="plus" size={15}/>
          </button>
          {selected && <button className="fl-cut-wire" type="button" aria-label="연결 삭제" title="연결 삭제"
            onClick={e=>{ e.stopPropagation(); if (current()) removeEdge(id) }}>
            <AppIcon name="close" size={14}/>
          </button>}
        </div>}
      </EdgeLabelRenderer>
    </>
  )
}

import { useShallow } from 'zustand/react/shallow'
import { useWorkspace } from '../app/WorkspaceContext'
import { Background, ControlButton, Controls, MiniMap, ReactFlow, SelectionMode, getViewportForBounds, useReactFlow, useStore, useUpdateNodeInternals } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { CSSProperties, DragEvent } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GraphNode, NodeType } from '../api/types'

import { toast } from '../components/toast'
import { AppIcon } from '../components/AppIcon'
import { useEditorStore } from '../store/editorStore'
import { presence } from '../lib/presence'
import { BranchNode } from './BranchNode'
import { DeletableEdge } from './DeletableEdge'
import { GroupNode } from './GroupNode'
import { useStepActions } from './stepActions'
import { canBypass } from './stepEdit'
import { PALETTE } from './nodeFactory'
import { useStepConnections } from './useStepConnections'
import { atButton, edgeOption, firstStepSource, isTask, wireTitle } from './stepTargets'
import { sameWire } from './wireEdit'
import { WireShortcut } from './WireShortcut'
import { useNodeTextPeek } from './useNodeTextPeek'
import { useMockNames } from './useMockNames'
import { hasStepOverlap, stepBounds, stepSize } from './arrangeSteps'
import { NodeCard } from './NodeCard'
import { NoteNode } from './NoteNode'
import { PresenceOverlay } from './PresenceOverlay'
import { SwitchNode } from './SwitchNode'
import { NODE_W, TERMINAL_W, catColor } from './nodeMeta'
import { revealNodeViewport } from './revealNode'
import { insertedPath, insertionArea, insertionViewport, scheduleStepReveal } from './insertViewport'
import { canChangeExecutionAgent, type ExecutionAgent } from '../lib/executionAgentSelection'
import { asGraphNode } from './graphAdapter'
import './node-visuals.css'
import { ui } from '../design/ui'

const nodeTypes = { flnode: NodeCard, branch: BranchNode, switch: SwitchNode, note: NoteNode, annogroup: GroupNode }
const edgeTypes = { deletable: DeletableEdge }
const canvasAriaLabels = {
  'controls.ariaLabel': '캔버스 보기',
  'edge.a11yDescription.default': '연결선',
  'controls.zoomIn.ariaLabel': '확대',
  'controls.zoomOut.ariaLabel': '축소',
  'controls.fitView.ariaLabel': '전체 흐름 맞춤',
  'controls.interactive.ariaLabel': '캔버스 편집 잠금 전환',
  'minimap.ariaLabel': '워크플로 미니맵',
}
const connectionLineStyle: CSSProperties = { stroke: 'var(--fl-primary)', strokeWidth: 2 }
const alignBtn: CSSProperties = { ...ui.icon, width: 26, height: 26, justifyContent: 'center' }
// 배경 도트(gap 22)와 같은 간격으로 스냅 — 노드가 그리드에 딱딱 맞게 배치된다
const GRID = 22
const snap = (v: number) => Math.round(v / GRID) * GRID

// 확대·축소 중에는 배율 표시만 다시 그린다. 카드의 저장 좌표와 크기는 그대로 둔다.
function CanvasZoom({ reset }: { reset: () => void }) {
  const percent = useStore(state => Math.round(state.transform[2] * 100))
  const compact = useStore(state => state.width < 365)
  const label = '현재 배율 ' + percent + '% · 100%로 보기'
  return <ControlButton className="fl-canvas-zoom" onClick={reset} aria-label={label} title={label}
    data-compact={compact} data-scale={percent < 70 ? 'far' : percent < 90 ? 'mid' : 'near'}>
    <span>{percent}%</span>
  </ControlButton>
}

/**
 * 캔버스를 만지면 입력 포커스·텍스트 선택을 회수한다.
 * React Flow 가 mousedown 기본 동작을 막아 blur/선택 해제가 안 일어나므로,
 * 피커가 닫히며 토큰 입력에 복원된 포커스("입력 중" 가드)나 로그에서 드래그한 텍스트 선택
 * (getSelection 가드)이 남아 Ctrl+C/V 단축키가 조용히 죽던 버그의 근본 수정.
 * (새로고침하면 되던 이유 = 포커스/선택이 리셋되기 때문)
 */
function reclaimCanvasFocus() {
  const ae = document.activeElement as HTMLElement | null
  if (ae && ae !== document.body && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable)) {
    ae.blur()
  }
  const sel = window.getSelection()
  if (sel && !sel.isCollapsed) sel.removeAllRanges()
}

export function FlowCanvas({ onArrange, onExpandProps, inactive = false, layoutTick=0, canvasLocked=false, onLockChange }: { onArrange?: () => void; onLockChange?: (locked:boolean)=>void; onExpandProps?: () => void; inactive?: boolean; layoutTick?:number; canvasLocked?: boolean } = {}) {
  const scope = useWorkspace()

  const nodes = useEditorStore((s) => s.nodes)
  useMockNames(nodes, scope, !inactive)
  const layoutDirection = useEditorStore(s => s.layoutDirection)
  const updateNodeInternals = useUpdateNodeInternals()
  useEffect(() => { updateNodeInternals(useEditorStore.getState().nodes.map(n => n.id)) }, [layoutDirection, updateNodeInternals])
  const edges = useEditorStore((s) => s.edges)
  const waitingNodeId = useEditorStore((s) => s.waitingNodeId)
  const runView = useEditorStore((s) => s.runView)
  const steps = useStepActions()
  // 카드 위치나 선택만 바뀐 경우 연결선 전체를 다시 만들지 않는다.
  const wireNames = useEditorStore(useShallow(state=>{
    const index = new Map(state.nodes.map(n=>[n.id,n]))
    return state.edges.map(e=>wireTitle(e,index.get(e.source),index.get(e.target)))
  }))
  // 실행 경과 표시 — 지나간 엣지는 색으로, 진행 중인 엣지는 움직이는 점선으로.
  // (콜백 대기 노드 유입 엣지 애니메이션은 runView 가 없어도 waitingNodeId 폴백으로 유지)
  const displayEdges = useMemo(() => {
    return edges.map((edge,i) => {
      const e = { ...edge, ariaLabel: steps.enabled ? wireNames[i]+' · Enter로 연결 변경' : wireNames[i] }
      const st = runView?.edgeStates[e.id]
      if (st === 'active') return { ...e, animated: true, style: { ...e.style, stroke: 'var(--fl-running)', strokeWidth: 2 } }
      if (st === 'done') return { ...e, style: { ...e.style, stroke: 'var(--fl-ok)', strokeWidth: 2 } }
      if (st === 'fail') return { ...e, style: { ...e.style, stroke: 'var(--fl-fail)', strokeWidth: 2 } }
      if (waitingNodeId && e.target === waitingNodeId) return { ...e, animated: true }
      return e
    })
  }, [edges, wireNames, steps.enabled, runView, waitingNodeId])
  const onNodesChange = useEditorStore((s) => s.onNodesChange)
  const onEdgesChange = useEditorStore((s) => s.onEdgesChange)
  const onConnect = useEditorStore((s) => s.onConnect)
  const selectNode = useEditorStore((s) => s.selectNode)
  const overlapping = useMemo(() => steps.enabled && hasStepOverlap(nodes), [nodes, steps.enabled])
  const deleteNode = useEditorStore((s) => s.deleteNode)
  const duplicateSelection = useEditorStore((s) => s.duplicateSelection)
  const copySelection = useEditorStore(s => s.copySelection)
  const deleteSelection = useEditorStore(s => s.deleteSelection)
  const setSelectionCollapsed = useEditorStore(s => s.setSelectionCollapsed)
  const updateEdge = useEditorStore((s) => s.updateEdge)
  const alignNodes = useEditorStore((s) => s.alignNodes)
  const distributeNodes = useEditorStore((s) => s.distributeNodes)
  const selectedCount = useEditorStore((s) => s.nodes.reduce((a, n) => a + (n.selected ? 1 : 0), 0))
  const setSelectionAgent = useEditorStore(s => s.setSelectionAgent)
  const agentSelectableCount = nodes.filter(n => n.selected && canChangeExecutionAgent(asGraphNode(n.data))).length
  const selectedAgents = nodes.filter(n => n.selected && canChangeExecutionAgent(asGraphNode(n.data)))
  const localCount = selectedAgents.filter(n => n.data.reqMode === 'client' || (n.data.executionAgent ?? scope.current.origin) === 'local').length
  const serverCount = agentSelectableCount - localCount
  const changeSelectedAgent = (agent: ExecutionAgent) => {
    const count = setSelectionAgent(agent, scope.current.origin)
    toast(count ? `${count}개 노드의 실행 위치를 ${agent === 'local' ? '내 PC' : '서버'}로 변경했습니다.` : '선택한 노드가 이미 해당 실행 위치로 설정되어 있습니다.', 'ok')
  }
  const flowId = useEditorStore((s) => s.flowId)
  const wsReadOnly = useEditorStore((s) => s.readOnly) // 워크스페이스 VIEWER — 우클릭 실행 숨김
  const focusTick = useEditorStore((s) => s.focusTick)
  const { screenToFlowPosition, fitBounds, zoomTo, setCenter, getZoom, getViewport, setViewport } = useReactFlow()
  const canvasRef = useRef<HTMLDivElement>(null)
  const connections = useStepConnections(canvasRef)
  useNodeTextPeek(canvasRef, !inactive && !connections.connecting)
  const selectedEdges = steps.enabled && !connections.connecting && !selectedCount ? edges.filter(e=>e.selected) : []
  const selectedWire = selectedEdges.length === 1 ? selectedEdges[0] : null
  const pendingReveal = useRef<(() => void) | null>(null)
  const cancelPendingReveal = useCallback(()=>pendingReveal.current?.(),[])
  const manualZoom = useRef(false)
  const [compactMinimap, setCompactMinimap] = useState(false)
  useEffect(() => {
    if (inactive) return
    const canvas = canvasRef.current
    if (!canvas) return
    let width = canvas.clientWidth, height = canvas.clientHeight
    setCompactMinimap(width <= 600)
    let frame = 0
    const observer = new ResizeObserver(() => {
      const nextWidth = canvas.clientWidth
      if (nextWidth === width && canvas.clientHeight === height) return
      width = nextWidth; height = canvas.clientHeight
      setCompactMinimap(width <= 600)
      cancelAnimationFrame(frame)
      // The insertion reveal will use the final panel dimensions.
      if (pendingReveal.current!==null) return
      frame = requestAnimationFrame(() => {
        if (pendingReveal.current!==null) return
        const { selectedId: selected, nodes, edges } = useEditorStore.getState()
        const empty = firstStepSource(nodes,edges)
        if (empty && nodes.length===1) {
          void setViewport(getViewportForBounds({...empty.position,width:TERMINAL_W,height:width<=495 ? 235 : 190},
            width,height,0.5,1,0.14),{duration:0})
          return
        }
        if (!selected) return
        const scale=getZoom()
        if (!manualZoom.current && nodes.length<=5 && scale>=0.68 && scale<=1.01 && nodes.every(n=>!['group','note'].includes(String(n.data.type)))) {
          const next = getViewportForBounds(stepBounds(nodes), width, Math.max(120, height - 52), 0.1, 1, 0.10)
          if (next.zoom>=0.69) { void setViewport(next,{duration:0}); return }
        }
        const element = canvas.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(selected)}"]`)
        if (!element) return
        const outer = canvas.getBoundingClientRect(), node = element.getBoundingClientRect()
        const overlay = canvas.querySelector<HTMLElement>('.react-flow__minimap') ?? canvas.querySelector<HTMLElement>('.react-flow__controls')
        const safeHeight = Math.max(0, outer.height - (overlay ? overlay.getBoundingClientRect().height + 24 : 0))
        const all = Array.from(canvas.querySelectorAll<HTMLElement>('.react-flow__node')).map(el => el.getBoundingClientRect())
        const left = Math.min(...all.map(r => r.left)), top = Math.min(...all.map(r => r.top))
        const right = Math.max(...all.map(r => r.right)), bottom = Math.max(...all.map(r => r.bottom))
        const bounds = { x: left - outer.left, y: top - outer.top, width: right - left, height: bottom - top }
        const target = bounds.width <= outer.width - 48 && bounds.height <= safeHeight - 48 ? bounds : { x: node.left - outer.left, y: node.top - outer.top, width: node.width, height: node.height }
        const type = nodes.find(n => n.id === selected)?.data.type
        const viewport = revealNodeViewport(target, { width: outer.width, height: safeHeight }, getViewport(), type !== 'note' && type !== 'group')
        if (viewport) void setViewport(viewport, { duration: 0 })
      })
    })
    observer.observe(canvas)
    return () => { observer.disconnect(); cancelAnimationFrame(frame) }
  }, [inactive, getViewport, setViewport, getZoom])
  // 노드 바로가기 — focusNode 신호가 오면 그 노드를 화면 중앙으로(줌 유지, 최소 1)
  useEffect(() => {
    if (focusTick === 0) return
    const { focusId, nodes: ns } = useEditorStore.getState()
    const n = focusId ? ns.find((x) => x.id === focusId) : null
    if (!n) return
    const w = n.measured?.width ?? (n.data.type === 'start' || n.data.type === 'end' ? TERMINAL_W : NODE_W)
    const h = n.measured?.height ?? 80
    setCenter(n.position.x + w / 2, n.position.y + h / 2, { zoom: Math.max(1, getZoom()), duration: 320 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTick])
  // QoL: 미니맵/그리드 표시 토글(localStorage), 노드 우클릭 컨텍스트 메뉴
  // 작은 흐름에서는 끝 노드와 연결선이 가려지지 않게 두되 직접 켠 설정은 기억한다.
  const [mapChoice, setMapChoice] = useState(() => localStorage.getItem('fl:canvas:minimap'))
  const showMinimap = mapChoice == null ? nodes.length > 7 : mapChoice === '1'
  const [showGrid, setShowGrid] = useState(() => localStorage.getItem('fl:canvas:grid') !== '0')
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; nodeId: string; nodeType: string } | null>(null)
  const openFree = (x:number,y:number) => {
    if (steps.enabled) steps.open({x,y},{target:{kind:'free',position:screenToFlowPosition({x,y})},title:'따로 놓기'})
  }
  useEffect(()=>{
    if (!steps.enabled) { setCtxMenu(null); return }
    const onKey = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null
      if (event.defaultPrevented || event.isComposing || el?.closest('input, textarea, select, [contenteditable=true], [role=dialog], .fl-env-menu')) return
      if (event.key === 'Escape') { setCtxMenu(null); return }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.code === 'KeyK' || event.key === 'k')) {
        const rect = canvasRef.current?.getBoundingClientRect()
        if (!rect) return
        event.preventDefault()
        steps.open({x:rect.left + rect.width/2 - 110, y:rect.top + Math.max(12,rect.height/2 - 188)})
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown',onKey)
  },[steps])
  const toggleMinimap = () => {
    const next = showMinimap ? '0' : '1'
    localStorage.setItem('fl:canvas:minimap', next)
    setMapChoice(next)
  }
  const toggleGrid = () => setShowGrid((v) => { localStorage.setItem('fl:canvas:grid', v ? '0' : '1'); return !v })
  const SINGLE_OK = new Set(['http', 'set', 'if', 'switch', 'assert', 'transform', 'tcp'])

  // 정적 fitView prop 은 노드 로드 전(빈 store)에 맞춰져 노드가 좌하단에 몰리는 버그가 있고,
  // fitView 는 측정 완료된 노드만 bounds 에 넣어 초기 로드 시 일부만 맞춘다. 그래서 노드 위치로
  // bounds 를 직접 계산해 fitBounds 로 맞춘다(측정에 비의존 — 로드 즉시 전체 그래프가 정확히 잡힌다).
  const didFit = useRef<string | null>(null)
  const lastLayout = useRef(layoutTick)
  const fitCount = useRef(nodes.length)
  const reducedMotion = useRef(false)
  useEffect(() => {
    reducedMotion.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  }, [])
  useEffect(() => {
    // 페이지에서 단계 추가 또는 자동 정렬 시 다시 맞춘다. 일반 탭 전환은 마지막 확대와 위치를 유지한다.
    const countChanged = fitCount.current !== nodes.length
    const addedOnPage = countChanged && (inactive || nodes.length <= 1)
    fitCount.current = nodes.length
    const arranged = lastLayout.current !== layoutTick
    lastLayout.current = layoutTick
    if (nodes.length === 0 || (didFit.current === flowId && !addedOnPage && !arranged)) return
    manualZoom.current = false
    didFit.current = flowId // 플로우 전환 시(이전 노드 잔여 → 새 노드)마다 정확히 1회
    const first = firstStepSource(nodes,useEditorStore.getState().edges)
    const rect = stepBounds(nodes, first)
    const canvas = canvasRef.current
    if (canvas) void setViewport(getViewportForBounds(rect, canvas.clientWidth, canvas.clientHeight, 0.1, 1, 0.22), { duration: reducedMotion.current || first ? 0 : 220 })
  }, [nodes, flowId, setViewport, inactive,layoutTick])
  // 선택(없으면 전체) 영역을 화면에 꽉 채움 — 큰 서브그래프를 한눈에
  const fitToSelection = useCallback(() => {
    manualZoom.current = false
    const all = useEditorStore.getState().nodes
    const sel = all.filter((n) => n.selected)
    const target = sel.length ? sel : all
    if (!target.length) return
    fitBounds(stepBounds(target), { padding: 0.2, duration: reducedMotion.current ? 0 : 220 })
  }, [fitBounds])
  // Reveal the added step after the inspector and node have been measured. Preserve manual zoom for long flows.
  useEffect(()=>{
    if (inactive || canvasLocked || wsReadOnly) return
    const canvas = canvasRef.current
    if (!canvas) return
    const unsub = useEditorStore.subscribe((state,previous)=>{
      if (state.flowId !== previous.flowId || state.nodes === previous.nodes) return
      const connecting = state.edges.length > previous.edges.length
      if (!connecting && state.nodes.length === previous.nodes.length) return
      // A new path can push the end below the fold, even with no node selected.
      const target = connecting && state.nodes.length === previous.nodes.length ? state.edges.at(-1)?.target : undefined
      const movedEnd = target && state.nodes.find(n => n.id === target && n.data.type === 'end' &&
        n.position !== previous.nodes.find(p => p.id === target)?.position)
      const path = insertedPath(state,previous)
      const id = path?.id ?? (movedEnd ? target : state.selectedId)
      if (!id) return
      const newToGraph = !previous.nodes.some(n => n.id === id)
      const joined = connecting && !previous.edges.some(e => e.source === id || e.target === id)
      if (!newToGraph && !joined && !movedEnd) return
      const reveal = () => {
        const live = useEditorStore.getState()
        if (live.flowId!==state.flowId || live.selectedId!==state.selectedId) return
        const all = live.nodes
        const n = all.find(node=>node.id===id)
        if (!n) return
        const {width,height}=stepSize(n)
        const w=canvas.clientWidth, h=canvas.clientHeight
        if (w<=0 || h<=0) return
        if (path) {
          const route = insertedPath(live,previous)
          if (!route || route.source!==path.source || route.target!==path.target) return
          const drawer = canvas.closest('.fl-editor-stage')?.querySelector('.fl-editor-property-drawer')
          const exposed = drawer ? drawer.getBoundingClientRect().left-canvas.getBoundingClientRect().left : undefined
          const minimap = canvas.querySelector('.react-flow__minimap')?.getBoundingClientRect().height
          const area = insertionArea(w,h,exposed,minimap)
          const viewport = insertionViewport(all,path,area,getViewport(),live.layoutDirection==='TB',manualZoom.current)
          if (viewport) void setViewport(viewport,{duration:0})
          return
        }
        const zoom=Math.min(1,getZoom())
        if (all.length <= 5 && zoom >= (movedEnd ? 0.69 : 0.85) && all.every(node => !['group', 'note'].includes(String(node.data.type)))) {
          const fitted = getViewportForBounds(stepBounds(all), w, Math.max(120, h - 52), 0.1, 1, 0.10)
          if (fitted.zoom >= 0.69) {
            void setViewport(fitted, { duration: 0 })
            return
          }
        }
        const view=getViewport()
        const box={x:n.position.x*view.zoom+view.x,y:n.position.y*view.zoom+view.y,width:width*view.zoom,height:(height+58)*view.zoom}
        const viewport=revealNodeViewport(box,{width:w,height:Math.max(100,h-52)},view,true)
        if (viewport) void setViewport(viewport,{duration:0})
      }
      scheduleStepReveal(canvas,pendingReveal,reveal,!!path)
    })
    return ()=>{unsub(); cancelPendingReveal()}
  },[inactive,canvasLocked,wsReadOnly,getViewport,getZoom,setViewport,cancelPendingReveal])

  const onDrop = (e:DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (!steps.enabled) return
    const at={x:e.clientX,y:e.clientY}
    const point=screenToFlowPosition(at)
    const position={x:snap(point.x),y:snap(point.y)}
    const template = e.dataTransfer.getData('application/flowlink-template')
    let item: GraphNode | NodeType = e.dataTransfer.getData('application/flowlink-node') as NodeType
    if (template) {
      try { item=JSON.parse(template) } catch { return }
    }
    if (!item) return
    const type=typeof item === 'string' ? item : item.type
    if (!PALETTE.some(p=>p.type===type)) return
    const element=e.target as Element
    const id=element.closest<HTMLElement>('[data-edge]')?.dataset.edge || element.closest('.react-flow__edge')?.querySelector('.react-flow__edge-path')?.id
    const edge=edges.find(e=>e.id===id)
    if (edge && isTask(type)) { steps.open(at,edgeOption(edge,nodes),item); return }
    const start=firstStepSource(nodes,edges)
    if (start && isTask(type) && !e.shiftKey) {
      steps.open(at,{target:{kind:'first',source:start.id},title:'첫 단계'},item)
      return
    }
    steps.open(at,{target:{kind:'free',position},title:'따로 놓기'},item)
  }

  return (
    <div
      ref={canvasRef}
      role="application"
      aria-label="워크플로 캔버스"
      className={connections.connecting ? 'fl-canvas connecting' : 'fl-canvas'}
      data-picking={connections.clickPort?.type}
      style={{ width: '100%', height: '100%', position: 'relative' }}
      onKeyDown={e=>{
        if (!steps.enabled || e.key!=='Enter' || e.nativeEvent.isComposing) return
        const el = e.target as Element
        const edgeId = el.closest('.react-flow__edge')?.getAttribute('data-id')
        if (!edgeId) return
        e.preventDefault()
        steps.editWire(atButton(el), edgeId)
      }}
      onClickCapture={e=>{
        if (!connections.clickPort || (e.target as Element).closest('.react-flow__handle')) return
        const id = (e.target as Element).closest<HTMLElement>('.react-flow__node')?.dataset.id
        // 연결 중에는 카드 안의 경로·페이지 버튼을 눌러도 해당 카드를 연결한다.
        if (id && connections.attachClicked(id)) { e.preventDefault(); e.stopPropagation() }
      }}
      onDrop={onDrop}
      onDragOver={(e) => {
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      }}
      onPointerMove={(e) => {
        // presence — 내 커서를 flow 좌표로 다른 참여자에게(쓰로틀은 presence 가)
        const p = screenToFlowPosition({ x: e.clientX, y: e.clientY })
        presence.sendCursor(p.x, p.y)
      }}
      onPointerLeave={() => presence.hideCursor()}
    >
      {steps.enabled && !connections.connecting && <WireShortcut canvas={canvasRef}/>}
      {selectedWire && <button type="button" className="fl-pick-note fl-selected-wire" aria-label="연결 변경"
        onClick={e=>steps.editWire(atButton(e.currentTarget),selectedWire.id)}>
        <AppIcon name="arrows" size={16}/>연결 변경<span>{edgeOption(selectedWire,nodes).title}</span>
      </button>}
      {!selectedWire && steps.enabled && !nodes.some(n=>n.data.type==='start') &&
        <button className="fl-add-start" type="button" onClick={e=>{
          const {left,bottom}=e.currentTarget.getBoundingClientRect()
          steps.open({x:left,y:bottom},{target:{kind:'free'},title:'시작 추가'},'start')
        }}><AppIcon name="plus" size={16}/>시작 추가</button>}
      {!selectedWire && overlapping && onArrange && !connections.connecting && !connections.clickPort && selectedCount < 2 &&
        nodes.some(n => n.data.type === 'start') &&
        <button type="button" className="fl-add-start fl-fix-overlap" onClick={onArrange} title="전체 흐름을 정렬합니다. Ctrl+Z로 되돌릴 수 있습니다.">
          <AppIcon name="flow" size={15}/>겹친 노드 정렬
        </button>}
      {connections.clickPort && <button type="button" className="fl-pick-note" onClick={connections.cancel}>
        {connections.clickPort.type==='source' ? '이어질 노드를 선택하세요' : '앞 노드를 선택하세요'}<span>취소 · Esc</span>
      </button>}
      {selectedCount >= 2 && (
        <div className="fl-selection-toolbar nodrag nopan" role="toolbar" aria-label="선택 노드 퀵 메뉴" onPointerDown={e => e.stopPropagation()}>
          <span className="fl-selection-count">{selectedCount}개 선택</span>
          {agentSelectableCount > 0 && <div className="fl-selection-agent" role="group" aria-label="실행 위치 일괄 변경">
            <span title="HTTP · TCP 호출 노드에 적용">호출 위치 · {agentSelectableCount}개</span>
            <button aria-pressed={agentSelectableCount > 0 && localCount === agentSelectableCount} title="선택 노드를 내 PC에서 실행" disabled={!steps.enabled || scope.loading || !agentSelectableCount} onClick={() => changeSelectedAgent('local')}>내 PC · {localCount}</button>
            <button aria-pressed={agentSelectableCount > 0 && serverCount === agentSelectableCount} title="선택 노드를 서버에서 실행" disabled={!steps.enabled || scope.loading || !agentSelectableCount} onClick={() => changeSelectedAgent('server')}>서버 · {serverCount}</button>
          </div>}
          <div className="fl-selection-actions" role="group" aria-label="선택 노드 작업">
            <button title="다른 워크플로에도 Ctrl+V로 붙여넣기" onClick={() => { const n = copySelection(); toast(n ? `${n}개 노드 복사됨 — Ctrl+V로 붙여넣기` : '노드를 복사하지 못했습니다.', n ? 'ok' : 'error') }}>복사</button>
            <button disabled={!steps.enabled} title="연결과 바인딩을 함께 복제 (Ctrl+D)" onClick={() => { const n = duplicateSelection(); if (n) toast(`${n}개 노드 복제됨`, 'ok') }}>복제</button>
            <button disabled={!steps.enabled} onClick={() => setSelectionCollapsed(true)}>접기</button>
            <button disabled={!steps.enabled} onClick={() => setSelectionCollapsed(false)}>펼치기</button>
            <button onClick={fitToSelection}>화면 맞춤</button>
            <button className="fl-selection-delete" disabled={!steps.enabled} title="선택 노드와 연결 삭제 · Ctrl+Z로 되돌리기" onClick={() => { const n = deleteSelection(); if (n) toast(`${n}개 노드 삭제됨 — Ctrl+Z로 되돌리기`, 'ok') }}>삭제</button>
            <button title="Esc" onClick={() => selectNode(null)}>선택 해제</button>
          </div>
          <div className="fl-selection-align" role="group" aria-label="선택 노드 정렬">
          {([['left', '⇤', '왼쪽'], ['centerX', '⇔', '가로 가운데'], ['right', '⇥', '오른쪽'], ['top', '⤒', '위'], ['centerY', '⇕', '세로 가운데'], ['bottom', '⤓', '아래']] as const).map(([k, ic, t]) => (
            <button key={k} disabled={!steps.enabled} onClick={() => alignNodes(k)} title={`${t} 정렬`} aria-label={`${t} 정렬`} style={alignBtn}>{ic}</button>
          ))}
          {selectedCount >= 3 && <span style={{ width: 1, height: 16, background: 'var(--fl-border)', margin: '0 2px' }} />}
          {selectedCount >= 3 && <button disabled={!steps.enabled} onClick={() => distributeNodes('x')} title="가로 균등 분배" style={alignBtn}>↔</button>}
          {selectedCount >= 3 && <button disabled={!steps.enabled} onClick={() => distributeNodes('y')} title="세로 균등 분배" style={alignBtn}>↕</button>}
          </div>
          {agentSelectableCount > 0 && agentSelectableCount < selectedCount && <span className="fl-selection-hint">호출 위치 변경은 HTTP·TCP 노드에만 적용</span>}
        </div>
      )}
      <ReactFlow
        ariaLabelConfig={canvasAriaLabels}
        nodes={nodes}
        edges={displayEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onReconnect={(oldEdge, newConn) => {
          if (steps.enabled && useEditorStore.getState().edges.some(edge=>sameWire(edge,oldEdge))) updateEdge(oldEdge.id,newConn)
        }}
        onEdgeClick={reclaimCanvasFocus}
        onEdgeContextMenu={(e,edge)=>{
          e.preventDefault()
          connections.cancel()
          steps.editWire({x:e.clientX,y:e.clientY},edge.id)
        }}
        {...connections.handlers}
        nodesConnectable={!wsReadOnly && !canvasLocked}
        connectOnClick={steps.enabled}
        nodesDraggable={!wsReadOnly && !canvasLocked}
        edgesReconnectable={!wsReadOnly && steps.enabled}
        onBeforeDelete={async ({nodes:removed,edges:links})=>{
          if (steps.enabled && !document.querySelector('[role="dialog"][aria-modal="true"]')) useEditorStore.getState().removeElements(removed.map(n=>n.id),links.map(e=>e.id))
          return false
        }}
        zoomOnDoubleClick={false}
        connectionRadius={45}
        connectionLineStyle={connectionLineStyle}
        snapToGrid
        snapGrid={[GRID, GRID]}
        selectionOnDrag={false}
        selectionKeyCode="Shift"
        selectionMode={SelectionMode.Partial}
        panOnDrag={[0, 1]}
        multiSelectionKeyCode={['Control', 'Meta', 'Shift']}
        disableKeyboardA11y
        onNodeClick={(event,n)=>{
          if ((event.target as Element).closest('.react-flow__handle')) return
          if (connections.attachClicked(n.id)) return
          reclaimCanvasFocus()
          if (!event.ctrlKey && !event.metaKey && !event.shiftKey) selectNode(n.id)
        }}
        onPaneClick={() => { reclaimCanvasFocus(); selectNode(null); setCtxMenu(null); connections.cancel(); steps.close() }}
        onNodeDragStart={() => reclaimCanvasFocus()}
        onNodeContextMenu={(e, n) => { e.preventDefault(); if (!n.selected) selectNode(n.id); setCtxMenu({ x: e.clientX, y: e.clientY, nodeId: n.id, nodeType: (n.data as { type?: string }).type ?? '' }) }}
        onSelectionContextMenu={(e, selected) => { e.preventDefault(); const n = selected[0]; if (n) setCtxMenu({ x: e.clientX, y: e.clientY, nodeId: n.id, nodeType: String(n.data.type ?? '') }) }}
        onPaneContextMenu={(e) => { e.preventDefault(); openFree((e as MouseEvent).clientX, (e as MouseEvent).clientY) }}
        onDoubleClick={(e) => { if ((e.target as HTMLElement)?.classList?.contains('react-flow__pane')) openFree(e.clientX, e.clientY) }}
        // 우클릭으로 속성 패널이 열리면 자동으로 화면을 맞춘다. 사용자가 이동한 경우에만 메뉴를 닫는다.
        onMoveStart={event => {
          if (!event) return
          cancelPendingReveal()
          if (event.type==='wheel' || ('touches' in event && event.touches.length>1)) manualZoom.current = true
          setCtxMenu(null)
        }}
        deleteKeyCode={!steps.enabled || inactive ? null : ['Delete', 'Backspace']}
        proOptions={{ hideAttribution: true }}
      >
        {showGrid && <Background gap={24} color="var(--fl-canvas-grid)" />}
        {showMinimap && nodes.length > 4 && !connections.connecting && (
          <MiniMap
            style={compactMinimap ? { width: 106, height: 72 } : { width: 146, height: 96 }}
            pannable
            zoomable
            nodeColor={(n) => catColor((n.data as { cat?: string }).cat)}
            nodeStrokeColor="var(--fl-border)"
            maskColor="color-mix(in srgb, var(--fl-bg) 72%, transparent)"
            bgColor="var(--fl-surface)"
          />
        )}
        <Controls className="fl-horizontal-controls" showInteractive={false}
          onZoomIn={()=>{manualZoom.current=true}} onZoomOut={()=>{manualZoom.current=true}} onFitView={()=>{manualZoom.current=false}}>
          {!wsReadOnly && onLockChange && <ControlButton
            className="fl-canvas-lock" aria-pressed={canvasLocked} aria-label={canvasAriaLabels['controls.interactive.ariaLabel']}
            title={canvasLocked ? '이 화면의 캔버스 잠금 해제' : '내 화면에서만 노드와 연결 편집 잠금'}
            onClick={() => { connections.cancel(); onLockChange(!canvasLocked) }}>
            <AppIcon name="lock" size={13}/><span>{canvasLocked ? '잠금 해제' : '캔버스 잠금'}</span>
          </ControlButton>}
          <CanvasZoom reset={() => { manualZoom.current=true; void zoomTo(1, { duration: reducedMotion.current ? 0 : 200 }) }}/>
          <ControlButton onClick={fitToSelection} title="선택 영역 맞춤 (없으면 전체)" aria-label="선택 영역 맞춤"><AppIcon name="expand" size={15} /></ControlButton>
          {nodes.length > 4 && <ControlButton onClick={toggleMinimap} title={showMinimap ? '미니맵 숨기기' : '미니맵 보기'} aria-label="미니맵 토글" aria-pressed={showMinimap}><AppIcon name="monitor" size={15} /></ControlButton>}
          <ControlButton onClick={toggleGrid} title={showGrid ? '그리드 숨기기' : '그리드 보기'} aria-label="그리드 토글"><AppIcon name="grid" size={15} /></ControlButton>
        </Controls>
        <PresenceOverlay />
      </ReactFlow>
      {ctxMenu && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 40 }} onClick={() => setCtxMenu(null)} onContextMenu={(e) => { e.preventDefault(); setCtxMenu(null) }} />
          <div style={{ position: 'fixed', left: Math.min(ctxMenu.x, window.innerWidth - 180), top: Math.min(ctxMenu.y, window.innerHeight - 218), zIndex: 41, background: 'var(--fl-surface)', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', boxShadow: 'var(--fl-shadow-lg)', minWidth: 160, padding: 4 }}>
            {selectedCount <= 1 && SINGLE_OK.has(ctxMenu.nodeType) && steps.enabled && (
              <button style={ctxItem} onClick={() => { useEditorStore.getState().focusNode(ctxMenu.nodeId); onExpandProps?.(); setCtxMenu(null) }}>이 노드 테스트 설정</button>
            )}
            {selectedCount<=1 && steps.enabled && ctxMenu.nodeType!=='note' && ctxMenu.nodeType!=='group' &&
              <button style={ctxItem} onClick={()=>{setCtxMenu(null); steps.open({x:ctxMenu.x,y:ctxMenu.y})}}>단계 추가</button>}
            {selectedCount<=1 && steps.enabled && canBypass(nodes,edges,ctxMenu.nodeId) &&
              <button style={ctxItem} onClick={()=>{useEditorStore.getState().bypassNode(ctxMenu.nodeId);setCtxMenu(null)}}>이 단계만 삭제하고 잇기</button>}
            <button disabled={!steps.enabled} style={ctxItem} onClick={() => { duplicateSelection(); setCtxMenu(null) }}>⧉ {selectedCount > 1 ? `선택 ${selectedCount}개 복제` : '복제'} (Ctrl+D)</button>
            <button disabled={!steps.enabled} style={{ ...ctxItem, color: 'var(--fl-fail)' }} onClick={() => { if (selectedCount > 1) deleteSelection(); else deleteNode(ctxMenu.nodeId); setCtxMenu(null) }}>× {selectedCount > 1 ? `선택 ${selectedCount}개 삭제` : '삭제'} (Delete)</button>
          </div>
        </>
      )}
    </div>
  )
}

const ctxItem: CSSProperties = { display: 'block', width: '100%', textAlign: 'left', padding: '7px 10px', border: 'none', background: 'transparent', color: 'var(--fl-text)', cursor: 'pointer', fontSize: 12.5, borderRadius: 6 }

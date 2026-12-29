import { applyEdgeChanges, applyNodeChanges } from '@xyflow/react'
import type { Connection, Edge, EdgeChange, Node, NodeChange } from '@xyflow/react'
import { create } from 'zustand'
import type { FlowGraph, GraphNode, NodeType, PaletteGroup } from '../api/types'
import { asGraphNode, fromRF, rfExtras, rfNodeType, toRF } from '../canvas/graphAdapter'
import { makeNode } from '../canvas/nodeFactory'
import { placeLinkedEnd } from '../canvas/stepPlacement'
import { arrangeSteps } from '../canvas/arrangeSteps'
import { bypassStep, canLink, createCanvasNode, deselectEdges, newLink, prepareStep, selectOnly, stepPorts, type StepTarget } from '../canvas/stepEdit'
import { isTextEdit, isTextReplay } from '../lib/textHistory'
import { restoreNodeData } from './restoreNodeData'
import { newId } from '../lib/ids'
import type { RunView } from '../lib/runProgress'
import { executionAgentPatch, type ExecutionAgent } from '../lib/executionAgentSelection'

// D2: 고빈도 캔버스 상태(nodes/edges/selection)는 zustand 단일 진실원. react-query 서버상태와 분리.
interface EditorState {
  flowId: string | null
  savedVersion: number | null
  flowName: string
  nodes: Node[]
  edges: Edge[]
  layoutDirection?: 'TB' | 'LR'
  selectedId: string | null
  newNodeFocusId: string | null
  clearNewNodeFocus: (id: string) => void
  // 노드 바로가기 신호 — focusNode 로 증가. FlowCanvas 가 구독해 focusId 노드로 setCenter.
  focusTick: number
  focusId: string | null
  dirty: boolean
  /** 자동 배치한 시작점만 있는 빈 초안은 저장 대상이지만 떠날 때 버릴 편집 내용은 없다. */
  isUntouchedSeed: () => boolean
  palette: PaletteGroup[]
  // 워크스페이스 롤 읽기전용(VIEWER) — Editor 가 합성해 주입, 속성패널/캔버스 메뉴가 구독(전역 usePermissions 보완)
  readOnly: boolean
  // 실행 중 콜백을 기다리는 wait 노드(캔버스 펄스·유입 엣지 애니메이션용). 실행 상태라 dirty 와 무관.
  waitingNodeId: string | null
  // 실행 경과 표시(노드 상태·엣지 진행 애니메이션) — 폴링된 ExecutionDetail 로 계산. dirty 와 무관.
  runView: RunView | null
  // 실행취소/다시실행 스택(캔버스 스냅샷) — Ctrl+Z / Ctrl+Shift+Z
  past: Snapshot[]
  future: Snapshot[]

  setReadOnly: (v: boolean) => void
  loadGraph: (flowId: string, name: string, graph: FlowGraph, savedVersion: number) => void
  importGraph: (graph: FlowGraph) => void
  // 공동 편집 — 원격 참여자의 그래프 스냅샷을 적용(로컬 선택 하이라이트는 보존, 히스토리 미적재)
  applyRemoteGraph: (nodes: Node[], edges: Edge[], layoutDirection?: 'TB' | 'LR') => void
  getGraph: () => FlowGraph
  onNodesChange: (changes: NodeChange[]) => void
  onEdgesChange: (changes: EdgeChange[]) => void
  onConnect: (conn: Connection) => void
  removeEdge: (id: string) => void
  removeElements: (nodeIds: string[], edgeIds: string[]) => void
  bypassNode: (id: string) => boolean
  insertStep: (node: NodeType | GraphNode, target: StepTarget, onwardPort?: string) => string | null
  insertExistingStep: (id: string, target: StepTarget, onwardPort?: string) => boolean
  addNode: (type: NodeType, pos: { x: number; y: number }) => string
  addNodeFromTemplate: (template: GraphNode, pos: { x: number; y: number }) => string
  updateNodeData: (id: string, patch: Partial<GraphNode>) => void
  setSelectionAgent: (agent: ExecutionAgent, owner: ExecutionAgent) => number
  toggleNodeCollapse: (id: string) => void
  setAllCollapsed: (collapsed: boolean) => void
  selectNode: (id: string | null) => void
  // 노드로 이동(바로가기) — 선택 + 캔버스 센터링 신호(FlowCanvas 가 focusTick 을 구독해 setCenter)
  focusNode: (id: string) => void
  deleteNode: (id: string) => void
  setName: (name: string) => void
  markSaved: (savedVersion: number) => void
  selectedNode: () => GraphNode | null
  addPaletteGroup: (group: PaletteGroup) => void
  removePaletteGroup: (groupId: string) => void
  removePaletteItem: (groupId: string, itemId: string) => void
  setWaitingNode: (id: string | null) => void
  setRunView: (view: RunView | null) => void
  // 노드 복사/붙여넣기 — localStorage 클립보드라 A 워크플로 → B 워크플로 붙여넣기도 된다
  copySelection: () => number
  pasteClipboard: () => number
  duplicateSelection: () => number
  deleteSelection: () => number
  setSelectionCollapsed: (collapsed: boolean) => number
  autoLayout: () => void
  // 엣지 재연결(리라우트) — 끝점을 다른 노드/핸들로 옮김. sourceHandle(분기 포트) 승계.
  updateEdge: (oldEdgeId: string, conn: Connection) => void
  // 선택 노드 그리드 단위 이동(방향키)
  nudgeSelection: (dx: number, dy: number) => void
  selectAll: () => void
  // 선택 노드 정렬/분배
  alignNodes: (edge: 'left' | 'right' | 'top' | 'bottom' | 'centerX' | 'centerY') => void
  distributeNodes: (axis: 'x' | 'y') => void
  undo: () => void
  redo: () => void
}

type Snapshot = Pick<EditorState, 'nodes' | 'edges' | 'layoutDirection' | 'selectedId'>
  & Partial<Pick<EditorState, 'flowName' | 'palette'>>

function graphOf({ nodes, edges, layoutDirection, flowName, palette }: Pick<EditorState,
  'nodes' | 'edges' | 'layoutDirection' | 'flowName' | 'palette'>): FlowGraph {
  return { ...fromRF(nodes, edges, flowName), ...(layoutDirection ? { layoutDirection } : {}), palette, resourceWorkspaceId: 'public' }
}

// 노드 클립보드(localStorage) — 워크플로 간 이동/새로고침에도 유지된다.
const CLIP_KEY = 'fl:node-clipboard'

interface NodeClipboard {
  nodes: GraphNode[]
  edges: Array<{ from: string; to: string; fromPort?: string }>
}

/** 복사된 그룹 안의 토큰({{ key@구노드 }})/바인딩이 붙여넣은 새 id 를 가리키도록 재매핑. */
function remapNodeRefs(node: GraphNode, idMap: Map<string, string>): GraphNode {
  let s = JSON.stringify(node)
  for (const [oldId, newId] of idMap) {
    // 토큰 sourceId (@old / @req:old) — 뒤가 "}}" 로 닫힐 때만
    s = s.replace(new RegExp(`(@(?:req:)?)${oldId}(?=\\s*\\}\\})`, 'g'), `$1${newId}`)
    // 구조적 바인딩(bound.sourceId)
    s = s.replaceAll(`"sourceId":"${oldId}"`, `"sourceId":"${newId}"`)
  }
  return JSON.parse(s) as GraphNode
}

export const useEditorStore = create<EditorState>()((set, get) => {
  // --- 실행취소(undo/redo) 히스토리 — 캔버스(nodes/edges) 스냅샷. 갱신이 전부 불변식이라 얕은 참조로 안전 ---
  const HISTORY_MAX = 100
  // Compare only data that would actually be saved. Selection and measured card sizes do not create versions.
  let savedGraph: string | undefined
  let initialSeed: string | undefined
  const changedAfter = (snapshot: Snapshot) => !savedGraph || JSON.stringify(graphOf({ ...get(), ...snapshot })) !== savedGraph
  let dragInProgress = false // 드래그는 시작 시 1회만 스냅샷(중간 이동은 흘려보냄 → undo 는 드래그 전 위치로)
  // Pair each canvas snapshot with the result of that command. Text edits do not push
  // snapshots or discard redo. Dropping a snapshot also releases its result.
  const results = new WeakMap<Snapshot, Node[]>()
  const restore = (entry: Snapshot) => {
    const after = results.get(entry)
    if (!after) return entry
    return { ...entry, nodes: restoreNodeData(entry.nodes, after, get().nodes) }
  }
  const snapshot = (change: Partial<Snapshot> = {}): Snapshot => {
    const { nodes, edges, layoutDirection, flowName, palette, selectedId } = get()
    // 가져오기처럼 이름·팔레트까지 교체한 작업만 되돌린다. 단계 이력이 이후의 이름 수정을 덮지 않게 한다.
    const entry = { nodes, edges, layoutDirection, selectedId,
      ...('flowName' in change ? { flowName } : {}),
      ...('palette' in change ? { palette } : {}),
    }
    // Imports replace the entire graph, even if IDs happen to match.
    if (!('flowName' in change)) results.set(entry, change.nodes ?? nodes)
    return entry
  }
  // 노드·연결·선택과 이력을 한 번에 적용해 협업이나 자동 저장에 중간 상태가 노출되지 않게 한다.
  const history = (change?: Partial<Snapshot>) => {
    return { past: [...get().past.slice(-(HISTORY_MAX - 1)), snapshot(change)], future: [] }
  }
  const commit = (patch: Partial<EditorState>) => {
    if (get().readOnly) return
    set({ ...history(patch), ...patch, dirty: true })
  }
  const add = (input: NodeType | GraphNode, position: Node['position']) => {
    const { nodes, edges, readOnly } = get()
    if (readOnly) return ''
    const node = createCanvasNode(input, nodes, position)
    if (!node) return ''
    commit({ ...selectOnly([...nodes, node], edges, node.id), newNodeFocusId: input === 'http' || input === 'input' ? node.id : null })
    return node.id
  }
  const remove = (nodes: Node[], edges: Edge[]) => {
    const current = get().selectedId
    const selectedId = nodes.some(n => n.id === current) ? current : nodes.find(n => n.selected)?.id ?? null
    commit({ nodes, edges, selectedId, newNodeFocusId: selectedId === get().newNodeFocusId ? selectedId : null })
  }

  return {
  flowId: null,
  savedVersion: null,
  flowName: '',
  nodes: [],
  edges: [],
  selectedId: null,
  newNodeFocusId: null,
  clearNewNodeFocus: (id) => {
    if (get().newNodeFocusId === id) set({ newNodeFocusId: null })
  },
  focusTick: 0,
  focusId: null,
  dirty: false,
  isUntouchedSeed: () => initialSeed !== undefined && get().nodes.length === 1 &&
    JSON.stringify(graphOf(get())) === initialSeed,
  palette: [],
  readOnly: false,
  waitingNodeId: null,
  runView: null,
  past: [],
  future: [],

  loadGraph: (flowId, name, graph, savedVersion) => {
    const { nodes, edges } = toRF(graph)
    dragInProgress = false
    // 빈(새) 플로우면 START 노드를 하나 자동 배치 — 실행은 START 에서 시작하므로 시작점을 미리 준다.
    const seeded = nodes.length === 0
    if (seeded) {
      const dn = makeNode('start', 60, 160)
      nodes.push({ id: dn.id, type: rfNodeType(dn.type), position: { x: 60, y: 160 }, data: dn as unknown as Record<string, unknown>, ...rfExtras(dn.type) })
    }
    const layoutDirection = graph.layoutDirection ?? (seeded ? 'TB' : undefined)
    const loaded = { flowName: name, nodes, edges, layoutDirection, palette: graph.palette ?? [] }
    savedGraph = seeded ? undefined : JSON.stringify(graphOf(loaded))
    initialSeed = seeded ? JSON.stringify(graphOf(loaded)) : undefined
    set({ ...loaded, flowId, savedVersion, selectedId: null, newNodeFocusId: null, dirty: seeded, runView: null, past: [], future: [] })
  },

  // 현재 플로우(flowId 유지)의 캔버스를 가져온 그래프로 교체. 저장 가능하도록 dirty=true.
  importGraph: (graph) => {
    if (get().readOnly) return
    const { nodes, edges } = toRF(graph)
    // 양 끝 노드가 실제로 존재하는 엣지만 유지(가져온 그래프의 댕글링 엣지를 React Flow가 조용히 버리는 것 방지)
    const ids = new Set(nodes.map((n) => n.id))
    const cleanEdges = edges.filter((e) => ids.has(e.source) && ids.has(e.target))
    commit({
      nodes,
      edges: cleanEdges,
      layoutDirection: graph.layoutDirection,
      selectedId: null,
      newNodeFocusId: null,
      flowName: graph.name && graph.name.trim() ? graph.name : get().flowName,
      palette: graph.palette ?? get().palette,
      runView: null,
    })
  },

  // 공동 편집 — 원격 스냅샷을 그대로 반영. 로컬 selectedId 하이라이트만 유지(내 선택은 안 뺏김),
  // dirty=true(받은 쪽도 저장 가능), 히스토리 미적재(내 undo 스택 오염 방지). 에코 방지는 collab 이 담당.
  applyRemoteGraph: (nodes, edges, layoutDirection) => {
    const current = get()
    if ((current.layoutDirection === 'TB') === (layoutDirection === 'TB') &&
        JSON.stringify(fromRF(current.nodes, current.edges, '')) === JSON.stringify(fromRF(nodes, edges, ''))) return
    // 이전 전체 스냅샷을 되살리면 협업자의 변경까지 덮어쓰게 된다.
    dragInProgress = false
    const sel = nodes.some(n => n.id === current.selectedId) ? current.selectedId : null
    set({
      past: [],
      future: [],
      nodes: nodes.map((n) => ({ ...n, selected: n.id === sel })),
      edges,
      selectedId: sel,
      newNodeFocusId: null,
      layoutDirection: layoutDirection === 'TB' ? 'TB' : undefined,
      dirty: true,
    })
  },

  getGraph: () => graphOf(get()),

  onNodesChange: (changes) => {
    const state = get()
    // 읽기 전용에서도 선택과 실제 카드 크기 측정은 필요하다.
    if (state.readOnly) changes = changes.filter(c => c.type === 'select' || c.type === 'dimensions')
    if (changes.some(c => c.type === 'remove' || c.type === 'replace')) {
      const ids = new Set(state.nodes.map(n => n.id))
      changes = changes.filter(c => c.type === 'add' || ids.has(c.id))
    }
    if (!changes.length) return
    const startDrag = !dragInProgress && changes.some(c => c.type === 'position' && c.dragging === true)
    if (startDrag) dragInProgress = true
    const removed = new Set(changes.filter(c => c.type === 'remove').map(c => c.id))
    const structural = removed.size > 0 || changes.some(c => c.type === 'add' || c.type === 'replace')
    let dirty = state.dirty || structural
    let selectedId = state.selectedId
    for (const c of changes) {
      if (c.type === 'position' && c.dragging === false) {
        dirty = true
        dragInProgress = false
      } else if (c.type === 'select') {
        if (c.selected) selectedId = c.id
        else if (selectedId === c.id) selectedId = null
      }
    }
    const nodes = applyNodeChanges(changes, state.nodes)
    // 다중 선택 중 마지막으로 본 노드만 해제했다면 남은 선택을 패널에 계속 표시한다.
    if (changes.some(c => c.type === 'select' || c.type === 'remove') &&
        (!selectedId || !nodes.some(n => n.id === selectedId && n.selected))) {
      selectedId = nodes.find(n => n.selected)?.id ?? null
    }
    const edges = removed.size ? state.edges.filter(e => !removed.has(e.source) && !removed.has(e.target)) : state.edges
    const newNodeFocusId = selectedId === state.newNodeFocusId ? selectedId : null
    set({ ...(startDrag || structural ? history({ nodes }) : {}), nodes, edges, dirty, selectedId, newNodeFocusId })
  },

  onEdgesChange: (changes) => {
    const state = get()
    if (state.readOnly) changes = changes.filter(c => c.type === 'select')
    const ids = new Set(state.edges.map(e => e.id))
    changes = changes.filter(c => c.type === 'add' || ids.has(c.id))
    if (!changes.length) return
    const edges = applyEdgeChanges(changes, state.edges)
    for (const c of changes) {
      if ((c.type === 'add' || c.type === 'replace') && !canLink(state.nodes, edges, c.item, c.item.id)) return
    }
    if (changes.some(c => c.type !== 'select')) commit({ edges })
    else set({ edges })
  },

  onConnect: (conn) => {
    const { nodes, edges, layoutDirection, readOnly } = get()
    if (readOnly || !canLink(nodes, edges, conn)) return
    const link = newLink(conn.source, conn.target, conn.sourceHandle ?? 'out')
    commit({ nodes: placeLinkedEnd(nodes, edges, link, layoutDirection === 'TB'), edges: [...edges, link] })
  },

  removeEdge: (id) => get().removeElements([], [id]),

  removeElements: (nodeIds, edgeIds) => {
    const { nodes, edges, readOnly } = get()
    if (readOnly) return
    const requested = new Set(nodeIds)
    const deletedNodes = new Set(nodes.filter(n => requested.has(n.id)).map(n => n.id))
    const deletedEdges = new Set(edgeIds)
    const nextNodes = deletedNodes.size ? nodes.filter(n => !deletedNodes.has(n.id)) : nodes
    const nextEdges = edges.filter(e => !deletedEdges.has(e.id) && !deletedNodes.has(e.source) && !deletedNodes.has(e.target))
    if (nextNodes.length === nodes.length && nextEdges.length === edges.length) return
    remove(nextNodes, nextEdges)
  },

  bypassNode: (id) => {
    const { nodes, edges, readOnly } = get()
    if (readOnly) return false
    const next = bypassStep(nodes, edges, id)
    if (!next) return false
    remove(next.nodes, next.edges)
    return true
  },

  insertStep: (input, target, onwardPort) => {
    const state = get()
    if (state.readOnly) return null
    const step = createCanvasNode(input, state.nodes, { x: 0, y: 0 })
    if (!step) return null
    const next = prepareStep(state, step, target, onwardPort)
    if (!next) return null
    commit({ ...next, newNodeFocusId: input === 'http' || input === 'input' ? next.selectedId : null })
    return next.selectedId
  },

  insertExistingStep: (id, target, onwardPort) => {
    const { nodes, edges, layoutDirection, readOnly } = get()
    if (readOnly || edges.some(e => e.source === id || e.target === id)) return false
    const step = nodes.find(n => n.id === id)
    if (!step || step.data.type === 'end') return false
    const remaining = nodes.filter(n => n.id !== id)
    if (remaining.length !== nodes.length - 1) return false
    const next = prepareStep({ nodes: remaining, edges, layoutDirection }, step, target, onwardPort)
    if (!next) return false
    commit({ ...next, newNodeFocusId: null })
    return true
  },

  addNode: add,
  addNodeFromTemplate: add,

  updateNodeData: (id, patch) => {
    const { readOnly, nodes, edges } = get()
    const current = nodes.find(n => n.id === id)
    if (readOnly || !current) return
    const data = { ...current.data, ...patch }
    const updated = nodes.map(n => n === current ? { ...n, data } : n)
    // 트랙을 추가/삭제하면 연결도 한 번에 반영한다. 이름 타이핑과 묶으면 안 된다.
    if (current.data.type === 'switch' && patch.switchPorts) {
      const before = stepPorts(asGraphNode(current.data))
      const ports = stepPorts(asGraphNode(data))
      if (patch.switchPorts.length < 2 || ports.length < 2) return
      if (before.length !== ports.length || ports.some((p, i) => p.id !== before[i].id)) {
        const enabled = new Set(ports.map(p => p.id))
        const removed = new Set(before.map(p => p.id).filter(port => !enabled.has(port)))
        if (!enabled.has(data.switchActive ?? '1')) data.switchActive = ports[0].id
        commit({ nodes: updated, edges: removed.size
          ? edges.filter(e => e.source !== id || !removed.has(e.sourceHandle ?? 'out'))
          : edges })
        return
      }
    }
    if (isTextEdit()) {
      set({ nodes: updated, dirty: !isTextReplay() || changedAfter({ ...snapshot(), nodes: updated }) })
      return
    }
    commit({ nodes: updated })
  },

  setSelectionAgent: (agent, owner) => {
    if (get().readOnly) return 0
    let changed = 0
    const nodes = get().nodes.map(node => {
      if (!node.selected) return node
      const patch = executionAgentPatch(asGraphNode(node.data), agent, owner)
      if (!patch) return node
      changed++
      return { ...node, data: { ...node.data, ...patch } }
    })
    if (!changed) return 0
    commit({ nodes })
    return changed
  },

  // 노드 접기/펴기 — data.collapsed 토글. dirty(저장·협업 반영)로 표시하되 undo 스택엔 안 쌓는다(편집 아님).
  toggleNodeCollapse: (id) => {
    if (get().readOnly || !get().nodes.some(n => n.id === id)) return
    set({
      nodes: get().nodes.map((n) =>
        n.id === id ? { ...n, data: { ...n.data, collapsed: !(n.data as { collapsed?: boolean }).collapsed } as Record<string, unknown> } : n,
      ),
      dirty: true,
    })
  },

  // 모두 접기/펴기 — 주석(note/group)은 제외(본문이 콘텐츠라 접을 게 없음).
  setAllCollapsed: (collapsed) => {
    if (get().readOnly) return
    set({
      nodes: get().nodes.map((n) => {
        const t = (n.data as { type?: string }).type
        if (t === 'note' || t === 'group') return n
        return { ...n, data: { ...n.data, collapsed } as Record<string, unknown> }
      }),
      dirty: true,
    })
  },

  selectNode: (id) => {
    if (id && !get().nodes.some(n => n.id === id)) return
    set({
      ...selectOnly(get().nodes, get().edges, id),
      newNodeFocusId: id === get().newNodeFocusId ? id : null,
    })
  },

  focusNode: (id) => {
    if (!get().nodes.some((n) => n.id === id)) return
    set((s) => ({
      ...selectOnly(s.nodes, s.edges, id),
      newNodeFocusId: id === s.newNodeFocusId ? id : null,
      focusId: id,
      focusTick: s.focusTick + 1,
    }))
  },

  deleteNode: (id) => get().removeElements([id], []),

  setName: (name) => {
    if (!get().readOnly) set({ flowName: name, dirty: !isTextReplay() || changedAfter({ ...snapshot(), flowName: name }) })
  },
  markSaved: (savedVersion) => {
    savedGraph = JSON.stringify(graphOf(get()))
    initialSeed = undefined
    set({ dirty: false, savedVersion })
  },
  selectedNode: () => {
    const id = get().selectedId
    if (!id) return null
    const n = get().nodes.find((x) => x.id === id)
    return n ? asGraphNode(n.data) : null
  },

  setReadOnly: (readOnly) => {
    if (get().readOnly === readOnly) return
    dragInProgress = false
    set({ readOnly, newNodeFocusId: null })
  },
  setWaitingNode: (id) => set({ waitingNodeId: id }),
  setRunView: (view) => set({ runView: view }),

  copySelection: () => {
    const selected = get().nodes.filter((n) => n.selected)
    const picked = selected.length > 0 ? selected : get().nodes.filter((n) => n.id === get().selectedId)
    if (picked.length === 0) return 0
    const ids = new Set(picked.map((n) => n.id))
    const clip: NodeClipboard = {
      nodes: picked.map((n) => ({ ...asGraphNode(n.data), id: n.id, x: Math.round(n.position.x), y: Math.round(n.position.y) })),
      // 복사된 노드들 사이의 연결만 함께(그룹 복사)
      edges: get().edges
        .filter((e) => ids.has(e.source) && ids.has(e.target))
        .map((e) => ({ from: e.source, to: e.target, fromPort: e.sourceHandle ?? 'out' })),
    }
    try {
      localStorage.setItem(CLIP_KEY, JSON.stringify(clip))
    } catch {
      return 0
    }
    return picked.length
  },

  pasteClipboard: () => {
    if (get().readOnly) return 0
    let clip: NodeClipboard | null = null
    try {
      const raw = localStorage.getItem(CLIP_KEY)
      clip = raw ? (JSON.parse(raw) as NodeClipboard) : null
    } catch {
      clip = null
    }
    if (!clip || !Array.isArray(clip.nodes) || !Array.isArray(clip.edges) || clip.nodes.length === 0) return 0
    const idMap = new Map<string, string>()
    for (const n of clip.nodes) idMap.set(n.id, newId())
    const rfNodes: Node[] = clip.nodes.map((gn) => {
      const remapped = remapNodeRefs(gn, idMap)
      const nid = idMap.get(gn.id)!
      const pos = { x: (gn.x ?? 0) + 44, y: (gn.y ?? 0) + 44 } // 그리드(22) 배수만큼 어긋나게 — 겹침 방지 + 스냅 유지
      return {
        id: nid,
        type: rfNodeType(remapped.type),
        position: pos,
        data: { ...remapped, id: nid, x: pos.x, y: pos.y } as unknown as Record<string, unknown>,
        selected: true,
        ...rfExtras(remapped.type),
      }
    })
    const rfEdges: Edge[] = clip.edges
      .filter((e) => idMap.has(e.from) && idMap.has(e.to))
      .map((e) => ({
        id: 'e' + newId(),
        source: idMap.get(e.from)!,
        target: idMap.get(e.to)!,
        sourceHandle: e.fromPort ?? 'out',
        type: 'deletable',
      }))
    commit({
      nodes: [...get().nodes.map((n) => ({ ...n, selected: false })), ...rfNodes],
      edges: [...deselectEdges(get().edges), ...rfEdges],
      selectedId: rfNodes[0]?.id ?? get().selectedId,
      newNodeFocusId: null,
    })
    return rfNodes.length
  },

  // 선택 노드 복제(그룹 내 연결·토큰 재매핑 포함) — 복사+붙여넣기를 한 동작으로
  duplicateSelection: () => {
    if (get().readOnly) return 0
    if (get().copySelection() === 0) return 0
    return get().pasteClipboard()
  },

  deleteSelection: () => {
    if (get().readOnly) return 0
    const ids = get().nodes.filter(n => n.selected).map(n => n.id)
    if (ids.length) get().removeElements(ids, [])
    return ids.length
  },

  setSelectionCollapsed: (collapsed) => {
    if (get().readOnly) return 0
    let changed = 0
    const nodes = get().nodes.map(n => {
      if (!n.selected || ['note', 'group'].includes(String(n.data.type)) || !!n.data.collapsed === collapsed) return n
      changed++
      return { ...n, data: { ...n.data, collapsed } }
    })
    if (!changed) return 0
    commit({ nodes })
    return changed
  },

  autoLayout: () => {
    const { nodes, edges, layoutDirection, readOnly } = get()
    if (readOnly) return
    const arranged = arrangeSteps(nodes, edges, layoutDirection)
    if (arranged.some((node, i) => node !== nodes[i])) commit({ nodes: arranged })
  },

  updateEdge: (oldEdgeId, conn) => {
    const { nodes, edges, readOnly } = get()
    if (readOnly || !canLink(nodes, edges, conn, oldEdgeId)) return
    const original = edges.find(e => e.id === oldEdgeId)
    const sourceHandle = conn.sourceHandle ?? 'out'
    if (!original || (original.source === conn.source && original.target === conn.target &&
        (original.sourceHandle ?? 'out') === sourceHandle && original.targetHandle == null)) return
    commit({
      edges: edges.map(e => e === original
        ? { ...e, source: conn.source, target: conn.target, sourceHandle, targetHandle: null }
        : e),
    })
  },

  nudgeSelection: (dx, dy) => {
    if (get().readOnly) return
    const sel = get().nodes.filter((n) => n.selected)
    if (sel.length === 0) return
    commit({
      nodes: get().nodes.map((n) => {
        if (!n.selected) return n
        const x = n.position.x + dx, y = n.position.y + dy
        return { ...n, position: { x, y }, data: { ...n.data, x, y } }
      }),
    })
  },

  selectAll: () => set({ newNodeFocusId: null, edges: deselectEdges(get().edges), nodes: get().nodes.map((n) => ({ ...n, selected: true })) }),

  alignNodes: (edge) => {
    if (get().readOnly) return
    const sel = get().nodes.filter((n) => n.selected)
    if (sel.length < 2) return
    const xs = sel.map((n) => n.position.x), ys = sel.map((n) => n.position.y)
    const ws = sel.map((n) => n.measured?.width ?? 230), hs = sel.map((n) => n.measured?.height ?? 80)
    const left = Math.min(...xs), right = Math.max(...sel.map((n, i) => n.position.x + ws[i]))
    const top = Math.min(...ys), bottom = Math.max(...sel.map((n, i) => n.position.y + hs[i]))
    const cx = (left + right) / 2, cy = (top + bottom) / 2
    const snap = (v: number) => Math.round(v / 22) * 22
    commit({
      nodes: get().nodes.map((n) => {
        if (!n.selected) return n
        const w = n.measured?.width ?? 230, h = n.measured?.height ?? 80
        let x = n.position.x, y = n.position.y
        if (edge === 'left') x = left
        else if (edge === 'right') x = right - w
        else if (edge === 'centerX') x = snap(cx - w / 2)
        else if (edge === 'top') y = top
        else if (edge === 'bottom') y = bottom - h
        else if (edge === 'centerY') y = snap(cy - h / 2)
        return { ...n, position: { x, y }, data: { ...n.data, x, y } }
      }),
    })
  },

  distributeNodes: (axis) => {
    if (get().readOnly) return
    const sel = get().nodes.filter((n) => n.selected)
    if (sel.length < 3) return
    const key = axis === 'x' ? 'x' : 'y'
    const sorted = [...sel].sort((a, b) => a.position[key] - b.position[key])
    const first = sorted[0].position[key], last = sorted[sorted.length - 1].position[key]
    const step = (last - first) / (sorted.length - 1)
    const posById = new Map(sorted.map((n, i) => [n.id, Math.round((first + i * step) / 22) * 22]))
    commit({
      nodes: get().nodes.map((n) => {
        if (!posById.has(n.id)) return n
        const v = posById.get(n.id)!
        const position = axis === 'x' ? { x: v, y: n.position.y } : { x: n.position.x, y: v }
        return { ...n, position, data: { ...n.data, x: position.x, y: position.y } }
      }),
    })
  },

  undo: () => {
    const { readOnly, past, future } = get()
    if (readOnly || !past.length) return
    const previous = restore(past[past.length - 1])
    dragInProgress = false
    set({
      ...previous,
      past: past.slice(0, -1),
      future: [...future.slice(-(HISTORY_MAX - 1)), snapshot(previous)],
      newNodeFocusId: null,
      dirty: changedAfter(previous),
    })
  },

  redo: () => {
    const { readOnly, past, future } = get()
    if (readOnly || !future.length) return
    const next = restore(future[future.length - 1])
    dragInProgress = false
    set({
      ...next,
      future: future.slice(0, -1),
      past: [...past.slice(-(HISTORY_MAX - 1)), snapshot(next)],
      newNodeFocusId: null,
      dirty: changedAfter(next),
    })
  },

  addPaletteGroup: (group) => {
    if (!get().readOnly) set({ palette: [...get().palette, group], dirty: true })
  },
  removePaletteGroup: (groupId) => {
    if (!get().readOnly) set({ palette: get().palette.filter((g) => g.id !== groupId), dirty: true })
  },
  removePaletteItem: (groupId, itemId) => {
    if (get().readOnly) return
    set({
      palette: get().palette
        .map((g) => (g.id === groupId ? { ...g, items: g.items.filter((it) => it.id !== itemId) } : g))
        .filter((g) => g.items.length > 0),
      dirty: true,
    })
  },
  }
})

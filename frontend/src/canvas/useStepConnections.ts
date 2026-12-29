import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { useReactFlow, useStore, useStoreApi, type Edge, type ReactFlowProps } from '@xyflow/react'
import { toast } from '../components/toast'
import { useEditorStore } from '../store/editorStore'
import { useStepActions } from './stepActions'
import { canLink, stepPorts } from './stepEdit'
import { asGraphNode } from './graphAdapter'
import { firstStepSource, nameOf } from './stepTargets'

type Port = {nodeId:string; id?:string|null; type:'source'|'target'}

/** A wire can finish on a card, on a port, or on empty canvas. Only the last opens the chooser. */
export function useStepConnections(canvas: RefObject<HTMLDivElement | null>) {
  const steps = useStepActions()
  const flow = useReactFlow()
  const store = useStoreApi()
  const clickPort = useStore(s=>s.connectionClickStartHandle)
  const [dragging,setDragging] = useState(false)
  const reconnect = useRef<Edge | null>(null)
  const activeDrag = useRef(false)
  const flowId = useEditorStore(s=>s.flowId)
  const cancel = useCallback(()=>{
    if (store.getState().connectionClickStartHandle) store.setState({connectionClickStartHandle:null})
    activeDrag.current = false
    reconnect.current = null
    setDragging(false)
  },[store])
  useEffect(()=>{
    cancel()
    if (!steps.enabled) return
    const escape = (e:KeyboardEvent) => {
      if (e.key!=='Escape' || !store.getState().connectionClickStartHandle) return
      e.preventDefault()
      cancel()
    }
    const outside = (e:PointerEvent) => {
      if (store.getState().connectionClickStartHandle && !(e.target as Element)?.closest('.react-flow__node')) cancel()
    }
    window.addEventListener('blur',cancel)
    window.addEventListener('keydown',escape,true)
    window.addEventListener('pointerdown',outside,true)
    return ()=>{
      window.removeEventListener('blur',cancel)
      window.removeEventListener('keydown',escape,true)
      window.removeEventListener('pointerdown',outside,true)
    }
  },[steps.enabled,flowId,cancel,store])
  const toBody = (port: Port, id:string, original?: Edge | null) => {
    if (!steps.enabled || id===port.nodeId) return
    const state = useEditorStore.getState()
    if (original) {
      // Another editor may have split or redirected the wire during the drag.
      const live = state.edges.find(e=>e.id===original.id)
      if (!live || live.source!==original.source || live.target!==original.target ||
          live.sourceHandle!==original.sourceHandle || live.targetHandle!==original.targetHandle) return
    }
    const source = port.type === 'source' ? port.nodeId : id
    const target = port.type === 'source' ? id : port.nodeId
    const sourceNode = state.nodes.find(n=>n.id===source)
    if (!sourceNode) return
    const ports = stepPorts(asGraphNode(sourceNode.data))
    if (port.type === 'target' && ports.length>1) {
      toast('연결할 경로의 점을 선택하세요.','info')
      return
    }
    const sourceHandle = port.type === 'source' ? port.id ?? 'out' : ports[0]?.id ?? 'out'
    const conn = {source,target,sourceHandle,targetHandle:null}
    if (canLink(state.nodes,state.edges,conn,original?.id)) {
      if (original) state.updateEdge(original.id,conn)
      else state.onConnect(conn)
    } else toast(state.edges.some(e=>e.source===source && e.target===target && (e.sourceHandle ?? 'out')===sourceHandle)
      ? '이미 연결되어 있습니다.' : '여기는 연결할 수 없습니다. 실행 순서를 확인하세요.','info')
  }
  const handlers = {
    isValidConnection: conn => {
      const {nodes,edges}=useEditorStore.getState()
      return steps.enabled && canLink(nodes,edges,conn,reconnect.current?.id)
    },
    onReconnectStart: (_,edge) => { reconnect.current=edge },
    onReconnectEnd: cancel,
    onConnectStart: () => {
      if (store.getState().connectionClickStartHandle) store.setState({connectionClickStartHandle:null})
      activeDrag.current = true
      setDragging(true)
    },
    onConnectEnd: (event,connection)=>{
      if (!activeDrag.current) return
      activeDrag.current = false
      setDragging(false)
      // React Flow already applied valid handle drops and calls onReconnectEnd last.
      if (!steps.enabled || connection.isValid || !connection.fromNode || !connection.fromHandle) return
      const point = 'changedTouches' in event ? event.changedTouches[0] : event
      if (!point || event.type==='touchcancel') return
      const at = {x:point.clientX,y:point.clientY}
      const hit = document.elementFromPoint(at.x,at.y)
      if (!hit || !canvas.current?.contains(hit) || hit.closest('.react-flow__handle')) return
      const from = connection.fromHandle
      const id = hit.closest<HTMLElement>('.react-flow__node')?.dataset.id
      if (id) { toBody(from,id,reconnect.current); return }
      if (reconnect.current || from.type!=='source' || !hit.classList.contains('react-flow__pane')) return
      const {nodes,edges}=useEditorStore.getState()
      const source=connection.fromNode
      const target = firstStepSource(nodes,edges)?.id===source.id
        ? {kind:'first' as const,source:source.id}
        : {kind:'after' as const,source:source.id,handle:from.id ?? 'out',position:flow.screenToFlowPosition(at)}
      steps.open(at,{target,title:nameOf(source)+' 다음'})
    },
    onClickConnectEnd: cancel,
  } satisfies ReactFlowProps
  const attachClicked = (id:string) => {
    const port = store.getState().connectionClickStartHandle
    if (!port) return false
    toBody(port,id)
    cancel()
    return true
  }
  return { handlers, cancel, attachClicked, clickPort, connecting:!!clickPort || dragging }
}

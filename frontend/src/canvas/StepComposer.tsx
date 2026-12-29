import { useReactFlow, useStore, useStoreApi, type Connection, type Edge } from '@xyflow/react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChooseMock } from '../work/NodeMockTarget'
import { makeNode } from './nodeFactory'
import type { GraphNode } from '../api/types'
import { toast } from '../components/toast'
import { useEditorStore } from '../store/editorStore'
import { stepSize } from './arrangeSteps'
import { NodeAddMenu, type StepMenu } from './NodeAddMenu'
import { findNodePlacement } from './nodePlacement'
import { NODE_W, TERMINAL_W } from './nodeMeta'
import { StepContext } from './stepActions'
import { allowedAt, connectionKey, defaultPlaces, edgeOption, insertionPorts, stepType, type Anchor, type Place, type StepItem, type StepOption } from './stepTargets'
import { sameWire } from './wireEdit'
import './step-actions.css'

const free: StepOption = { target: {kind:'free'}, title:'따로 놓기' }

export function StepComposer({ children, disabled, onAdded }: {
  children: ReactNode; disabled: boolean; onAdded: () => void
}) {
  const [menu,setMenu] = useState<StepMenu & { mock?: GraphNode }>()
  const flowId = useEditorStore(s=>s.flowId)
  const readOnly = useEditorStore(s=>s.readOnly)
  const flow = useStoreApi()
  const enabled = useStore(s => s.nodesConnectable) && !disabled && !readOnly
  const latest = useRef(onAdded)
  latest.current = onAdded
  const { screenToFlowPosition } = useReactFlow()
  const close = useCallback(()=>setMenu(undefined),[])
  useEffect(close,[flowId,enabled,close])
  const currentKey = useEditorStore(state => menu ? connectionKey(state.nodes,state.edges) : '')
  useEffect(()=>{
    if (menu && currentKey !== menu.connectionKey) close()
  },[currentKey,menu,close])

  const position = useCallback((item: StepItem) => {
    const rect = document.querySelector('.fl-editor-stage .fl-canvas')?.getBoundingClientRect()
    if (!rect) return screenToFlowPosition({x:window.innerWidth/2,y:window.innerHeight/2})
    const top = screenToFlowPosition({x:rect.left+24,y:rect.top+24},{snapToGrid:false})
    const bottom = screenToFlowPosition({x:rect.right-24,y:rect.bottom-24},{snapToGrid:false})
    const data: Partial<GraphNode> = typeof item === 'string' ? {type:item} : item
    const size = data.type === 'group' ? {width:data.groupW || 396,height:data.groupH || 264} :
      data.type === 'end' || data.type === 'start' ? {width:TERMINAL_W,height:90} :
      {width:data.type === 'note' ? 220 : NODE_W, height:data.type === 'switch' ? 82 + (data.switchPorts?.length ?? 2) * 30 : 132}
    const occupied = useEditorStore.getState().nodes.map(n => ({...n.position, ...stepSize(n)}))
    const {x,y} = findNodePlacement({...top,width:bottom.x-top.x,height:bottom.y-top.y},size,occupied,78)
    return {x,y}
  },[screenToFlowPosition])

  const add = useCallback((place:Place,item:StepItem,existingId?:string,onward?:string) => {
    close()
    const store = useEditorStore.getState()
    if (!enabled || store.readOnly || store.flowId !== flowId) return
    let id: string | null = null
    if (place.kind === 'free') {
      const at = place.position ?? position(item)
      id = typeof item === 'string' ? store.addNode(item,at) : store.addNodeFromTemplate(item,at)
    } else if (existingId) {
      if (store.insertExistingStep(existingId,place,onward)) id = existingId
    } else {
      id = store.insertStep(item,place,onward)
    }
    if (id) latest.current()
    else toast('연결할 위치가 바뀌었습니다. 단계를 다시 선택하세요.','info')
  },[close,enabled,flowId,position])

  const open = useCallback((at:Anchor, place?:StepOption | StepOption[], item?:StepItem, existingId?:string) => {
    const state = useEditorStore.getState()
    if (!enabled || state.readOnly || state.flowId !== flowId) return
    const choices = place ? Array.isArray(place) ? place : [place] : defaultPlaces(state.nodes,state.edges)
    const options = item ? choices.filter(option => allowedAt(stepType(item),option.target)) : choices
    if (!options.length) {
      if (item && stepType(item)==='end' && choices.length) {
        const destinations = new Set(choices.flatMap(({target}) => target.kind==='edge'
          ? state.edges.filter(e=>e.id===target.edgeId).map(e=>e.target) : []))
        const end = state.nodes.find(n=>n.data.type==='end' && destinations.has(n.id))
        if (destinations.size === 1 && end) {
          state.focusNode(end.id)
          toast('이미 끝에 연결되어 있습니다.','info')
        } else toast('끝을 붙일 경로의 +를 선택하세요.','info')
        return
      }
      if (existingId) {
        toast('연결선의 +를 눌러 이 단계를 넣을 위치를 선택하세요.','info')
        return
      }
      options.push(free)
    }
    const askPlace = choices.length > 1 && options[0].target.kind !== 'free'
    if (!askPlace && options.length === 1 && item && (options[0].target.kind !== 'edge' || !insertionPorts(item).length)) {
      add(options[0].target,item,existingId)
      return
    }
    const origin = document.activeElement
    setMenu({at,flowId,options,item,existingId,askPlace,connectionKey:connectionKey(state.nodes,state.edges),
      returnFocus: origin instanceof HTMLElement || origin instanceof SVGElement ? origin : undefined})
  },[enabled,flowId,add])

  const editWire = useCallback((at:Anchor, edgeId:string)=>{
    const state = useEditorStore.getState()
    const edge = state.edges.find(e=>e.id===edgeId)
    if (!enabled || state.readOnly || state.flowId!==flowId || !edge) return
    setMenu({at,flowId,options:[edgeOption(edge,state.nodes)],askPlace:false,editWire:true,
      connectionKey:connectionKey(state.nodes,state.edges),
      returnFocus:document.activeElement instanceof HTMLElement || document.activeElement instanceof SVGElement ? document.activeElement : undefined})
  },[enabled,flowId])

  const changeWire = (edge:Edge, connection:Connection | null) => {
    close()
    const state = useEditorStore.getState()
    if (!menu || !enabled || !flow.getState().nodesConnectable || state.readOnly || state.flowId!==menu.flowId ||
        menu.connectionKey!==connectionKey(state.nodes,state.edges) || !state.edges.some(e=>sameWire(e,edge))) return
    if (connection) {
      state.updateEdge(edge.id,connection)
      menu.returnFocus?.focus({preventScroll:true})
    } else state.removeEdge(edge.id)
  }

  // 조회 중이거나 취소한 경우에는 그래프에 임시 노드를 남기지 않는다.
  const chooseMock = useCallback((at:Anchor,option:StepOption)=>{
    const state=useEditorStore.getState()
    if (!enabled || state.readOnly || state.flowId!==flowId) return
    setMenu({at,flowId,options:[option],askPlace:false,connectionKey:connectionKey(state.nodes,state.edges),mock:makeNode('http',0,0)})
  },[flowId,enabled])
  const menuPlace = menu?.options.length===1 ? menu.options[0] : undefined
  const context = useMemo(()=>({enabled,open,close,chooseMock,editWire,menuPlace}),[enabled,open,close,chooseMock,editWire,menuPlace])
  const draft = menu?.mock
  return <StepContext.Provider value={context}>
    {children}
    {enabled && menu && menu.flowId===flowId && currentKey===menu.connectionKey && (draft
      ? createPortal(<ChooseMock node={draft} disabled={false} creating close={close}
          update={patch=>add(menu.options[0].target,{...draft,...patch})}/>,document.body)
      : <NodeAddMenu menu={menu} onPick={add} onWire={changeWire} onClose={close}/>)}
  </StepContext.Provider>
}

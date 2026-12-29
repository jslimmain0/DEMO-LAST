import { Handle, type HandleProps } from '@xyflow/react'
import { useEditorStore } from '../store/editorStore'
import { AppIcon, NodeTypeIcon } from '../components/AppIcon'
import type { GraphNode } from '../api/types'
import { stepPorts } from './stepEdit'
import { useStepActions } from './stepActions'
import { atButton, defaultPlaces, firstStepSource, isTask, wireIndex, type StepOption } from './stepTargets'

// React Flow의 사용자 정의 Handle은 캔버스 잠금만으로는 클릭과 드래그가 꺼지지 않는다.
export function StepHandle(props: HandleProps) {
  const { enabled } = useStepActions()
  return <Handle {...props} className="fl-handle" isConnectable={enabled}
    isConnectableStart={enabled} isConnectableEnd={enabled}/>
}

/** Keep the visible hand-off beside the actual output; dragging a handle still works. */
export function StepButtons({ node }: { node: GraphNode }) {
  const steps = useStepActions()
  const first = useEditorStore(s=>node.type === 'start' && firstStepSource(s.nodes,s.edges)?.id === node.id)
  const vertical = useEditorStore(s=>s.layoutDirection === 'TB')
  const linked = useEditorStore(s=>wireIndex(s.edges).linked.has(node.id))
  const used = useEditorStore(s=>wireIndex(s.edges).used.get(node.id))
  if (!steps.enabled || node.type === 'end') return null
  const name = node.name || '노드'
  if (first) {
    const option:StepOption = {target:{kind:'first',source:node.id},title:'첫 단계'}
    return <div className="fl-first-step nodrag nopan nokey" role="group" aria-label="첫 단계 추가" onClick={e=>e.stopPropagation()}>
      <button type="button" onClick={e=>steps.open(atButton(e.currentTarget),option,'http')}>
        <NodeTypeIcon type="http" size={26}/>API 호출
      </button>
      <button type="button" onClick={e=>steps.open(atButton(e.currentTarget),option,'input')}>
        <NodeTypeIcon type="input" size={26}/>사용자 입력
      </button>
      <button type="button" onClick={e=>steps.chooseMock(atButton(e.currentTarget),option)}>
        <AppIcon name="folder" size={17}/>Mock 연결
      </button>
      <button type="button" aria-label="다른 단계 추가" onClick={e=>steps.open(atButton(e.currentTarget),option)}>
        <AppIcon name="plus" size={16}/>더 보기
      </button>
    </div>
  }
  if (isTask(node.type) && !linked) return <RestoreLink node={node}/>
  const ports = stepPorts(node)
  const free = ports.filter(p=>!used?.has(p.id))
  if (!free.length) return null
  const branch = ports.length > 1
  // Dense switch tracks use a single route chooser instead of overlapping per-port buttons.
  const many = ports.length > 3 || (!vertical && node.type === 'switch')
  return <>{(many ? [free[0]] : free).map(p=>{
    const label = branch ? p.label : '다음 단계'
    const along = many ? '50%' : vertical ? 100 * (ports.indexOf(p)+1)/(ports.length+1)+'%' :
      node.type === 'if' ? p.id==='true' ? '38%' : '68%' : node.type === 'start' ? '30px' : '50%'
    return <button key={p.id} type="button" className="fl-step-tail nodrag nopan nokey" data-vertical={vertical}
      data-route={node.type==='if' ? p.id : undefined}
      aria-label={name+' '+(many ? '경로에 단계 추가' : label+' 추가')}
      title={many ? '경로 선택' : name+' · '+label+' 추가'} style={vertical ? {left:along} : {top:along}}
      onClick={e=>{
        e.stopPropagation()
        const anchor=atButton(e.currentTarget)
        if (many) {
          steps.open(anchor,free.map(port=>({
            target:{kind:'after',source:node.id,handle:port.id}, title:name+' · '+port.label, detail:'이어 붙이기',
          })))
        } else steps.open(anchor,{target:{kind:'after',source:node.id,handle:p.id},title:name+(branch?' · '+p.label:'')+' 다음'})
      }}>
      <AppIcon name="plus" size={14}/><span>{many ? '경로 선택' : label}</span>
    </button>
  })}</>
}

export function RestoreLink({node,inline=false}: {node:GraphNode;inline?:boolean}) {
  const steps = useStepActions()
  const available = useEditorStore(s => steps.enabled && isTask(node.type) && !wireIndex(s.edges).linked.has(node.id)
    && defaultPlaces(s.nodes.filter(n=>n.id!==node.id),s.edges).length>0)
  if (!available) return null
  return <button className={inline ? 'fl-rejoin-inline' : 'fl-rejoin nodrag nopan nokey'} type="button" onClick={e=>{
    e.stopPropagation()
    const state=useEditorStore.getState()
    const choices=defaultPlaces(state.nodes.filter(n=>n.id!==node.id),state.edges)
    if (choices.length) steps.open(atButton(e.currentTarget),choices,node,node.id)
  }}><AppIcon name="flow" size={14}/>흐름에 연결</button>
}

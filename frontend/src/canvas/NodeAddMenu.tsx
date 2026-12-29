import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import type { GraphNode, NodeType } from '../api/types'
import { AppIcon, NodeTypeIcon } from '../components/AppIcon'
import { useEditorStore } from '../store/editorStore'
import { matches } from '../work/model'
import { useStepActions } from './stepActions'
import { asGraphNode } from './graphAdapter'
import { PALETTE } from './nodeFactory'
import { typeLabel } from './nodeMeta'
import { linkTargets } from './stepEdit'
import { allowedAt, insertionPorts, isTask, nameOf, type Anchor, type Place, type StepItem, type StepOption } from './stepTargets'

export interface StepMenu {
  at: Anchor
  options: StepOption[]
  askPlace: boolean
  connectionKey: string
  item?: StepItem
  existingId?: string
  returnFocus?: HTMLElement
}

interface Row {
  id: string; title: string; detail?: string; type?: NodeType; keywords?: string; action: () => void
}

const priority: NodeType[] = ['http','input','set','if','tcp','form','switch','transform','wait','assert','end','note','group','start']
const types = [...PALETTE].sort((a,b)=>priority.indexOf(a.type)-priority.indexOf(b.type))
const aliases: Partial<Record<NodeType,string>> = {
  http:'URL REST 요청 GET POST 주소 API 불러오기', input:'값 받기 페이지 입력 폼 선택', if:'분기 참 거짓 조건', set:'값 저장 변수',
  transform:'가공 변환', form:'결제 결제창 팝업', wait:'응답 대기 콜백', tcp:'전문 소켓', end:'종료 완료', note:'주석 메모',
}

export function NodeAddMenu({ menu, onPick, onClose }: {
  menu: StepMenu; onPick: (place:Place,item:StepItem,id?:string,port?:string)=>void; onClose: () => void
}) {
  const steps = useStepActions()
  const panel = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const id = useId()
  const [query,setQuery] = useState('')
  const [active,setActive] = useState(0)
  const [existing,setExisting] = useState(false)
  const [choice,setChoice] = useState<StepOption | undefined>(!menu.askPlace && menu.options.length === 1 ? menu.options[0] : undefined)
  const [branch,setBranch] = useState<{ item:StepItem; id?:string } | undefined>(choice && menu.item ? {item:menu.item,id:menu.existingId} : undefined)
  const nodes = useEditorStore(s=>s.nodes)
  const edges = useEditorStore(s=>s.edges)
  const templates = useEditorStore(s=>s.palette)
  const target = choice?.target
  const edge = target?.kind === 'edge' ? edges.find(e=>e.id === target.edgeId) : undefined
  const reset = () => { setActive(0); setQuery(''); field.current?.focus() }
  const canBack = choice && (menu.askPlace || (branch && !menu.item))
  const back = () => {
    if (branch && !menu.item) setBranch(undefined)
    else { setChoice(undefined); setBranch(undefined); setExisting(false) }
    reset()
  }
  const dismiss = () => { onClose(); menu.returnFocus?.focus({preventScroll:true}) }
  const select = (option:StepOption,item?:StepItem,nodeId?:string) => {
    if (!item) { setChoice(option); reset(); return }
    if (option.target.kind === 'edge' && insertionPorts(item).length) {
      setChoice(option)
      setBranch({item,id:nodeId})
      reset()
    } else onPick(option.target,item,nodeId)
  }
  const old = useMemo(()=>{
    if (!target || target.kind === 'free') return []
    const used = new Set(edges.flatMap(e=>[e.source,e.target]))
    const targets = target.kind === 'after' ? linkTargets(nodes,edges,target.source,target.handle) : null
    return nodes.flatMap(n=>{
      const node = asGraphNode(n.data)
      const loose = !used.has(n.id) && isTask(node.type)
      if (targets ? !targets.has(n.id) : !loose) return []
      return [{node,loose}]
    }).sort((a,b)=>Number(b.loose)-Number(a.loose))
  },[target,nodes,edges])
  const other = existing && old.length > 0
  let heading = '단계 추가'
  let options: Row[] = []
  if (!choice) {
    heading = '연결할 위치'
    options = menu.options.map((op,i)=>({id:'place-'+i,title:op.title,detail:op.detail,action:()=>select(op,menu.item,menu.existingId)}))
  } else if (branch) {
    const next = nameOf(nodes.find(n=>n.id===edge?.target))
    heading = '기존 흐름을 이을 경로'
    options = insertionPorts(branch.item).map(port=>({id:port.id,title:port.label+' → '+next,
      action:()=>onPick(choice.target,branch.item,branch.id,port.id)}))
  } else if (other) {
    heading = '기존 노드 연결'
    options = old.map(({node,loose})=>({
      id:node.id,title:node.name || typeLabel(node.type),type:node.type,
      detail:loose ? '미연결' : node.name !== typeLabel(node.type) ? typeLabel(node.type) : undefined, keywords:node.type,
      action:()=> {
        if (loose) select(choice,node,node.id)
        else if (choice.target.kind === 'after') {
          useEditorStore.getState().onConnect({source:choice.target.source,sourceHandle:choice.target.handle,target:node.id,targetHandle:null})
          onClose()
        }
      },
    }))
  } else {
    heading = edge ? '사이에 단계 추가' : choice.target.kind === 'first' ? '첫 단계 추가' : choice.target.kind === 'after' ? '다음 단계 추가' : '노드 추가'
    options = types.filter(p=>allowedAt(p.type,choice.target)).map(p=>({id:p.type,title:p.label,type:p.type,
      keywords:p.type+' '+(aliases[p.type] ?? ''),action:()=>select(choice,p.type)}))
    options.splice(2,0,{id:'mock',title:'Mock 연결',keywords:'모의 서버 mock HTTP',
      action:()=>steps.chooseMock(menu.at,choice)})
    const addTemplate = (node:GraphNode,label:string,key:string,group:string) => {
      if (allowedAt(node.type,choice.target)) options.push({id:key,title:label,detail:group,type:node.type,action:()=>select(choice,node)})
    }
    for (const group of templates) for (const item of group.items) addTemplate(item.node,item.label,group.id+'-'+item.id,group.title)
  }
  const rows = options.filter(p=>!query.trim() || matches([p.title,p.detail,p.keywords].join(' '),query.trim()))
  const index = Math.max(0,Math.min(rows.length-1,active))
  const onKey = (e:KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation()
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
    if (e.key === 'Escape') { e.preventDefault(); dismiss(); return }
    if (e.target === field.current) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        if (rows.length) setActive((index + (e.key === 'ArrowDown' ? 1 : rows.length-1)) % rows.length)
      }
      if (e.key === 'Enter') { e.preventDefault(); rows[index]?.action() }
    }
    if (e.key === 'Tab') {
      const items = Array.from(panel.current?.querySelectorAll<HTMLElement>('input,button:not([tabindex="-1"])') ?? [])
      if (items.length && e.target === items[e.shiftKey?0:items.length-1]) {
        e.preventDefault()
        items[e.shiftKey?items.length-1:0].focus()
      }
    }
  }
  useLayoutEffect(()=>{
    const place = () => {
      const el=panel.current
      if (!el) return
      const room = window.innerWidth - el.offsetWidth - 8
      let left = menu.at.x - 32
      const ids = edge ? [edge.source, edge.target] : target && target.kind!=='free' && target.kind!=='edge' ? [target.source] : []
      const boxes = ids.flatMap(id=>{
        const node = document.querySelector<HTMLElement>('.fl-canvas .react-flow__node[data-id="'+CSS.escape(id)+'"]')
        const box = (node?.querySelector('.fl-first-step') ?? node)?.getBoundingClientRect()
        return box ? [box] : []
      })
      if (boxes.length) {
        // Keep the names on both sides of a wire visible while choosing a step.
        const rightOf = Math.max(...boxes.map(b=>b.right))+14
        const leftOf = Math.min(...boxes.map(b=>b.left))-14-el.offsetWidth
        if (left < rightOf && left > leftOf) {
          if (rightOf<=room && (leftOf<8 || menu.at.x>=window.innerWidth/3)) left=rightOf
          else if (leftOf>=8) left=leftOf
        }
      }
      el.style.left=Math.max(8,Math.min(left,room))+'px'
      el.style.top=Math.max(8,Math.min(menu.at.y,window.innerHeight-el.offsetHeight-8))+'px'
    }
    place()
    window.addEventListener('resize',place)
    return ()=>window.removeEventListener('resize',place)
  },[menu.at,choice,branch,other,edge,target])
  useEffect(()=>{
    panel.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({block:'nearest'})
  },[index,query,other,branch,choice])
  const tabs = choice && !branch && old.length>0
  return createPortal(<div className="fl-add-shade" onMouseDown={e=>{if(e.target===e.currentTarget) dismiss()}}
    onClick={e=>e.stopPropagation()} onContextMenu={e=>{e.preventDefault();dismiss()}}>
    <div ref={panel} role="dialog" aria-modal="true" aria-label={heading} className="fl-add-menu nokey" onKeyDown={onKey}>
      <header>
        {canBack && <button type="button" aria-label="이전 선택으로" onClick={back}><AppIcon name="arrowLeft" size={16}/></button>}
        <div><strong>{heading}</strong>
          {choice && choice.target.kind !== 'free' && choice.target.kind !== 'first' && <small title={choice.title}>{choice.title}</small>}
        </div>
        <button type="button" aria-label="닫기" onClick={dismiss}><AppIcon name="close" size={16}/></button>
      </header>
      {tabs && <div className="fl-add-tabs">
        <button type="button" aria-pressed={!other} onClick={()=>{setExisting(false);reset()}}>새 단계</button>
        <button type="button" aria-pressed={other} onClick={()=>{setExisting(true);reset()}}>기존 노드 {old.length}</button>
      </div>}
      <label className="fl-add-find"><AppIcon name="search" size={16}/>
        <input ref={field} autoFocus role="combobox" aria-label="단계 검색" aria-expanded aria-controls={id}
          aria-autocomplete="list" aria-activedescendant={rows[index]?id+'-'+index:undefined}
          placeholder={branch ? '경로 검색' : other || !choice ? '이름 검색' : '단계 검색'}
          value={query} onChange={e=>{setQuery(e.target.value);setActive(0)}}/>
      </label>
      <div className="fl-add-list" role="listbox" id={id} aria-label={heading}>
        {rows.map((row,i)=><button role="option" aria-selected={index===i} key={row.id} type="button"
          tabIndex={-1} id={id+'-'+i} onPointerMove={()=>setActive(i)} onClick={row.action} title={row.title}>
          {row.type ? <NodeTypeIcon type={row.type} size={28}/> : row.id==='mock'
            ? <span className="fl-mock-icon"><AppIcon name="folder" size={17}/></span> : <AppIcon name="arrowRight" size={16}/>}
          <span>{row.title}</span>{row.detail && <small>{row.detail}</small>}
        </button>)}
        {!rows.length && <p>검색 결과가 없습니다.</p>}
      </div>
      {edge && !branch && !other && <button className="fl-remove-wire" type="button" onClick={()=>{
        useEditorStore.getState().removeEdge(edge.id); onClose()
      }}><AppIcon name="close" size={14}/>연결 삭제</button>}
    </div>
  </div>,document.body)
}

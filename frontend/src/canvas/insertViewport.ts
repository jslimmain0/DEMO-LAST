import type { Edge, Node, Viewport } from '@xyflow/react'
import { stepBounds, stepSize } from './arrangeSteps'

type Graph = { nodes:Node[]; edges:Edge[]; selectedId:string | null; flowId:string | null }

/** Only reveal the path created by this insertion. Editing a field, selecting
 * an existing step, moving a wire and adding a detached card are not insertions. */
export function insertedPath(graph:Graph, previous:Graph) {
  const id = graph.selectedId
  if (!id || graph.flowId !== previous.flowId || graph.edges.length <= previous.edges.length ||
      previous.edges.some(e=>e.target===id || e.source===id)) return
  const incoming = graph.edges.filter(e=>e.target===id)
  const outgoing = graph.edges.filter(e=>e.source===id)
  if (incoming.length!==1 || outgoing.length>1) return
  const from = incoming[0], to = outgoing[0]
  // A split preserves the original incoming wire, including its branch.
  // The initial start → task → end path has no previous wire.
  if (to && previous.edges.length && !previous.edges.some(e=>e.id===from.id && e.source===from.source &&
    e.sourceHandle===from.sourceHandle && e.target===to.target)) return
  return {id,source:from.source,target:to?.target}
}

export function insertionArea(width:number, height:number, drawerStart?:number, minimapHeight=0) {
  // A full-width drawer exposes no usable canvas until it closes. Prepare
  // the underlying view for that moment instead of zooming to a sliver.
  if (drawerStart !== undefined && drawerStart>=200) width = Math.min(width,drawerStart)
  return {width, height:height-Math.max(52,minimapHeight+24)}
}

export function insertionViewport(
  nodes:Node[], path:NonNullable<ReturnType<typeof insertedPath>>, area:{width:number;height:number},
  current:Viewport, vertical:boolean, preserveZoom=false,
): Viewport | null {
  const {width,height} = area
  const step = nodes.find(n=>n.id===path.id)
  if (!step || width<=0 || height<=0) return null
  const route = nodes.filter(n=>n===step || n.id===path.source || n.id===path.target)
  if (route.length !== (path.target ? 3 : 2)) return null
  const box = stepBounds(route)
  const size = stepSize(step)
  // Leave the add button visible at an open end.
  if (!path.target && step.data.type!=='end') {
    if (vertical) box.height = Math.max(box.height,step.position.y+size.height+68-box.y)
    else box.width = Math.max(box.width,step.position.x+size.width+150-box.x)
  }

  const margin = 12
  const fit = Math.min((width-2*margin)/box.width,(height-2*margin)/box.height)
  // Always derive zoom from flow units, not from the already projected card.
  // Keep an explicit user zoom and never force a more distant view below 60%.
  const zoom = preserveZoom || current.zoom>1 ? current.zoom : Math.min(current.zoom,Math.max(.60,fit))
  const axis = (start:number,length:number,focus:number,card:number,space:number) => {
    const remaining = space-length*zoom
    if (remaining>=2*margin) return remaining/2-start*zoom
    // When the whole route cannot fit at a readable zoom, keep the added
    // step central and show as much of both adjacent wires as possible.
    const centered = (space-card*zoom)/2-focus*zoom
    return Math.max(remaining-margin-start*zoom,Math.min(margin-start*zoom,centered))
  }
  const x = axis(box.x,box.width,step.position.x,size.width,width)
  const y = axis(box.y,box.height,step.position.y,size.height,height)
  if (zoom===current.zoom && box.x*zoom+current.x>=margin && box.y*zoom+current.y>=margin &&
      (box.x+box.width)*zoom+current.x<=width-margin && (box.y+box.height)*zoom+current.y<=height-margin) return null
  return x===current.x && y===current.y && zoom===current.zoom ? null : {x,y,zoom}
}

/** Wait at most one extra paint for the new inspector and node to be measured.
 * Listen only while a reveal is pending, and only inside the canvas. */
export function scheduleStepReveal(
  canvas: HTMLElement, pending:{current:(()=>void) | null}, reveal:()=>void, waitForInspector:boolean,
) {
  pending.current?.()
  const inputs = ['pointerdown','touchstart','wheel','keydown']
  const cancel = ()=>{
    cancelAnimationFrame(frame)
    for (const event of inputs) canvas.removeEventListener(event,cancel,{capture:true})
    pending.current = null
  }
  const run = ()=>{cancel(); reveal()}
  let frame = requestAnimationFrame(()=>{
    if (waitForInspector) frame=requestAnimationFrame(run)
    else run()
  })
  for (const event of inputs) canvas.addEventListener(event,cancel,{capture:true,passive:true})
  pending.current = cancel
}

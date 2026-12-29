import type { EdgeProps, Node } from '@xyflow/react'
import { stepSize } from './arrangeSteps'

type Anchors = Pick<EdgeProps, 'source' | 'target' | 'sourcePosition' | 'sourceX' | 'sourceY' | 'targetX' | 'targetY'>

/** Keep the usual Bézier for adjacent nodes and diagonal branches. When a
 * nearly straight wire skips a card, put both the line and + in a clear lane.
 * Work along the flow axis so horizontal and vertical layouts agree. */
export function wireDetour(nodes: Node[], edge: Anchors): [string, number, number] | null {
  const vertical = edge.sourcePosition === 'bottom'
  const start = vertical ? edge.sourceY : edge.sourceX
  const end = vertical ? edge.targetY : edge.targetX
  const a = vertical ? edge.sourceX : edge.sourceY
  const b = vertical ? edge.targetX : edge.targetY
  const reverse = end < start
  if ((!reverse && end - start < 100) || Math.abs(a - b) > (vertical ? 148 : 86)) return null

  const low = Math.min(a,b), high = Math.max(a,b)
  let left = low, right = high
  let out = start + 32, into = end - 32
  const clearance = 28
  const spans: [number, number][] = []
  let blocked = false
  for (const node of nodes) {
    if (node.hidden || node.data.type === 'group') continue
    // Backwards wires also need to clear their own source and destination.
    if (!reverse && (node.id === edge.source || node.id === edge.target)) continue
    const {x,y} = node.position
    const from = vertical ? y : x
    if (from >= (reverse ? out : end)) continue
    const {width,height} = stepSize(node)
    const to = from + (vertical ? height : width)
    if (to <= (reverse ? into : start)) continue
    const min = vertical ? x : y
    const max = min + (vertical ? width : height)
    spans.push([min-clearance,max+clearance])
    if (min > high+14 || max < low-14) continue
    blocked = true
    if (!reverse) {
      out = Math.min(out,(start + from)/2)
      into = Math.max(into,(end + to)/2)
    }
    left = Math.min(left,min-clearance)
    right = Math.max(right,max+clearance)
  }
  if (!blocked || out-start < 4 || end-into < 4) return null

  // Expand past touching cards but leave usable gaps between separate lanes.
  spans.sort((u,v)=>u[0]-v[0])
  for (const [min,max] of spans) if (min < right && max > right) right = max
  for (const [min,max] of spans.reverse()) if (min < left && max > left) left = min
  const lane = low-left < right-high ? left : right
  const sign = lane === right ? 1 : -1
  const direction = reverse ? -1 : 1
  const r = Math.min(12,out-start,end-into,Math.abs(into-out)/2,Math.abs(lane-a)/2,Math.abs(lane-b)/2)
  const p = (along:number, across:number) => vertical ? across+' '+along : along+' '+across
  const path = [
    'M'+p(start,a), 'L'+p(out-r,a), 'Q'+p(out,a)+' '+p(out,a+sign*r),
    'L'+p(out,lane-sign*r), 'Q'+p(out,lane)+' '+p(out+direction*r,lane),
    'L'+p(into-direction*r,lane), 'Q'+p(into,lane)+' '+p(into,lane-sign*r),
    'L'+p(into,b+sign*r), 'Q'+p(into,b)+' '+p(into+r,b), 'L'+p(end,b),
  ].join(' ')
  const middle = (out+into)/2
  return vertical ? [path,lane,middle] : [path,middle,lane]
}

type Box = Pick<DOMRect,'left' | 'top' | 'right' | 'bottom'>

/** Screen coordinates keep the label legible at low zoom. Never cover a card,
 * another +, or a handle just to make room for the shortcut. */
export function wireShortcutPosition(anchor: Box, bounds: Box, obstacles: Box[], vertical: boolean) {
  const x = (anchor.left + anchor.right)/2, y = (anchor.top + anchor.bottom)/2
  const gap = 5
  for (const [width, height] of [[74,28],[38,40]]) {
    const sides = [[anchor.right+gap,y-height/2],[anchor.left-width-gap,y-height/2]]
    const ends = [[x-width/2,anchor.bottom+gap],[x-width/2,anchor.top-height-gap]]
    for (const [left,top] of vertical ? [...sides,...ends] : [...ends,...sides]) {
      const right = left + width, bottom = top + height
      if (left < bounds.left+4 || right > bounds.right-4 || top < bounds.top+4 || bottom > bounds.bottom-4) continue
      if (obstacles.some(box=>left<box.right+3 && right>box.left-3 && top<box.bottom+3 && bottom>box.top-3)) continue
      return {x:left-anchor.left, y:top-anchor.top, width, height}
    }
  }
}

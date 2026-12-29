import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '@xyflow/react'
import { useEditorStore } from '../store/editorStore'
import { useStepActions } from './stepActions'
import { atButton } from './stepTargets'
import { wireShortcutPosition } from './wirePath'

/** The SVG wire and its + live in different React Flow layers. Follow both
 * with one shortcut, placed next to the + in the keyboard tab order. */
export function WireShortcut({canvas}: {canvas:RefObject<HTMLDivElement | null>}) {
  const [anchor,setAnchor] = useState<HTMLButtonElement>()
  useEffect(()=>{
    const root = canvas.current
    if (!root) return
    let timer: number
    const selector = '.fl-wire-actions,.react-flow__edge'
    const show = (event:Event) => {
      if (!(event.target instanceof Element) || (event instanceof PointerEvent && (event.buttons || event.pointerType==='touch'))) return
      const el = event.target.closest(selector)
      if (!el) return
      const id = el.getAttribute('data-id')
      const button = (id ? root : el).querySelector<HTMLButtonElement>(id
        ? '.fl-insert-step[data-edge="'+CSS.escape(id)+'"]' : '.fl-insert-step')
      if (!button) return
      clearTimeout(timer)
      setAnchor(button)
    }
    const leave = (event:Event) => {
      if (!(event.target instanceof Element) || !event.target.closest(selector)) return
      if (event instanceof FocusEvent && event.relatedTarget instanceof Element && !root.contains(event.relatedTarget)) {
        clearTimeout(timer)
        setAnchor(undefined)
        return
      }
      // Allow the pointer to cross the small gap between + and the shortcut.
      clearTimeout(timer)
      timer = window.setTimeout(()=>setAnchor(current=>
        current?.parentElement?.matches(':hover,:focus-within') ? current : undefined),180)
    }
    root.addEventListener('pointerover',show)
    root.addEventListener('pointerout',leave)
    root.addEventListener('focusin',show)
    root.addEventListener('focusout',leave)
    return ()=>{
      clearTimeout(timer)
      root.removeEventListener('pointerover',show)
      root.removeEventListener('pointerout',leave)
      root.removeEventListener('focusin',show)
      root.removeEventListener('focusout',leave)
    }
  },[canvas])
  return anchor && canvas.current && <ShortcutButton canvas={canvas.current} anchor={anchor}/>
}

function ShortcutButton({canvas,anchor}: {canvas:HTMLDivElement;anchor:HTMLButtonElement}) {
  const steps = useStepActions()
  const transform = useStore(s=>s.transform)
  const nodes = useEditorStore(s=>s.nodes)
  const edges = useEditorStore(s=>s.edges)
  const vertical = useEditorStore(s=>s.layoutDirection==='TB')
  const [position,setPosition] = useState<ReturnType<typeof wireShortcutPosition>>()
  const host = anchor.parentElement
  const id = anchor.dataset.edge
  const available = host && canvas.contains(anchor) && edges.some(e=>e.id===id && !e.selected)
  useLayoutEffect(()=>{
    if (!available) return
    const place = ()=>{
      const bounds = canvas.getBoundingClientRect()
      const obstacles = Array.from(canvas.querySelectorAll(
        '.react-flow__node:not(.react-flow__node-annogroup), .react-flow__handle, .react-flow__panel, .fl-wire-label, .fl-wire-actions, .fl-cut-wire, .fl-step-tail, .fl-rejoin, .fl-selection-toolbar, .fl-pick-note, .fl-add-start'
      ),el=>el.getBoundingClientRect())
      setPosition(wireShortcutPosition(anchor.getBoundingClientRect(),{
        left:Math.max(0,bounds.left),right:Math.min(innerWidth,bounds.right),
        top:Math.max(0,bounds.top),bottom:Math.min(innerHeight,bounds.bottom),
      },obstacles,vertical))
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(canvas)
    return ()=>observer.disconnect()
  },[anchor,available,canvas,vertical,transform,nodes,edges])
  if (!position || !id || !host || !available) return null
  const {x,y,width,height} = position
  return createPortal(<button type="button" className="fl-change-wire" aria-haspopup="dialog"
    style={{width,height,transform:'scale('+1/transform[2]+') translate('+x+'px,'+y+'px)'}}
    onClick={e=>{
      e.stopPropagation()
      anchor.focus({preventScroll:true})
      steps.editWire(atButton(anchor),id)
    }}>연결 변경</button>,host)
}

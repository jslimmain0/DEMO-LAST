import { useEffect, useId, type RefObject } from 'react'
import { useStoreApi } from '@xyflow/react'
import './node-text-peek.css'

const labels = '.fl-task-header .fl-task-title, .fl-task-header .fl-task-subtitle'

function clipped(el: Element) {
  return el.clientWidth > 0 && el.scrollWidth > el.clientWidth
}

function caption(label: HTMLElement) {
  // Mock 이름과 경로는 각각 말줄임 처리된다. 카드 전체나 title 속성, 원본 설정은 읽지 않는다.
  if (!clipped(label) && !Array.from(label.querySelectorAll('.fl-task-mock > span, .fl-task-mock > code')).some(clipped)) return ''
  const text = label.innerText.trim().replace(/(\/\/)[^/?#]*@/g, '$1')
  // 직접 입력한 제목에도 URL이 있을 수 있다. 일반 질문의 물음표는 유지한다.
  const cut = text.search(/\?[^\s?#=]+=/)
  const display = cut === -1 ? text : text.slice(0, cut)
  return display.replace(/\S+/g, word => word.includes('/') ? word.split(/[?#]/, 1)[0] : word)
}

/** One delayed, unscaled tooltip per canvas. Only measure the hovered line
 * or the focused card's labels, never the full graph. */
export function attachNodeTextPeek(canvas: HTMLElement, id: string, store: ReturnType<typeof useStoreApi>) {
  let anchor: HTMLElement | undefined
  let node: HTMLElement | undefined
  let timer: number | undefined
  const tip = document.createElement('div')
  tip.id = id
  tip.className = 'fl-node-text-peek'
  tip.setAttribute('role', 'tooltip')

  const hide = () => {
    if (!anchor) return
    clearTimeout(timer)
    if (tip.isConnected) {
      tip.remove()
      tip.textContent = ''
      const refs = node?.getAttribute('aria-describedby')?.split(/\s+/).filter(ref => ref !== id)
      if (refs?.length) node?.setAttribute('aria-describedby', refs.join(' '))
      else node?.removeAttribute('aria-describedby')
    }
    anchor = node = undefined
  }
  const schedule = (target: HTMLElement, card: HTMLElement) => {
    hide()
    node = card
    anchor = target
    timer = window.setTimeout(() => {
      if (!canvas.contains(target)) return hide()
      const lines = target === card ? Array.from(card.querySelectorAll<HTMLElement>(labels)) : [target]
      const text = lines.map(caption).filter(Boolean).join('\n')
      if (!text) return hide()

      tip.textContent = text
      document.body.append(tip)
      const box = card.getBoundingClientRect()
      const { width, height } = tip.getBoundingClientRect()
      const above = box.top - height - 8
      const top = above >= 8 ? above : box.bottom + 8
      const left = (box.left + box.right - width) / 2
      tip.style.left = Math.max(8, Math.min(left, innerWidth - width - 8)) + 'px'
      tip.style.top = Math.max(8, Math.min(top, innerHeight - height - 8)) + 'px'
      const refs = card.getAttribute('aria-describedby')
      card.setAttribute('aria-describedby', refs ? refs + ' ' + id : id)
    }, 350)
  }
  const controller = new AbortController()
  const options = { signal: controller.signal, capture: true }
  canvas.addEventListener('pointerover', event => {
    if (event.buttons || event.pointerType === 'touch' || !(event.target instanceof Element)) return
    const label = event.target.closest<HTMLElement>(labels)
    const card = label?.closest<HTMLElement>('.react-flow__node')
    if (label && card && anchor !== label) schedule(label, card)
  }, options)
  canvas.addEventListener('pointerout', event => {
    if (!anchor || anchor === node || (event.relatedTarget instanceof Element && anchor.contains(event.relatedTarget))) return
    hide()
  }, options)
  canvas.addEventListener('focusin', event => {
    const card = event.target
    if (card instanceof HTMLElement && card.matches('.react-flow__node:focus-visible')) schedule(card, card)
  }, options)
  canvas.addEventListener('focusout', hide, options)
  window.addEventListener('pointermove', () => {
    if (anchor && anchor === node) hide()
  }, options)
  window.addEventListener('keydown', event => {
    if (tip.isConnected && event.key === 'Escape' && (event.target === document.body || event.target === node)) event.preventDefault()
    hide()
  }, options)
  for (const type of ['pointerdown', 'wheel', 'scroll', 'resize', 'blur']) window.addEventListener(type, hide, options)
  const unsubscribe = store.subscribe((state, prev) => {
    if (state.transform !== prev.transform || state.nodes !== prev.nodes || state.width !== prev.width || state.height !== prev.height) hide()
  })
  return () => {
    hide()
    controller.abort()
    unsubscribe()
  }
}

export function useNodeTextPeek(canvas: RefObject<HTMLDivElement | null>, enabled: boolean) {
  const store = useStoreApi()
  const id = useId()
  useEffect(() => {
    if (enabled && canvas.current) return attachNodeTextPeek(canvas.current, id, store)
  }, [canvas, enabled, id, store])
}

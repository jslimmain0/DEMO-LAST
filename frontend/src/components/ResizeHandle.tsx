import type { CSSProperties, KeyboardEvent as RKeyboardEvent, PointerEvent as RPointerEvent } from 'react'
import { useCallback, useEffect, useRef } from 'react'

type DragEventName = 'pointermove' | 'pointerup' | 'pointercancel'
interface DragTarget {
  addEventListener(type: DragEventName, listener: (event: PointerEvent) => void): void
  removeEventListener(type: DragEventName, listener: (event: PointerEvent) => void): void
}

// 패널 사이에 끼우는 드래그 리사이즈 손잡이. axis='x'면 너비, 'y'면 높이를 조절한다.
// sign: 포인터 이동 방향 대비 크기가 커지는 방향(+1=오른쪽/아래로 끌수록 커짐, -1=왼쪽/위로 끌수록 커짐).
// setPointerCapture 로 드래그를 손잡이 요소에 고정 → 캔버스 위/창 밖/취소(pointercancel)에서도 안전하게 종료.
export function ResizeHandle({
  axis,
  sign,
  size,
  min,
  max,
  defaultSize,
  onResize,
  onResizeEnd,
  ariaLabel,
}: {
  axis: 'x' | 'y'
  sign: 1 | -1
  size: number
  min: number
  max: number
  defaultSize?: number // 더블클릭 시 되돌아갈 기본 크기
  onResize: (next: number) => void
  onResizeEnd?: (next: number) => void
  ariaLabel?: string
}) {
  const clamp = (v: number) => Math.min(max, Math.max(min, v))
  const cleanupRef = useRef<(() => void) | null>(null)

  // 드래그 중 컴포넌트가 언마운트되어도 전역 커서/리스너가 남지 않도록 마지막에 정리
  useEffect(() => () => cleanupRef.current?.(), [])

  const onPointerDown = useCallback(
    (e: RPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || cleanupRef.current) return
      e.preventDefault()
      const el = e.currentTarget
      el.focus({ preventScroll: true })
      const pointerId = e.pointerId
      let target: DragTarget = el
      try {
        el.setPointerCapture(pointerId)
      } catch {
        target = window
      }
      const start = axis === 'x' ? e.clientX : e.clientY
      const { cursor, userSelect } = document.body.style
      const startSize = size
      let last = startSize
      const move = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return
        const cur = axis === 'x' ? ev.clientX : ev.clientY
        const next = Math.min(max, Math.max(min, startSize + sign * (cur - start)))
        if (next === last) return
        last = next
        onResize(last)
      }
      const end = (ev: PointerEvent) => {
        if (ev.pointerId === pointerId) finish()
      }
      const finish = () => {
        if (cleanupRef.current !== finish) return
        cleanupRef.current = null
        target.removeEventListener('pointermove', move)
        target.removeEventListener('pointerup', end)
        target.removeEventListener('pointercancel', end)
        el.removeEventListener('lostpointercapture', end)
        window.removeEventListener('blur', finish)
        try {
          if (target === el) el.releasePointerCapture(pointerId)
        } catch {
          /* 브라우저에서 이미 해제한 경우 */
        }
        document.body.style.cursor = cursor
        document.body.style.userSelect = userSelect
        if (last !== startSize) onResizeEnd?.(last)
      }
      target.addEventListener('pointermove', move)
      target.addEventListener('pointerup', end)
      target.addEventListener('pointercancel', end)
      el.addEventListener('lostpointercapture', end)
      window.addEventListener('blur', finish)
      cleanupRef.current = finish
      document.body.style.cursor = axis === 'x' ? 'col-resize' : 'row-resize'
      document.body.style.userSelect = 'none'
    },
    [axis, sign, size, min, max, onResize, onResizeEnd],
  )

  const resize = (value: number) => {
    const next = clamp(value)
    onResize(next)
    onResizeEnd?.(next)
  }

  const resetSize = () => {
    if (defaultSize != null) resize(defaultSize)
  }

  const onKeyDown = (e: RKeyboardEvent<HTMLDivElement>) => {
    const { key } = e
    if (!key.startsWith('Arrow') && key !== 'Home' && key !== 'End' && key !== 'Enter') return
    e.preventDefault()
    e.stopPropagation()
    const step = sign * (e.shiftKey ? 32 : 8)
    if (key === 'Home') resize(min)
    else if (key === 'End') resize(max)
    else if (key === 'Enter') resetSize()
    else if (key === (axis === 'x' ? 'ArrowLeft' : 'ArrowUp')) resize(size - step)
    else if (key === (axis === 'x' ? 'ArrowRight' : 'ArrowDown')) resize(size + step)
  }

  // 분할선(::before)을 캔버스쪽 가장자리에 붙여, 손잡이(=패널 표면색)가 패널과 이어져 보이게 한다.
  const pin = axis === 'x' ? (sign === 1 ? 'right' : 'left') : 'top'

  return (
    <div
      className="fl-resize-handle"
      data-axis={axis}
      data-pin={pin}
      role="separator"
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-label={ariaLabel}
      aria-valuenow={Math.round(size)}
      aria-valuetext={`${Math.round(size)}픽셀`}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title={defaultSize != null ? '드래그로 크기 조절 · 더블클릭으로 기본 크기' : undefined}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={resetSize}
      style={axis === 'x' ? handleX : handleY}
    />
  )
}

const handleBase: CSSProperties = { flexShrink: 0, position: 'relative', zIndex: 5, touchAction: 'none', background: 'var(--fl-surface)' }
const handleX: CSSProperties = { ...handleBase, width: 10, alignSelf: 'stretch', cursor: 'col-resize' }
const handleY: CSSProperties = { ...handleBase, height: 10, cursor: 'row-resize' }

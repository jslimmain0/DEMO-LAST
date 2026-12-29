type Rect = { x: number; y: number; width: number; height: number }
type Viewport = { x: number; y: number; zoom: number }

/** 화면 경계 밖의 선택만 이동한다. 큰 노드는 읽기 시작점인 좌상단을 우선한다. */
export function revealNodeTranslation(node: Rect, canvas: { width: number; height: number }, margin = 24) {
  const axis = (start: number, size: number, available: number) => {
    const remaining = available - size
    if (remaining < 0) return Math.min(margin, available / 4) - start
    const inset = Math.min(margin, remaining / 2)
    return Math.max(inset, Math.min(start, remaining - inset)) - start
  }
  return { x: axis(node.x, node.width, canvas.width), y: axis(node.y, node.height, canvas.height) }
}

/** 패널을 조절할 때 여백부터 줄이고, 카드 자체가 잘릴 때만 축소한다. */
export function revealNodeViewport(node: Rect, canvas: { width: number; height: number }, viewport: Viewport, allowZoom: boolean): Viewport | null {
  if (canvas.width <= 0 || canvas.height <= 0 || node.width <= 0 || node.height <= 0) return null
  // 선택 테두리에 4px를 남기고 React Flow의 기본 최소 배율을 지킨다.
  const fit = (size: number, available: number) => size > available ? (available - 8) / size : 1
  const scale = allowZoom ? Math.min(fit(node.width, canvas.width), fit(node.height, canvas.height)) : 1
  const zoom = Math.min(viewport.zoom, Math.max(0.5, viewport.zoom * scale))
  const ratio = zoom / viewport.zoom
  const move = revealNodeTranslation({ ...node, width: node.width * ratio, height: node.height * ratio }, canvas)
  if (ratio === 1 && !move.x && !move.y) return null
  // 노드의 화면상 좌상단을 기준으로 배율과 이동을 한 번에 반영한다.
  return {
    x: viewport.x + move.x + (node.x - viewport.x) * (1 - ratio),
    y: viewport.y + move.y + (node.y - viewport.y) * (1 - ratio),
    zoom,
  }
}

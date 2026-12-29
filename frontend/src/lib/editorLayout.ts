interface EditorLayoutInput {
  width: number
  height: number
  paletteVisible: boolean
  property: 'absent' | 'collapsed' | 'open'
  paletteW: number
  propertyW: number
  runH: number
}

const handle = 10 // ResizeHandle
const strip = 22 // 접힌 패널의 펼치기 버튼
const canvasMin = 320

// 저장한 크기는 그대로 두고, 헤더 아래의 실제 편집 영역에 맞게 표시 크기만 계산한다.
export function editorLayout(input: EditorLayoutInput) {
  const width = Math.floor(input.width)
  const narrowEditor = width < 1100
  const resizeProperty = width > 400 + handle
  const space = width - canvasMin

  // 도킹 시 팔레트를 먼저 줄인다. 서랍은 캔버스 위에 표시하며 작은 화면은 전체 폭을 쓴다.
  const maxPropertyW = narrowEditor
    ? width - (resizeProperty ? handle : 0)
    : space - (input.paletteVisible ? 160 + handle : strip) - handle
  const propertyW = resizeProperty ? Math.min(maxPropertyW, Math.max(360, input.propertyW)) : width
  const right = input.property === 'open' ? propertyW + handle : input.property === 'collapsed' ? strip : 0
  const maxPaletteW = narrowEditor ? Math.min(width, 200) : Math.min(600, Math.floor(width * 0.45), space - right - handle)
  const paletteW = narrowEditor ? maxPaletteW : Math.min(maxPaletteW, Math.max(160, input.paletteW))

  const maxRunH = Math.max(120, Math.min(600, Math.floor(input.height) - canvasMin - handle))
  const runH = Math.min(maxRunH, Math.max(120, input.runH))
  return { narrowEditor, resizeProperty, paletteW, maxPaletteW, propertyW, maxPropertyW, runH, maxRunH }
}

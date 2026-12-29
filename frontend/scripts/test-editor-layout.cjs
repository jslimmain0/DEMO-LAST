const assert = require('node:assert/strict')
const { getEventListeners } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function load(fileName, context = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../src', fileName), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    fileName,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  })
  const exports = {}
  vm.runInNewContext(outputText, { exports, ...context }, { filename: fileName })
  return exports
}

const { editorLayout } = load('lib/editorLayout.ts')
// A read-only canvas must not even enter the two-click connection state.
let connectionsEnabled = false
const { StepHandle } = load('canvas/StepButtons.tsx', {
  require: name => ({
    '@xyflow/react': { Handle: 'port' },
    'react/jsx-runtime': require('react/jsx-runtime'),
    './stepActions': { useStepActions: () => ({ enabled: connectionsEnabled }) },
  })[name],
})
for (connectionsEnabled of [false, true]) {
  const { props } = StepHandle({ id: 'true', type: 'source', position: 'bottom' })
  assert.equal(props.id, 'true')
  for (const field of ['isConnectable', 'isConnectableStart', 'isConnectableEnd']) {
    assert.equal(props[field], connectionsEnabled)
  }
}
// A port click is handled before the enclosing React Flow node receives its selection event.
// A normal card click must still reach that selection handler.
const { stopPortSelection } = load('canvas/stepActions.ts', {
  require: () => ({ createContext: value => value }),
})
for (const port of [true, false]) {
  let stopped = false
  stopPortSelection({
    target: { closest: selector => port && selector === '.react-flow__handle' },
    stopPropagation: () => { stopped = true },
  })
  assert.equal(stopped, port)
}
const preferred = Object.freeze({ paletteVisible: true, property: 'open', paletteW: 450, propertyW: 960, runH: 580 })
const fit = (width, overrides) => editorLayout({ ...preferred, width, height: 980, ...overrides })
const wide = fit(1920)
assert.equal(wide.propertyW, 960)
assert.equal(wide.paletteW, 450)
assert.equal(fit(1920, { propertyW: 10 }).propertyW, 360)
const docked = fit(1100, { height: 650 })
assert.equal(docked.narrowEditor, false)
assert.equal(docked.paletteW, 160)
assert.equal(docked.propertyW, 600)
assert.equal(docked.runH, 320)
assert.equal(fit(1100, { paletteVisible: false }).propertyW, 748)
assert.equal(fit(1100, { property: 'collapsed' }).paletteW, 450)
assert.equal(fit(1100, { property: 'absent' }).paletteW, 450)
for (const width of [1024, 768, 411]) {
  const drawer = fit(width)
  assert.ok(drawer.narrowEditor && drawer.resizeProperty)
  assert.equal(drawer.propertyW, Math.min(width - 10, preferred.propertyW))
}
for (const width of [410, 360, 320]) {
  assert.equal(fit(width).resizeProperty, false)
  assert.equal(fit(width).propertyW, width)
}
assert.deepEqual(fit(1920), wide)
for (const width of [768, 850, 1024, 1060, 1100, 1400]) {
  const layout = fit(width, { propertyW:400 })
  assert.equal(layout.propertyDrawer,false, 'a selected card must stay outside the inspector at width '+width)
}
assert.equal(fit(850, {propertyW:790}).propertyDrawer,true, 'an expanded inspector can take the full narrow screen')
assert.equal(fit(640, {propertyW:400}).propertyDrawer,true)

// Reproject the measured card through React Flow's new pan and zoom.
const { revealNodeViewport } = load('canvas/revealNode.ts')
const viewport = { x: -175, y: 80, zoom: 1.25 }
for (const [width, height] of [[1100, 650], [1440, 900]]) {
  const layout = fit(width, { height, propertyW: 1200 })
  const canvas = {
    width: width - layout.paletteW - layout.propertyW - 20, // two splitters
    height: height - layout.runH - 10 - 144, // splitter and minimap clearance
  }
  assert.equal(canvas.width, 320)
  for (const card of [
    { x: 660, y: -50, width: 332 * viewport.zoom, height: 100 },
    { x: -90, y: 470, width: 300, height: 260 },
    { x: 100, y: 110, width: 312, height: 100 },
  ]) {
    const next = revealNodeViewport(card, canvas, viewport, true)
    assert.ok(next)
    const ratio = next.zoom / viewport.zoom
    const x = next.x + (card.x - viewport.x) * ratio
    const y = next.y + (card.y - viewport.y) * ratio
    assert.ok(x >= 3.99 && x + card.width * ratio <= canvas.width - 3.99)
    assert.ok(y >= 3.99 && y + card.height * ratio <= canvas.height - 3.99)
    if (card.width <= canvas.width && card.height <= canvas.height) assert.equal(ratio, 1)
  }
}
const stage = { width: 320, height: 180 }
const visible = { x: 4, y: 40, width: 312, height: 100 }
assert.equal(revealNodeViewport(visible, stage, viewport, true), null)
assert.equal(revealNodeViewport(visible, { width: 0, height: 0 }, viewport, true), null)
const oversized = { ...visible, width: 1200 }
assert.equal(revealNodeViewport(oversized, stage, viewport, true).zoom, 0.5)
assert.equal(revealNodeViewport(oversized, stage, viewport, false).zoom, viewport.zoom)

const window = new EventTarget()
const initialStyle = { cursor: 'auto', userSelect: 'text' }
const style = { ...initialStyle }
let unmount
const react = {
  useRef: current => ({ current }),
  useEffect: setup => { unmount = setup() },
  useCallback: fn => fn,
}
const { ResizeHandle } = load('components/ResizeHandle.tsx', {
  window, document: { body: { style } },
  require: name => name === 'react' ? react : require(name),
})
const changes = [], saves = []
const { props } = ResizeHandle({
  axis: 'x', sign: -1, size: docked.propertyW, max: docked.maxPropertyW, min: 360, defaultSize: 400,
  onResize: size => changes.push(size), onResizeEnd: size => saves.push(size),
})
assert.equal(props.role, 'separator')
assert.equal(props.tabIndex, 0)
assert.equal(props['aria-valuemax'], 600)
for (const [key, shiftKey = false] of [['ArrowLeft'], ['ArrowRight'], ['ArrowRight', true], ['ArrowUp'], ['Home'], ['End'], ['Enter']]) {
  const event = Object.assign(new Event('keydown', { cancelable: true }), { key, shiftKey })
  props.onKeyDown(event)
  assert.ok(event.defaultPrevented && event.cancelBubble, key)
}
props.onDoubleClick()
assert.deepEqual(changes, [600, 592, 568, 360, 600, 400, 400])
assert.deepEqual(saves, changes)
changes.length = saves.length = 0

const handle = new EventTarget()
let captured, focused
handle.focus = () => { focused = true }
handle.setPointerCapture = id => { captured = id }
handle.releasePointerCapture = id => { if (id === captured) captured = undefined }
const down = () => props.onPointerDown({ button: 0, pointerId: 1, currentTarget: handle, clientX: 100, preventDefault() {} })
const fire = (target, type, clientX, pointerId = 1) => target.dispatchEvent(Object.assign(new Event(type), { clientX, pointerId }))
function checkCleanup() {
  assert.equal(captured, undefined)
  assert.deepEqual(style, initialStyle)
  for (const target of [window, handle]) {
    for (const type of ['pointermove', 'pointerup', 'pointercancel', 'lostpointercapture', 'blur']) {
      assert.equal(getEventListeners(target, type).length, 0, type)
    }
  }
}

// A click or cancellation at the fitted size must not overwrite the wider preference.
for (const type of ['pointerup', 'pointercancel']) {
  down()
  fire(handle, type, 100)
  checkCleanup()
}
assert.deepEqual(saves, [])
down()
assert.ok(focused)
assert.equal(captured, 1)
fire(handle, 'pointermove', 170, 2)
fire(handle, 'pointerup', 170, 2)
fire(handle, 'pointermove', 500)
fire(handle, 'pointermove', 150)
assert.deepEqual(changes, [360, 550])
assert.deepEqual(saves, [])
captured = undefined
fire(handle, 'lostpointercapture', 150)
checkCleanup()
fire(handle, 'pointerup', 150)
assert.deepEqual(saves, [550])

down()
fire(handle, 'pointermove', 220)
fire(handle, 'pointerup', 220)
checkCleanup()
assert.deepEqual(saves, [550, 480])

handle.setPointerCapture = () => { throw new Error('capture unavailable') }
down()
fire(window, 'pointermove', 200)
fire(window, 'blur')
checkCleanup()
assert.deepEqual(saves, [550, 480, 500])
down()
unmount()
checkCleanup()
console.log('Editor layout and resize handle passed')

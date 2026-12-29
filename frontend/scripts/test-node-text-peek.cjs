const assert = require('node:assert/strict')
const { test } = require('node:test')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

const read = file => readFileSync(path.resolve(__dirname, '../src/canvas', file), 'utf8')
const code = ts.transpileModule(read('useNodeTextPeek.ts'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

// Exercise the delegated handlers with deterministic layout, input and clock.
class Element extends EventTarget {
  attrs = new Map()
  children = []
  style = {}
  clientWidth = 140
  scrollWidth = 140
  contains(other) { return this === other || this.children.some(child => child.contains(other)) }
  closest(selector) { return selector === '.react-flow__node' ? this.card : selector.includes(this.label) ? this : null }
  matches(selector) { return selector === '.react-flow__node:focus-visible' && this.focused }
  querySelectorAll() { return this.children }
  getAttribute(key) { return this.attrs.get(key) ?? null }
  setAttribute(key, value) { this.attrs.set(key, value) }
  removeAttribute(key) { this.attrs.delete(key) }
  remove() { this.isConnected = false }
  append(child) { child.isConnected = true }
  getBoundingClientRect() { return this.rect }
  fire(type, options = {}) {
    const event = new Event(type, { cancelable: true })
    for (const [key, value] of Object.entries(options)) Object.defineProperty(event, key, { value })
    this.dispatchEvent(event)
    return event
  }
}

function fixture() {
  const window = new Element(), canvas = new Element(), card = new Element(), tip = new Element()
  const title = new Element(), subtitle = new Element()
  canvas.children = [card]
  card.children = [title, subtitle]
  title.card = subtitle.card = card
  title.label = '.fl-task-title'
  subtitle.label = '.fl-task-subtitle'
  title.innerText = '결제 요청을 승인한 고객에게 응답 보내기'
  subtitle.innerText = 'https://shop.test/orders'
  title.scrollWidth = 250
  card.rect = { left: 100, right: 400, top: 160, bottom: 222 }
  tip.rect = { width: 260, height: 52 }
  card.setAttribute('aria-describedby', 'react-flow-description')
  const document = { body: new Element(), createElement: () => tip }
  let timer, notify
  const store = { subscribe(fn) { notify = fn; return () => { notify = undefined } } }
  window.setTimeout = (fn, delay) => {
    assert.equal(delay, 350)
    return timer = fn
  }
  const api = {}
  new Function('exports', 'require', 'document', 'window', 'HTMLElement', 'Element', 'innerWidth', 'innerHeight', 'clearTimeout', code)(
    api, () => ({}), document, window, Element, Element, 480, 320, fn => { if (fn === timer) timer = undefined })
  const dispose = api.attachNodeTextPeek(canvas, 'peek', store)
  const tick = () => { const run = timer; timer = undefined; run?.(); return tip.isConnected ? tip.textContent : null }
  const hover = (target, props) => canvas.fire('pointerover', { target, ...props })
  const focus = () => { card.focused = true; canvas.fire('focusin', { target: card }) }
  return { canvas, card, tip, title, subtitle, window, hover, focus, tick, dispose, update: change => notify?.(change, {}) }
}

test('마우스를 올린 줄만 지연 표시하고 짧은 줄과 터치, 드래그는 무시한다', () => {
  const { canvas, title, subtitle, tip, tick, hover, dispose } = fixture()
  hover(subtitle)
  assert.equal(tick(), null)
  hover(title, { pointerType: 'touch' })
  hover(title, { buttons: 1 })
  assert.equal(tick(), null)
  hover(title)
  assert.ok(!tip.isConnected)
  assert.equal(tick(), title.innerText)
  assert.equal(tip.getAttribute('role'), 'tooltip')
  canvas.fire('pointerout')
  assert.equal(tick(), null)
  dispose()
})

test('기존 키보드 초점에서 잘린 줄만 함께 읽고 Esc로 원래 설명을 복원한다', () => {
  const { card, title, subtitle, focus, tick, window, dispose } = fixture()
  focus()
  assert.equal(tick(), title.innerText)
  subtitle.children = [{ clientWidth: 50, scrollWidth: 120 }]
  focus()
  assert.equal(tick(), title.innerText + '\n' + subtitle.innerText)
  assert.equal(card.getAttribute('aria-describedby'), 'react-flow-description peek')
  assert.ok(window.fire('keydown', { key: 'Escape', target: card }).defaultPrevented)
  assert.equal(tick(), null)
  assert.equal(card.getAttribute('aria-describedby'), 'react-flow-description')
  assert.ok(!window.fire('keydown', { key: 'Escape', target: card }).defaultPrevented)
  dispose()
})

test('표시한 텍스트만 사용하고 URL 인증 정보, 쿼리, 숨긴 원본을 제외한다', () => {
  const { canvas, title, hover, tick, dispose } = fixture()
  title.title = title.textContent = '사용자 이름과 숨긴 원본 값'
  for (const [text, expected] of [
    ['결제를 계속할까요? 고객에게 묻기', '결제를 계속할까요? 고객에게 묻기'],
    ['HTTPS://user:{{password}}@shop.test/결제?token=value#secret', 'HTTPS://shop.test/결제'],
    ['GET /orders?key=private', 'GET /orders'],
    ['확인할까요? https://shop.test/orders?key=private', '확인할까요? https://shop.test/orders'],
    ['응답 → /orders#secret', '응답 → /orders'],
  ]) {
    title.innerText = text
    hover(title)
    assert.equal(tick(), expected)
    canvas.fire('pointerout')
  }
  dispose()
})

test('팬, 줌, 이동, 스크롤과 화면 종료 시 예약 및 열린 말풍선을 닫는다', () => {
  const f = fixture()
  for (const close of [
    () => f.update({ transform: [1, 2, 0.6] }), () => f.update({ nodes: [] }),
    () => f.canvas.fire('focusout'), ...['pointerdown', 'pointermove', 'wheel', 'scroll', 'blur', 'resize'].map(type => () => f.window.fire(type)),
  ]) {
    f.focus()
    close()
    assert.equal(f.tick(), null)
    f.focus()
    assert.ok(f.tick())
    close()
    assert.equal(f.tick(), null)
  }
  f.focus()
  f.dispose()
  f.focus()
  assert.equal(f.tick(), null)
})

test('화면 가장자리에서 위치를 바꾸고 카드와 포인터 상호작용을 유지한다', () => {
  const { card, focus, tick, tip, dispose } = fixture()
  card.rect = { left: -60, right: 260, top: 12, bottom: 82 }
  focus()
  tick()
  assert.deepEqual(tip.style, { left: '8px', top: '90px' })
  card.rect = { left: 300, right: 520, top: 232, bottom: 302 }
  focus()
  tick()
  assert.deepEqual(tip.style, { left: '212px', top: '172px' })
  assert.match(read('node-text-peek.css'), /pointer-events:\s*none/)
  for (const name of ['NodeCard', 'SwitchNode', 'BranchNode', 'ConditionCaption']) {
    assert.doesNotMatch(read(name + '.tsx'), /className="fl-task-(title|subtitle)[^"]*"[^>]* title=/)
  }
  dispose()
})

// Actual TokenInput/KeyValueEditor events; DOM reads and IME commits are counted without a browser.
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
let rendering, layoutReads = 0, rebuilds = 0, frameId = 0
const frames = new Map()
class TextNode { constructor(value) { this.nodeType = 3; this.nodeValue = value; this.parent = null } get textContent() { return this.nodeValue } }
class Element {
  constructor(tag) { this.nodeType = 1; this.tagName = tag.toUpperCase(); this.childNodes = []; this.dataset = {}; this.style = {}; this.events = {} }
  get firstChild() { return this.childNodes[0] }
  get lastChild() { return this.childNodes.at(-1) }
  get scrollWidth() { layoutReads++; return 160 }
  get clientWidth() { layoutReads++; return 100 }
  get textContent() { return this.childNodes.map(node => node.textContent).join('') }
  set textContent(value) { rebuilds++; this.childNodes = []; if (value) this.appendChild(new TextNode(value)) }
  appendChild(node) { node.parent = this; this.childNodes.push(node); return node }
  append(...nodes) { nodes.forEach(node => this.appendChild(node)) }
  insertBefore(node, next) { node.parent = this; this.childNodes.splice(this.childNodes.indexOf(next), 0, node) }
  contains(node) { return this === node || this.childNodes.some(child => child === node || child.contains?.(node)) }
  setAttribute() {}
  addEventListener(name, handler) { this.events[name] = handler }
  removeEventListener(name) { delete this.events[name] }
  remove() { if (this.parent) this.parent.childNodes.splice(this.parent.childNodes.indexOf(this), 1) }
  focus() { document.activeElement = this }
}
let selection = null
const document = { createElement: tag => new Element(tag), createTextNode: value => new TextNode(value) }
const sameDeps = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]))
const react = {
  useState(initial) { const i = rendering.index++; const slot = rendering.slots[i] ??= { value: typeof initial === 'function' ? initial() : initial }; return [slot.value, next => { slot.value = typeof next === 'function' ? next(slot.value) : next }] },
  useRef(initial) { return react.useMemo(() => ({ current: initial }), []) },
  useMemo(make, deps) { const i = rendering.index++; if (!rendering.slots[i] || !sameDeps(rendering.slots[i].deps, deps)) rendering.slots[i] = { value: make(), deps }; return rendering.slots[i].value },
  useEffect(effect, deps) { const i = rendering.index++, previous = rendering.slots[i]; if (!previous || !sameDeps(previous.deps, deps)) { const slot = rendering.slots[i] = { deps }; rendering.effects.push(() => { previous?.cleanup?.(); slot.cleanup = effect() }) } },
}
const jsx = (type, props) => ({ type, props })
const modules = {
  react, 'react/jsx-runtime': { jsx, jsxs: jsx }, '../components/icons': { DataInsertIcon: 'icon' },
  './FieldLinks': { FieldLinks: 'field-links' },
  '../canvas/graphAdapter': { asGraphNode: value => value }, '../canvas/nodeMeta': { catColor: () => '#333', typeIcon: () => 'node' },
  '../store/editorStore': { useEditorStore: { getState: () => ({ nodes: [] }) } }, './BindingPicker': { BindingPicker: 'picker' },
  '../binding/BindingChip': { BindingChip: 'chip' }, '../components/Modal': { Modal: 'modal' }, '../lib/ids': { newId: () => 'new-row' }, '../design/ui': { ui: {} }, './field-layout.css': {},
}
function load(file) {
  const exported = {}
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
  vm.runInNewContext(code, {
    exports: exported, require: name => { if (!(name in modules)) throw new Error(`Missing fixture: ${name}`); return modules[name] },
    HTMLElement: Element, Node: { TEXT_NODE: 3 }, document, window: { getSelection: () => selection },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: callback => { const id = ++frameId; frames.set(id, callback); return id }, cancelAnimationFrame: id => frames.delete(id),
  })
  return exported
}
function walk(node, predicate, result = []) {
  if (Array.isArray(node)) node.forEach(child => walk(child, predicate, result))
  else if (node && typeof node === 'object') { if (predicate(node)) result.push(node); walk(node.props?.children, predicate, result) }
  return result
}
function renderer(component) {
  const state = { slots: [], index: 0, effects: [] }
  return { render() {
    rendering = state; state.index = 0; state.effects = []
    const tree = component()
    const input = walk(tree, node => node.props?.role === 'textbox' && node.props?.ref)[0]
    if (input && !input.props.ref.current) input.props.ref.current = new Element('div')
    rendering = null; state.effects.forEach(effect => effect())
    return { tree, input, root: input?.props.ref.current }
  }, unmount() { state.slots.forEach(slot => slot?.cleanup?.()) } }
}
function flushFrames() { for (const [id, callback] of [...frames]) { frames.delete(id); callback() } }
modules['../lib/textHistory'] = load('lib/textHistory.ts')
modules['./tokenSelection'] = load('binding/tokenSelection.ts')
modules['../lib/tokenGrammar'] = load('lib/tokenGrammar.ts')
const { TokenInput } = modules['../binding/TokenInput'] = load('binding/TokenInput.tsx')
modules['../lib/bulkPaste'] = load('lib/bulkPaste.ts')
const { KeyValueEditor } = load('panels/KeyValueEditor.tsx')

let value = '시작', emitted = []
const editor = renderer(() => TokenInput({ value, placeholder: '값 안내', onChange: next => { value = next; emitted.push(next) }, sources: [] }))
let view = editor.render()
flushFrames(); layoutReads = 0; rebuilds = 0
const textNode = view.root.firstChild
const range = { startContainer: textNode, cloneRange() { return this } }
selection = { rangeCount: 1, getRangeAt: () => range }
for (const text of ['시작a', '시작ab', '시작abc']) {
  textNode.nodeValue = text; view.input.props.onInput(); view = editor.render()
  assert.equal(view.root.firstChild, textNode, 'parent echoes must preserve the text node and caret range')
  assert.equal(selection.getRangeAt(0), range)
}
assert.equal(layoutReads, 0, 'typing must not synchronously read scrollWidth/clientWidth')
assert.equal(frames.size, 1, 'multiple input events share one overflow measurement')
assert.equal(rebuilds, 0)
flushFrames(); assert.equal(layoutReads, 2)
assert.deepEqual(emitted, ['시작a', '시작ab', '시작abc'])
view.input.props.onInput(); assert.equal(emitted.length, 3, 'duplicate browser input events do not re-emit unchanged values')

emitted = []; view.input.props.onCompositionStart()
for (const text of ['ㅎ', '하', '한글']) { textNode.nodeValue = text; view.input.props.onInput(); view.input.props.onKeyUp() }
let prevented = 0
view.input.props.onKeyDown({ key: 'Enter', keyCode: 229, nativeEvent: { isComposing: true }, preventDefault: () => prevented++ })
assert.equal(prevented, 0, 'IME confirmation Enter must remain available to the browser')
assert.equal(emitted.length, 0, 'IME intermediate syllables do not trigger parent graph updates')
value = 'external old value'; view = editor.render()
assert.equal(view.root.firstChild, textNode, 'external values must not replace the composing DOM')
view.input.props.onCompositionEnd(); view.input.props.onInput(); view = editor.render()
assert.deepEqual(emitted, ['한글'])
assert.equal(view.root.firstChild, textNode)
view.input.props.onKeyDown({ key: 'Enter', keyCode: 13, nativeEvent: { isComposing: false }, preventDefault: () => prevented++ })
assert.equal(prevented, 1, 'ordinary Enter keeps the single-line contract')

selection = null
view.input.props.onPaste({ preventDefault() {}, clipboardData: { getData: () => '{{ 주문번호@body }}\n끝' } })
assert.equal(value, '한글{{ 주문번호@body }} 끝', 'plain-text paste preserves Unicode token syntax and flattens newlines')
const chip = view.root.childNodes.find(node => node.dataset?.token)
assert.equal(chip.dataset.token, '{{ 주문번호@body }}')
let clipboard
selection = { rangeCount: 1, isCollapsed: false, getRangeAt: () => ({ commonAncestorContainer: view.root, cloneContents: () => { const holder = new Element('div'); holder.append(...view.root.childNodes); return holder }, deleteContents: () => { view.root.textContent = '' } }) }
view.input.props.onCopy({ preventDefault() {}, clipboardData: { setData: (_type, text) => { clipboard = text } } })
assert.equal(clipboard, '한글{{ 주문번호@body }} 끝', 'copy uses raw tokens, never the rendered chip label')
view.input.props.onCut({ preventDefault() {}, clipboardData: { setData: (_type, text) => { clipboard = text } } })
assert.equal(value, '')
assert.equal(clipboard, '한글{{ 주문번호@body }} 끝')
view = editor.render()
view.input.props.onCompositionStart(); view = editor.render()
assert.equal(walk(view.tree, node => node.type === 'span' && node.props.children === '값 안내').length, 0, 'placeholder hides while composing an initially empty field')
view.input.props.onCompositionEnd(); view = editor.render()
assert.equal(walk(view.tree, node => node.type === 'span' && node.props.children === '값 안내').length, 1, 'cancelling an empty composition restores the placeholder')
assert.ok(frames.size)
editor.unmount(); assert.equal(frames.size, 0, 'unmount cancels deferred DOM measurement')

selection = null
for (const trimPaste of [true, false]) {
  const url = 'https://orders.test/{{ 주문번호@entry }}?v=한+글&v=A%26B'
  let pasted
  const field = renderer(() => TokenInput({ value: '', trimPaste, onChange: next => { pasted = next }, sources: [] }))
  const { input, root } = field.render()
  input.props.onPaste({ preventDefault() {}, clipboardData: { getData: () => '  ' + url + '\r\n' } })
  assert.equal(pasted, trimPaste ? url : '  ' + url + ' ', 'only URL inputs discard surrounding paste whitespace')
  assert.equal(root.childNodes.find(node => node.dataset?.token)?.dataset.token, '{{ 주문번호@entry }}')
  field.unmount()
}

const rowChanges = [], rows = [{ id: 'row', key: '한글키', value: '값' }]
const fields = renderer(() => KeyValueEditor({ rows, sources: [], onChange: next => rowChanges.push(next) }))
const key = walk(fields.render().tree, node => node.props?.['data-field-key'] === 'row')[0]
key.props.onKeyDown({ key: 'Enter', keyCode: 229, nativeEvent: { isComposing: true }, preventDefault() {} })
assert.equal(rowChanges.length, 0, 'IME key confirmation must not append a field')
key.props.onKeyDown({ key: 'Enter', keyCode: 13, nativeEvent: { isComposing: false }, preventDefault() {} })
assert.equal(rowChanges[0].length, 2)
assert.equal(rowChanges[0][0], rows[0])
console.log('PASS: token typing batches layout reads, preserves caret DOM, commits IME once and skips echo/duplicate updates')
console.log('PASS: Unicode token paste/copy/cut remain exact; pending measurement cleans up; field Enter respects IME')

let readonlyChanges = 0
const readonly = renderer(() => TokenInput({ value: '읽기 전용{{ 주문번호@body }}', onChange: () => readonlyChanges++, sources: [], readOnly: true }))
const readView = readonly.render()
assert.equal(readView.input.props.contentEditable, false)
assert.equal(readView.input.props['aria-readonly'], true)
assert.equal(walk(readView.tree, node => node.props?.['aria-label'] === '데이터 삽입')[0].props.disabled, true)
const originalReadonlyValue = readView.root.childNodes.map(node => node.nodeValue ?? node.dataset?.token ?? '').join('')
readView.input.props.onInput()
readView.input.props.onPaste({ preventDefault() {}, clipboardData: { getData: () => '수정 시도' } })
selection = { rangeCount: 1, isCollapsed: false, getRangeAt: () => ({ commonAncestorContainer: readView.root, cloneContents: () => { const holder = new Element('div'); holder.append(...readView.root.childNodes); return holder }, deleteContents: () => { throw new Error('readonly cut deleted content') } }) }
readView.input.props.onCut({ preventDefault() {}, clipboardData: { setData: (_type, text) => { clipboard = text } } })
assert.equal(clipboard, '읽기 전용{{ 주문번호@body }}')
let clicksBlocked = 0
readView.input.props.onClickCapture({ target: { closest: () => ({}) }, preventDefault: () => clicksBlocked++, stopPropagation: () => clicksBlocked++ })
assert.equal(clicksBlocked, 2, 'readonly chips cannot remove themselves through their native click listener')
assert.equal(readView.root.childNodes.map(node => node.nodeValue ?? node.dataset?.token ?? '').join(''), originalReadonlyValue)
assert.equal(readonlyChanges, 0)
readonly.unmount()
console.log('PASS: readonly token fields preserve selection/copy while blocking input, paste, cut, token removal and insertion')

// Browser-style selection, including backward selections spanning chip nodes.
selection = {
  rangeCount: 1,
  setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset) {
    Object.assign(this, { anchorNode, anchorOffset, focusNode, focusOffset })
  },
  collapse(node, offset) { this.setBaseAndExtent(node, offset, node, offset) },
  getRangeAt() { return { startContainer: this.anchorNode, cloneRange() { return this } } },
}
let localValue = '앞{{ 주문번호@body }}뒤', localChanges = 0
const local = renderer(() => TokenInput({ value: localValue, onChange: next => {
  assert.equal(modules['../lib/textHistory'].isTextEdit(), true, 'local edits must not create graph history')
  localValue = next; localChanges++
}, sources: [] }))
let localView = local.render()
const localRoot = localView.root
function shortcut(code = 'KeyZ', shiftKey = false) {
  let prevented = false
  localView.input.props.onKeyDown({
    nativeEvent: { ctrlKey: true, code, key: code === 'KeyZ' ? 'ㅋ' : 'ㅛ', shiftKey },
    preventDefault() { prevented = true },
  })
  assert.equal(prevented, true, 'even an empty local stack must swallow undo/redo')
  localView = local.render()
}
function historyInput(inputType) {
  let prevented = false
  localRoot.events.beforeinput({ inputType, preventDefault() { prevented = true } })
  assert.equal(prevented, true)
  localView = local.render()
}
shortcut(); historyInput('historyRedo')
assert.equal(localChanges, 0)
selection.setBaseAndExtent(localRoot.lastChild, 1, localRoot.firstChild, 1)
localRoot.events.beforeinput({ inputType: 'insertText' })
localRoot.textContent = '앞X'
selection.collapse(localRoot.firstChild, 2)
localView.input.props.onInput({ nativeEvent: { inputType: 'insertText' } })
localView = local.render()
shortcut()
assert.equal(localValue, '앞{{ 주문번호@body }}뒤')
assert.equal(selection.anchorNode, localRoot.lastChild)
assert.equal(selection.focusNode, localRoot.firstChild)
assert.equal(selection.anchorOffset, 1)
assert.equal(selection.focusOffset, 1)
shortcut('KeyZ', true)
assert.equal(localValue, '앞X')
assert.equal(selection.focusOffset, 2)
historyInput('historyUndo')
const restoredChip = localRoot.childNodes[1]
restoredChip.lastChild.events.click({ preventDefault() {}, stopPropagation() {} })
assert.equal(document.activeElement, localRoot, 'chip removal focuses the owning input')
assert.equal(localValue, '앞뒤')
shortcut()
assert.equal(localRoot.childNodes[1].dataset.token, '{{ 주문번호@body }}')
shortcut('KeyY')
assert.equal(localValue, '앞뒤')
localView.input.props.onCompositionStart()
localRoot.textContent = '한글'
localView.input.props.onInput()
localView.input.props.onCompositionEnd()
assert.equal(localValue, '한글')
shortcut()
assert.equal(localValue, '앞뒤')
historyInput('historyRedo')
assert.equal(localValue, '한글')
localValue = '다른 노드'
localView = local.render()
shortcut(); historyInput('historyUndo')
assert.equal(localValue, '다른 노드', 'external updates invalidate previous local history')
walk(localView.tree, node => node.props?.['aria-label'] === '데이터 삽입')[0].props.onClick()
const picker = walk(local.render().tree, node => node.type === 'picker')[0]
picker.props.onPick({ key: 'id', sourceId: 'body' })
picker.props.onClose()
localView = local.render()
assert.equal(localValue, '다른 노드{{ id@body }}')
shortcut()
assert.equal(localValue, '다른 노드')
shortcut('KeyY')
assert.equal(localValue, '다른 노드{{ id@body }}')
assert.equal(selection.anchorNode, localRoot.lastChild)
assert.equal(selection.anchorOffset, 1, 'caret lands after the trailing zero-width pad')
selection = null
localView.input.props.onPaste({ preventDefault() {}, clipboardData: { getData: () => ' {{ item@body }}' } })
assert.equal(localValue, '다른 노드{{ id@body }} {{ item@body }}')
shortcut()
assert.equal(localValue, '다른 노드{{ id@body }}')
selection = { rangeCount: 1, isCollapsed: false, getRangeAt: () => ({
  commonAncestorContainer: localRoot,
  cloneContents() { const holder = new Element('div'); holder.append(...localRoot.childNodes); return holder },
  deleteContents() { localRoot.textContent = '' },
}) }
localView.input.props.onCut({ preventDefault() {}, clipboardData: { setData() {} } })
assert.equal(localValue, '')
selection = null
shortcut()
assert.equal(localValue, '다른 노드{{ id@body }}')
assert.equal(localRoot.childNodes[1].dataset.token, '{{ id@body }}')
local.unmount()
assert.equal(localRoot.events.beforeinput, undefined)
console.log('PASS: token undo and redo isolate typing, IME, picker, chip removal and restore backward selections')

// Exercise the real picker and the URL editor together. Only keys travel to the picker.
modules['../lib/catalog'] = load('lib/catalog.ts')
modules['./recentBindings'] = { getRecentBindings: () => [], pushRecentBinding() {} }
modules['../components/AppIcon'] = { AppIcon: 'icon' }
modules['../canvas/nodeMeta'].typeLabel = type => type
const { BindingPicker } = load('binding/BindingPicker.tsx')
const keys = ['API_BASE_URL', 'ORDER_ID']
const sources = ['env', 'secret'].map(type => ({ type, id: type, name: type, items: keys.map(key => ({ key, group: 'response' })) }))
const urlToken = '{{ API_BASE_URL@env }}'
function insertUrl(initial, expected, { cursor, key = 'API_BASE_URL', insert, keyboard, eligible = true } = {}) {
  let value = initial
  const editor = renderer(() => TokenInput({
    value, sources, environmentLabel: '서버 · 개발', ariaLabel: '요청 URL',
    onChange: next => { value = next }, isUrlVariable: k => k === 'API_BASE_URL',
  }))
  const { tree, root, input } = editor.render()
  if (cursor) {
    selection = {
      rangeCount: 1, anchorNode: root.firstChild, focusNode: root.firstChild,
      anchorOffset: cursor[0], focusOffset: cursor[1],
      getRangeAt() { return { startContainer: this.anchorNode, cloneRange() { return this } } },
    }
    input.props.onMouseUp()
    selection = null
  }
  walk(tree, n => n.props?.['aria-label'] === '요청 URL · 환경 변수 넣기 · 서버 · 개발')[0].props.onClick()
  const props = walk(editor.render().tree, n => n.type === 'picker')[0].props
  const dialog = renderer(() => BindingPicker(props))
  const modal = dialog.render().tree
  const chips = walk(modal, n => n.props?.className === 'fl-bind-chip')
  const replacements = chips.filter(chip => chip.props.children[0].props.children === '기본 주소 교체')
  assert.equal(replacements.length, eligible ? 1 : 0, 'only matching environment URLs may replace the base')
  if (cursor && !eligible) {
    assert.equal(props.isUrlVariable, undefined, 'selection and explicit caret use the ordinary range insertion path')
    dialog.unmount()
    editor.unmount()
    return
  }
  if (keyboard) walk(modal, n => n.props?.type === 'search')[0].props.onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault() {} })
  else if (insert) walk(modal, n => n.props?.['aria-label'] === key + ' 커서에 삽입')[0].props.onClick()
  else chips[keys.indexOf(key)].props.onClick()
  editor.render()
  assert.equal(value, expected)
  root.events.beforeinput({ inputType: 'historyUndo', preventDefault() {} })
  assert.equal(value, initial)
  root.events.beforeinput({ inputType: 'historyRedo', preventDefault() {} })
  assert.equal(value, expected)
  dialog.unmount()
  editor.unmount()
}
insertUrl('https://example.test', urlToken)
insertUrl('https://example.test', urlToken, { cursor: [0, 0] })
insertUrl('https://example.test', null, { cursor: [8, 15], eligible: false })
insertUrl('https://example.test/?url=&lang=ko', null, { cursor: [26, 26], eligible: false })
const pathAndQuery = '/payments/{{ id@order }}?x=A%26B#top'
insertUrl('https://example.test:8080' + pathAndQuery, urlToken + pathAndQuery, { keyboard: true })
insertUrl('{{ PREVIOUS@env }}/orders', urlToken + '/orders')
insertUrl('https://example.test/?next=', 'https://example.test/?next=' + urlToken, { eligible: false })
insertUrl('https://example.test/redirect/', 'https://example.test/redirect/' + urlToken, { insert: true })
insertUrl('https://example.test/orders/', 'https://example.test/orders/{{ ORDER_ID@env }}', { key: 'ORDER_ID' })
insertUrl('', urlToken, { eligible: false })
console.log('PASS: HTTP URL variables replace only the origin, preserve path and query, allow nested insertion and support local undo/redo')

modules['../lib/reachable'] = load('lib/reachable.ts')
modules['./requestFields'] = {}
const { bindableSources } = load('binding/upstream.ts')
const inputStep = { id: 'order', type: 'input', name: '주문 정보', waitFields: [
  { key: 'value', label: ' 결제 금액 ', value: 'private' },
  { key: 'value2', label: '결제 금액' },
  { key: 'value3', label: '주문 번호' },
] }
const upstream = bindableSources([{ id: inputStep.id, data: inputStep }], [{ source: inputStep.id, target: 'next' }], 'next')
let picked
const inputPicker = renderer(() => BindingPicker({ sources: upstream, onPick: binding => { picked = binding }, onClose() {} }))
function searchInputs(value) {
  walk(inputPicker.render().tree, n => n.props?.type === 'search')[0].props.onChange({ target: { value } })
  return walk(inputPicker.render().tree, n => n.props?.className === 'fl-bind-chip')
}
assert.deepEqual(searchInputs('결제금액').map(n => n.props.title), ['입력 · 결제 금액 · value', '입력 · 결제 금액 · value2'])
assert.equal(searchInputs('ㄱㅈㄱㅇ').length, 2)
assert.equal(searchInputs('private').length, 0)
assert.equal(searchInputs('주문 번호').length, 1)
const second = searchInputs('value2')
assert.equal(second.length, 1)
second[0].props.onClick()
assert.equal(modules['../lib/tokenGrammar'].bindingToToken(picked), '{{ value2@order }}')
assert.equal(Object.hasOwn(picked, 'label'), false)
const inputChip = renderer(() => TokenInput({ value: '{{ value2@order }}', sources: upstream, onChange() { assert.fail('표시 이름은 저장값을 변경하지 않는다') } }))
const chipInfo = inputChip.render().root.childNodes.find(n => n.dataset?.token)
assert.equal(chipInfo.dataset.token, '{{ value2@order }}')
assert.match(chipInfo.textContent, /주문 정보 · 결제 금액 · value2/)
assert.match(chipInfo.title, /주문 정보 · 결제 금액 · value2/)
assert.doesNotMatch(chipInfo.title + chipInfo.textContent, /private/)
inputChip.unmount()
inputPicker.unmount()
console.log('PASS: Korean input labels and initials are searchable, duplicate labels keep their keys and tokens')

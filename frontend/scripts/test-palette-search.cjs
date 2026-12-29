// Exercise the rendered palette and its handlers, with a fresh editor for each case.
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs'), path = require('node:path'), ts = require('typescript')

function load(filename, modules) {
  const file = path.resolve(__dirname, '../src/canvas', filename)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const out = {}
  new Function('exports', 'require', code)(out, id => {
    assert.ok(id in modules, 'Missing fixture for ' + id)
    return modules[id]
  })
  return out
}
const factory = load('nodeFactory.ts', { '../lib/ids': {} })
const template = { type: 'http', name: '결제내역', method: 'GET', path: '/orders' }

function setup(enabled = true) {
  const moved = [], added = [], state = []
  const store = {
    nodes: [
      { id: 'first', data: { name: '결제 승인', type: 'http' } },
      { id: 'Ref42', data: { name: '결제', type: 'http' } },
      { id: 'third', data: { name: '잔액', type: 'set' } },
    ],
    edges: [],
    palette: [
      { id: 'g', title: '주문', items: [{ id: 't', label: '목록', node: template }] },
      { id: 'g2', title: '상품', items: [{ id: 't2', label: '조회', node: { type: 'http', method: 'POST' } }] },
    ],
    focusNode: id => moved.push(id),
  }
  let i, tree, focused, collapsed = 0
  const jsx = (type, props) => ({ type, props })
  const { Palette } = load('Palette.tsx', {
    react: {
      useMemo: run => run(), useRef: current => ({ current }),
      useState(initial) {
        const key = i++
        state[key] ??= initial
        return [state[key], value => { state[key] = typeof value === 'function' ? value(state[key]) : value }]
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx }, './nodeFactory': factory, './node-visuals.css': {},
    '../components/MethodTag': {}, '../components/AppIcon': {}, '../app/WorkspaceContext': { useWorkspace() {} },
    '../store/editorStore': { useEditorStore: select => select(store) },
    './stepActions': { useStepActions: () => ({ enabled, open: (_, place, item) => added.push({ place, item }) }) },
    './stepTargets': { defaultPlaces: () => [], atButton: () => ({}) },
  })
  function all(node) {
    if (Array.isArray(node)) return node.flatMap(all)
    return node?.props ? [node, ...all(node.props.children)] : []
  }
  function render() {
    i = 0
    tree = Palette({ onCollapse: () => collapsed++ })
    for (const element of all(tree)) {
      element.focus = () => { focused = element }
      if (element.props.ref) element.props.ref.current = element
      element.querySelectorAll = type => all(element).filter(node => node.type === type)
    }
  }
  const input = () => all(tree).find(node => node.type === 'input')
  const named = name => all(tree).find(node => node.props['aria-label'] === name)
  const results = () => named('이 워크플로에서 찾기')?.querySelectorAll('button') ?? []
  const status = () => all(tree).find(node => node.props.role === 'status')?.props.children
  const search = value => { input().props.onChange({ target: { value } }); render() }
  const press = (key, target = input(), extra = {}) => {
    const event = { key, nativeEvent: {}, target, currentTarget: target, preventDefault() { this.prevented = true },
      stopPropagation() { this.stopped = true }, ...extra }
    target.props.onKeyDown(event)
    if (!event.stopped) tree.props.onKeyDown(event)
    return event
  }
  render()
  return { added, moved, named, results, status, search, press, input, render,
    focused: () => focused, collapsed: () => collapsed, group: () => all(tree).find(node => node.props['aria-expanded'] === true && node.props.title) }
}

test('Search finds exact names first, raw and translated types, IDs, and never adds on Enter', () => {
  const p = setup()
  assert.equal(p.status(), undefined)
  p.search(' 결제 ')
  assert.match(p.status(), /이 워크플로에서 찾기 · 2/)
  p.press('Enter')
  p.results()[1].props.onClick()
  p.search('  rEf42 ')
  p.press('Enter')
  p.search('변수 지정')
  p.press('Enter')
  p.search('HTTP')
  p.press('Enter')
  assert.deepEqual(p.moved, ['Ref42', 'first', 'Ref42', 'third', 'first'])
  p.search('TCP')
  p.press('Enter', p.input(), { shiftKey: true })
  assert.ok(p.named('TCP 전문 추가'))
  assert.match(p.status(), /이 워크플로에 결과 없음/)
  p.search('no-match')
  p.press('Enter')
  assert.equal(p.status(), '검색 결과 없음')
  assert.equal(p.moved.length, 5)
  assert.deepEqual(p.added, [])
})

test('Arrows focus existing results, Escape returns then clears then collapses, IME and text undo pass through', () => {
  const p = setup()
  p.search('결제')
  p.press('Enter', p.input(), { nativeEvent: { isComposing: true } })
  p.press('Enter', p.input(), { nativeEvent: { keyCode: 229 } })
  assert.deepEqual(p.moved, [])
  const undo = p.press('z', p.input(), { ctrlKey: true })
  assert.ok(!undo.prevented && !undo.stopped)
  assert.ok(p.press('ArrowDown').stopped)
  assert.equal(p.focused(), p.results()[0])
  p.press('ArrowDown', p.focused())
  assert.equal(p.focused(), p.results()[1])
  p.press('Escape', p.focused())
  assert.equal(p.focused(), p.input())
  p.press('Escape')
  p.render()
  assert.equal(p.input().props.value, '')
  assert.equal(p.collapsed(), 0)
  p.press('Escape')
  assert.equal(p.collapsed(), 1)
})

test('Search reveals only matching imported groups, preserving collapse state, drag and explicit add', () => {
  const p = setup()
  p.group().props.onClick()
  for (const query of ['주문', '목록', '결제내역', 'get /ORDERS']) {
    p.search(query)
    assert.ok(p.named('목록 추가'))
    assert.ok(!p.named('가져온 API: 상품'))
    assert.notEqual(p.status(), '검색 결과 없음')
  }
  p.press('Enter')
  assert.deepEqual(p.added, [])
  const row = p.named('목록 추가')
  const dataTransfer = { setData(key, value) { this[key] = value } }
  row.props.onDragStart({ dataTransfer })
  assert.deepEqual(JSON.parse(dataTransfer['application/flowlink-template']), template)
  p.press('Enter', row)
  assert.equal(p.added[0].item, template)
  p.search('tcp')
  p.named('TCP 전문 추가').props.onClick({ shiftKey: true })
  assert.equal(p.added[1].item, 'tcp')
  assert.equal(p.added[1].place.target.kind, 'free')
  p.search('')
  assert.ok(!p.named('목록 추가'))
  assert.ok(p.named('조회 추가'))
})

test('Locked palette permits finding and moving only', () => {
  const p = setup(false)
  p.search('http')
  p.press('Enter')
  assert.deepEqual(p.moved, ['first'])
  assert.equal(p.named('API 호출 추가').props.disabled, true)
  const row = p.named('목록 추가')
  assert.equal(row.props.draggable, false)
  row.props.onClick({})
  p.press('Enter', row)
  assert.deepEqual(p.added, [])
})

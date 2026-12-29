const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

function load(file, imports = {}) {
  const source = fs.readFileSync(require.resolve(file), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const result = {}
  new Function('exports', 'require', outputText)(result, name => imports[name])
  return result
}

const choices = load('../src/lib/choiceFields.ts')
const model = load('../src/work/model.ts', { '../lib/choiceFields': choices, '../lib/catalog': load('../src/lib/catalog.ts') })
const pageDraft = load('../src/work/pageDraft.ts', { '../lib/choiceFields': choices, './model': model, '../lib/reachable': load('../src/lib/reachable.ts') })
const screen = title => ({ title, fields: [] })
const start = workScreen => ({ id: 's', type: 'start', workScreen })

function fixture(saved) {
  const writes = []
  const state = {
    flowId: 'a', flowName: '주문', readOnly: false, start: start(saved),
    get nodes() { return [{ id: state.start.id, data: state.start }] },
    getGraph: () => ({ nodes: [state.start], edges: [] }),
    updateNodeData(id, patch) {
      writes.push({ flowId: state.flowId, id, patch })
      state.start = { ...state.start, ...patch }
    },
  }
  const useEditorStore = selector => selector(state)
  useEditorStore.getState = () => state

  const slots = []
  let cursor, changed
  function useState(initial) {
    const i = cursor++
    if (i === slots.length) slots.push(initial)
    return [slots[i], next => {
      const value = typeof next === 'function' ? next(slots[i]) : next
      if (!Object.is(slots[i], value)) changed = true
      slots[i] = value
    }]
  }
  const { usePageDesigner: invokeDesigner } = load('../src/work/usePageDesigner.ts', {
    react: { useState, useCallback: fn => fn }, '../store/editorStore': { useEditorStore }, './pageDraft': pageDraft,
  })
  function render(flowId = state.flowId, startOnPage = false, focused = false) {
    // React retries a render when the hook resets its state on a route change.
    for (let i = 0; i < 25; i++) {
      cursor = 0
      changed = false
      const page = invokeDesigner(flowId, startOnPage, focused)
      if (!changed) return page
    }
    assert.fail('Designer state did not settle')
  }
  return { state, writes, render }
}

test('페이지를 열고 돌아와도 명시적으로 적용하기 전에는 페이지를 만들지 않는다', () => {
  const { render, writes, state } = fixture()
  assert.equal(render().visited, false)
  render().select(true)
  assert.equal(render().open, true)
  assert.equal(render().dirty, false)
  render().select(false)
  assert.equal(render().visited, true)
  assert.equal(render().apply(), true)
  assert.equal(state.start.workScreen, undefined)
  assert.deepEqual(writes, [])
  render().select(true)
  assert.equal(render().apply('run'), true)
  assert.deepEqual(writes, [])
  assert.equal(render().apply(), true)
  assert.equal(state.start.workScreen.title, '주문')
  assert.equal(render().attached, true)
  assert.equal(render().apply(), true)
  assert.equal(writes.length, 1)
})

test('탭을 오가도 초안을 유지하고 워크플로에서 적용하면 한 번만 반영한다', () => {
  const { render, writes, state } = fixture(screen('기존'))
  const page = render('a', true)
  assert.equal(page.open, true)
  assert.equal(page.attached, true)
  page.change(screen('  변경  '))
  for (const open of [false, true, false]) {
    render().select(open)
    assert.equal(render().open, open)
    assert.equal(render().dirty, true)
    assert.deepEqual(render().draft, screen('  변경  '))
  }
  assert.deepEqual(state.start.workScreen, screen('기존'))
  assert.deepEqual(writes, [])
  assert.equal(render().apply(), true)
  assert.equal(render().dirty, false)
  assert.equal(render().draft, undefined)
  assert.equal(state.start.workScreen.title, '변경')
  assert.equal(render().apply(), true)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].id, 's')
})

test('숨겨진 잘못된 초안은 적용을 막고 페이지로 돌아와 수정할 수 있다', () => {
  const { render, writes } = fixture()
  render('a', true).change(screen(' '))
  render().select(false)
  assert.equal(render().apply(), false)
  const failed = render()
  assert.equal(failed.open, true)
  assert.equal(failed.dirty, true)
  assert.match(failed.error, /제목/)
  assert.deepEqual(failed.draft, screen(' '))
  assert.deepEqual(writes, [])
  failed.change(screen('수정'))
  assert.equal(render().error, '')
  assert.equal(render().apply(), true)
  assert.equal(writes.length, 1)
})

test('편집 중 페이지나 시작 노드가 교체되면 새 원본을 덮어쓰지 않는다', () => {
  for (const upstream of [start(screen('외부 변경')), { ...start(screen('기존')), id: 'new' }]) {
    const { render, state, writes } = fixture(screen('기존'))
    render('a', true).change(screen('초안'))
    state.start = structuredClone(upstream)
    render().change(screen('추가 수정'))
    assert.equal(render().apply(), false)
    assert.ok(render().error)
    assert.deepEqual(render().draft, screen('추가 수정'))
    render().discard()
    assert.equal(render().dirty, false)
    assert.equal(render().error, '')
    assert.deepEqual(state.start, upstream)
    assert.deepEqual(writes, [])
  }
})

test('같은 시작 노드 ID를 쓰는 다른 흐름에 초안이나 오류를 넘기지 않는다', () => {
  const { render, state, writes } = fixture()
  render('a', true).change(screen('A'))
  const applyA = render().apply
  render().change(screen(''))
  assert.equal(render().apply(), false)
  assert.ok(render().error)
  state.flowId = 'b'
  state.start = start()
  assert.equal(applyA(), false)
  const pageB = render()
  assert.equal(pageB.open, false)
  assert.equal(pageB.visited, false)
  assert.equal(pageB.draft, undefined)
  assert.equal(pageB.dirty, false)
  assert.equal(pageB.error, '')
  assert.equal(pageB.apply(), true)
  assert.deepEqual(writes, [])
  pageB.select(true)
  render().change(screen('B'))
  assert.equal(render().apply(), true)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].flowId, 'b')
  assert.equal(state.start.workScreen.title, 'B')
})

test('실행 화면에서 편집기로 바꿔도 새 버전이 생기지 않고 다른 워크플로에 모드가 이어지지 않는다', () => {
  const {render, writes} = fixture()
  assert.equal(render('a', true, true).focused, true)
  render().select(true, {id:'node:first'}, false)
  assert.equal(render().open, true)
  assert.equal(render().focused, false)
  render().select(true, undefined, true)
  assert.equal(render().focused, true)
  assert.equal(render('b').open, false)
  assert.equal(render('b').focused, false)
  assert.equal(render('b').selection, undefined)
  assert.equal(writes.length, 0)
})

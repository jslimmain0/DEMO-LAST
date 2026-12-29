const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

function load(fileName, imports = {}) {
  const { outputText } = ts.transpileModule(fs.readFileSync(require.resolve('../src/' + fileName), 'utf8'), {
    fileName, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  })
  const result = {}
  new Function('exports', 'require', outputText)(result, name => imports[name] ?? require(name))
  return result
}

const model = load('work/model.ts', { '../lib/catalog': load('lib/catalog.ts'), '../lib/choiceFields': load('lib/choiceFields.ts') })
const reach = load('lib/reachable.ts')
const modules = {
  '../lib/bulkPaste': load('lib/bulkPaste.ts'),
  '../lib/tokenGrammar': load('lib/tokenGrammar.ts'), '../lib/ids': load('lib/ids.ts'),
  '../work/model': model, '../lib/reachable': reach, '../canvas/graphAdapter': load('canvas/graphAdapter.ts'),
  '../work/pageDraft': load('work/pageDraft.ts', { './model': model, '../lib/reachable': reach, '../lib/choiceFields': load('lib/choiceFields.ts') }),
}
const fields = load('binding/requestFields.ts', modules)
const { bindableSources } = load('binding/upstream.ts', { ...modules, './requestFields': fields })
const { availableLinks, connectField } = fields
const start = { id: 's', type: 'start' }
const payment = { id: 'pay-in', name: '결제 정보', type: 'input', waitFields: [
  { key: 'amount', type: 'number', label: '결제 금액' }, { key: 'method', type: 'select', label: '결제 수단' },
] }
const target = { id: 'send', type: 'http', outputs: [{ key: 'self' }] }
const edge = (from, to) => ({ source: from, target: to })
function sourcesFor(ancestors, extra = [], edges = []) {
  const path = [start, ...ancestors, target]
  return bindableSources([...path, ...extra].map(data => ({ id: data.id, data })), [
    ...path.slice(1).map((n, i) => edge(path[i].id, n.id)), ...edges,
  ], target.id, { endpoint: '설정' }, { legacy: '값' })
}
const sources = sourcesFor([payment])
const keys = links => links.map(item => item.key)

test('직전 입력의 표시 이름과 선언한 출력만 제안하고 기존 피커의 다른 출처는 유지한다', () => {
  const all = sourcesFor([
    { id: 'vars', type: 'set', vars: [
      { key: 'shop', value: '서점' }, { key: 'hidden', secret: true }, { key: 'alias', value: '{{ key@secret }}' },
      { key: 'alias2', bound: { key: 'user', sourceId: 'env' } },
    ] },
    { id: 'response', type: 'http', fields: { params: [{ key: 'request' }] }, outputs: [
      { key: 'user', type: 'object' }, { key: 'user.pin', type: 'secret' }, { key: 'user.name' }, { key: 'user.name' },
      { key: 'bad key' }, { key: 'a.__proto__.b' }, { key: 'hidden', type: 'binary' }, { key: 'httpStatus' },
    ] },
    { id: 'blob', type: 'http', respType: 'binary', outputs: [{ key: 'old' }] },
    payment,
  ], [{ id: 'off', type: 'input', waitFields: [{ key: 'notRun' }] }, { id: 'cb', type: 'wait' }], [edge('off', 'send'), edge('send', 'send')])
  const links = availableLinks(all, [], true)
  assert.deepEqual(keys(links), ['amount', 'method', 'user.name', 'shop'])
  assert.equal(links[0].label, '결제 금액')
  assert.equal(links[0].source, '결제 정보')
  assert.equal(links[0].token, '{{ amount@pay-in }}')
  assert.ok(all.find(node => node.id === 'response').items.some(item => item.key === 'request' && item.scope === 'req'))
  assert.ok(all.some(node => node.id === 'cb'))
  for (const id of ['input', 'env', 'secret', 'bad id', 'req:other']) {
    assert.deepEqual(fields.requestOutputs({ ...payment, id }), [])
  }
})

test('선택한 하나만 연결하고 지운 값은 원래 행과 타입 그대로 다시 연결한다', () => {
  const prior = Object.freeze([{ id: 'fixed', key: 'memo', value: '직접 작성' }])
  const added = connectField(prior, availableLinks(sources, prior, true)[0], true)
  assert.equal(added.rows[0], prior[0])
  assert.deepEqual(added.rows[1], { id: added.id, key: 'amount', value: '{{ amount@pay-in }}', type: 'number' })
  assert.deepEqual(keys(availableLinks(sources, added.rows, true)), ['method'])
  const cleared = [prior[0], { ...added.rows[1], value: '', type: 'string' }]
  const restored = connectField(cleared, availableLinks(sources, cleared, true)[0], true)
  assert.equal(restored.id, added.id)
  assert.equal(restored.rows.length, 2)
  assert.equal(restored.rows[1].type, 'string')
  assert.equal(cleared[1].value, '')
  const blank = [{ id: 'unused', key: '', value: '' }]
  assert.deepEqual(connectField(blank, availableLinks(sources, blank, false)[0], false).rows,
    [{ id: 'unused', key: 'amount', value: '{{ amount@pay-in }}' }])
})

test('직접 입력값·기존 연결·중복·이름이 바뀐 연결을 덮거나 복제하지 않는다', () => {
  for (const rows of [
    [{ key: 'amount', value: '0' }], [{ key: 'amount', value: ' ' }], [{ key: 'amount', bound: { sourceId: 'a', key: 'b' } }],
    [{ key: 'amount' }, { key: 'amount' }], [{ key: 'renamed', value: '{{amount@pay-in}}' }],
    [{ key: 'renamed', bound: { sourceId: 'pay-in', key: 'amount' } }],
  ]) assert.deepEqual(keys(availableLinks(sources, rows, false)), ['method'])
})

test('표시 이름과 키가 같은 두 단계는 ID로 구분하고 선택한 출처를 유지한다', () => {
  const all = sourcesFor([{ ...payment, id: 'first' }, payment])
  const amounts = availableLinks(all, [], true).filter(link => link.key === 'amount')
  assert.deepEqual(amounts.map(link => link.source), ['결제 정보 #pay-in', '결제 정보 #first'])
  assert.equal(connectField([], amounts[1], true).rows[0].value, '{{ amount@first }}')
})

test('JSON 본문에서만 충돌하는 부모·자식·배열 경로를 제외한다', () => {
  const outputs = ['user', 'user.id', 'user.name', 'order.total', 'items[0].id', 'items[1].id', 'items.amount', 'big[90000000]', '[0].id']
  const all = sourcesFor([{ id: 'resp', type: 'http', outputs: outputs.map(key => ({ key })) }])
  const rows = ['user.id', 'order', 'items.0.id'].map(key => ({ key, value: '보존' }))
  assert.deepEqual(keys(availableLinks(all, rows, true)), ['user.name', 'items[1].id'])
  assert.deepEqual(keys(availableLinks(all, rows, false)), outputs.filter(key => key !== 'user.id'))
})

// 실제 렌더러의 버튼과 onChange를 호출한다. 검색 후 목록 변경, 읽기 전용 전환도 확인한다.
test('접힌 목록부터 검색·연결·지우기까지 한 번에 한 행만 변경한다', () => {
  const state = []
  let cursor, rows = [], changes = 0
  const react = {
    useMemo: make => make(), useEffect() {}, useRef: current => ({ current }),
    useState(initial) {
      const index = cursor++
      return [state[index] ?? initial, value => { state[index] = value }]
    },
  }
  const { FieldLinks } = load('panels/FieldLinks.tsx', {
    react, '../binding/requestFields': fields, '../work/model': model, '../components/AppIcon': { AppIcon: 'icon' }, './field-links.css': {},
  })
  const { KeyValueEditor } = load('panels/KeyValueEditor.tsx', {
    ...modules, react, './FieldLinks': { FieldLinks },
    '../design/ui': { ui: {} }, '../binding/BindingChip': {}, '../binding/TokenInput': { TokenInput: 'token' },
    '../components/Modal': {}, './field-layout.css': {},
  })
  const other = { id: 'old', type: 'http', name: '주문 조회', outputs: [{ key: 'amount' }, { key: 'orderId' }] }
  const all = sourcesFor([other, payment])
  const walk = tree => Array.isArray(tree) ? tree.flatMap(walk) : tree?.props ? [tree, ...walk(tree.props.children)] : []
  const render = (props = {}) => {
    cursor = 0
    const editor = KeyValueEditor({ sources: all, rows, showType: true, connectValues: '본문', onChange: next => { rows = next; changes++ }, ...props })
    const elements = walk(editor)
    const links = elements.find(node => node.type === FieldLinks)
    return links ? [...elements, ...walk(FieldLinks(links.props))] : elements
  }
  const choices = tree => tree.filter(el => el.type === 'button' && el.props.title?.endsWith(' 연결'))
  assert.equal(choices(render({ readOnly: true })).length, 0)
  assert.equal(choices(render({ connectValues: undefined })).length, 0)
  for (const destination of ['쿼리', '본문']) {
    const group = render({ connectValues: destination }).find(el => el.props.className === 'fl-field-links')
    assert.equal(group.props['aria-label'], '앞 단계 값 연결 · ' + destination)
  }
  assert.equal(choices(render()).length, 2)
  assert.equal(choices(render())[0].props['aria-label'], '결제 금액 · amount 연결 (결제 정보)')
  render().find(el => el.props['aria-expanded'] === false).props.onClick()
  assert.equal(choices(render()).length, 4)
  render().find(el => el.props['aria-label'] === '앞 단계 값 검색').props.onChange({ target: { value: 'ㅈㅁㅈㅎ' } })
  assert.deepEqual(choices(render()).map(el => el.props.title), ['주문 조회 · amount 연결', '주문 조회 · orderId 연결'])
  assert.equal(changes, 0)
  choices(render())[0].props.onClick()
  assert.equal(changes, 1)
  assert.equal(rows[0].value, '{{ amount@old }}')
  const id = rows[0].id
  const first = render()
  assert.equal(choices(first).some(el => el.props.title.includes('amount')), false)
  first.find(el => el.type === 'token').props.onChange('')
  choices(render())[0].props.onClick()
  assert.equal(changes, 3)
  assert.equal(rows[0].id, id)
  assert.equal(rows[0].value, '{{ amount@pay-in }}')
  assert.equal(rows.length, 1)
})

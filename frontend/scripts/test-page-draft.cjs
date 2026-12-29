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
const { initialPage, preparePage, isSecretResult, publicResultKeys } = load('../src/work/pageDraft.ts', { '../lib/choiceFields': choices, './model': model, '../lib/reachable': load('../src/lib/reachable.ts') })

const request = {
  id: 'pay', type: 'http', path: '/{{id@input}}/{{id@input}}/{{base@env}}',
  fields: { params: [{ key: 'region', bound: { sourceId: 'input', key: '지역' } }] },
  outputs: [{ key: 'status' }, { key: 'user.token', type: 'secret' }],
}
const graph = workScreen => ({
  nodes: [
    { id: 's', type: 'start', workScreen }, request,
    { id: 'set', type: 'set', vars: [{ key: 'token', secret: true }] },
    { id: 'e', type: 'end' },
  ], edges: [{from:'s',to:'pay'},{from:'pay',to:'e'}], name: '결제',
})
const field = { key: 'id', label: '주문 번호', kind: 'text' }
const page = { title: '주문', fields: [field] }
const result = { node: 'pay', label: '상태', key: 'status' }

test('새 페이지에는 실제 입력만 한 번씩 추가하고 결과는 비워 둔다', () => {
  const draft = initialPage(graph(), '  새 주문  ')
  assert.equal(draft.title, '새 주문')
  assert.deepEqual(draft.fields.map(f => f.key), ['id', '지역'])
  assert.deepEqual(draft.results, [])
  assert.equal(initialPage(graph(), ' ').title, '결제')
})

test('제외한 입력은 복원하지 않고 잘못 저장된 페이지는 새 페이지로 덮지 않는다', () => {
  const saved = graph(page)
  assert.deepEqual(initialPage(saved, '변경'), page)
  assert.deepEqual(preparePage(saved, page).fields, [field])
  assert.deepEqual(preparePage(saved, { ...page, fields: [] }).fields, [])
  for (const invalid of [{ ...page, fields: [field, field] }, { title: '' }, false]) {
    assert.throws(() => initialPage(graph(invalid), '변경'))
  }
})

test('원본을 유지하며 표시 이름과 선택지를 정리하고 필수 여부를 보존한다', () => {
  const draft = {
    title: ' 주문 ', submit: ' 조회 ', description: ' 설명 ',
    fields: [{ ...field, key: ' id ', label: ' 주문 번호 ', required: false, kind: 'select', options: [' A', 'B ', 'A ', ''] }],
    results: [{ ...result, key: ' items[0].status ', label: ' 상태 ' }],
  }
  const original = structuredClone(draft)
  assert.deepEqual(preparePage(graph(), draft), {
    title: '주문', submit: '조회', description: '설명',
    fields: [{ ...field, required: false, kind: 'select', options: ['A', 'B'] }],
    results: [{ ...result, key: 'items[0].status' }],
  })
  assert.deepEqual(draft, original)
})

test('제목, 입력 키, 표시 이름, 중복 항목, 빈 선택지를 검사한다', () => {
  const check = fields => preparePage(graph(), { ...page, fields })
  assert.throws(() => preparePage(graph(), { ...page, title: ' ' }), /제목/)
  assert.throws(() => check([field, { ...field, key: ' id ' }]), /중복/)
  assert.throws(() => check([{ ...field, key: 'constructor' }]), /키/)
  assert.throws(() => check([{ ...field, label: ' ' }]), /이름/)
  assert.throws(() => check([{ ...field, kind: 'select', options: [' '] }]), /선택지/)
  assert.throws(() => check([{ ...field, kind: 'unknown' }]))
})

test('삭제된 노드, 중복 결과, 잘못된 경로와 시크릿의 수동 지정을 거부한다', () => {
  const check = (...results) => preparePage(graph(), { ...page, results })
  for (const node of ['missing', 's', 'e']) assert.throws(() => check({ ...result, node }), /노드/)
  assert.throws(() => check(result, { ...result, key: ' status ' }), /중복/)
  for (const key of ['.', 'a..b', 'a.__proto__.x', 'constructor', 'users[bad]']) {
    assert.throws(() => check({ ...result, key }))
  }
  for (const key of ['user', 'user.token', 'user.token.x', '[0].user.token', '[0]']) {
    assert.equal(isSecretResult(request, key), true)
    assert.throws(() => check({ ...result, key }), /시크릿/)
  }
  assert.throws(() => check({ ...result, node: 'set', key: ' token ' }), /시크릿/)
  assert.doesNotThrow(() => check(result, { ...result, key: 'user.name' }, { ...result, node: 'set' }))
})

test('결과 후보는 저장 가능한 경로만 한 번씩 제안하고 시크릿의 상하위 경로를 숨긴다', () => {
  const paths = ['.id', 'order.', 'a..b', 'order.__proto__', 'items[bad]', 'user', 'user.token.id',
    '[0].user.token', 'status', 'user.name', 'items[0].승인번호', '[1].id', 'status']
  const node = { ...request, outputs: [...request.outputs, ...paths.map(key => ({ key }))] }
  const expected = ['status', 'user.name', 'items[0].승인번호', '[1].id']
  assert.deepEqual(publicResultKeys(node), expected)
  assert.deepEqual(publicResultKeys({ ...node, agentOutputs: [...paths, 'user.token'] }), expected)
  assert.deepEqual(publicResultKeys(), [])
  assert.deepEqual(publicResultKeys({ ...node, type: 'start' }), [])
})

test('실행기의 명시적인 반환 목록은 선언된 출력보다 우선하며 저장한 결과는 유지한다', () => {
  const saved = { ...page, results: [result, { ...result, key: 'manual.id', label: '직접 입력' }] }
  const data = graph(structuredClone(saved))
  for (const type of ['http', 'tcp', 'transform']) {
    const node = { ...request, type, agentOutputs: ['receipt.id', 'receipt.id', 'user.token', '_tcpTransport.trace'] }
    assert.deepEqual(publicResultKeys(node), ['receipt.id'])
    assert.deepEqual(publicResultKeys({ ...node, agentOutputs: [] }), [])
    assert.deepEqual(publicResultKeys({ ...node, agentOutputs: 'status' }), [])
    assert.deepEqual(publicResultKeys({ ...node, agentOutputs: null }), ['status'])
    data.nodes[1] = node
    const draft = initialPage(data, '변경')
    assert.deepEqual(preparePage(data, draft).results, saved.results)
  }
  assert.deepEqual(publicResultKeys({ ...request, reqMode: 'client', agentOutputs: [] }), ['status'])
  assert.deepEqual(publicResultKeys({ type: 'set', vars: [{ key: 'total' }, { key: 'pin', secret: true }], agentOutputs: [] }), ['total'])
  assert.deepEqual(publicResultKeys({ type: 'input', waitFields: [{ key: 'amount' }] }), ['amount'])
})

test('시작점에 연결되지 않은 노드와 메모 뒤의 값은 실행 전 입력이 아니다', () => {
  const data = graph()
  data.nodes.push({ id: 'note', type: 'note' }, { id: 'later', type: 'http', path: '/{{later@input}}' })
  data.edges.push({ from: 's', to: 'note' }, { from: 'note', to: 'later' })
  assert.deepEqual(initialPage(data, '새 주문').fields.map(f => f.key), ['id', '지역'])
  data.edges.push({ from: 'pay', to: 'later' })
  assert.deepEqual(initialPage(data, '새 주문').fields.map(f => f.key), ['id', '지역', 'later'])
})

test('선택지의 표시 이름, 기본값과 전송 코드를 저장한 뒤 다시 연다', () => {
  const options = [{ label:' 신용카드 ', value:' 01 ', selected:true },{ label:'계좌이체',value:'BANK' }]
  const draft = { ...page, fields:[{...field,kind:'select',options}] }
  const prepared = preparePage(graph(),draft)
  assert.deepEqual(prepared.fields[0].options[0],{label:'신용카드',value:'01',selected:true})
  assert.deepEqual(initialPage(graph(JSON.parse(JSON.stringify(prepared))), '결제').fields,prepared.fields)
  assert.equal(options[0].value,' 01 ')
  assert.equal(preparePage(graph(),{...page,fields:[{...field,options}]}).fields[0].options,undefined)
})

test('서로 다른 이름에 같은 코드나 단일 선택에 여러 기본값을 지정할 수 없다', () => {
  const card = { label:'신용카드',value:'CARD',selected:true }
  const check = (kind, item) => preparePage(graph(),{...page,fields:[{...field,kind,options:[card,item]}]})
  for (const kind of ['select','radio','multiselect']) {
    assert.throws(()=>check(kind,{ label:'법인카드',value:' CARD ' }),/중복/)
    assert.throws(()=>check(kind,{ label:'',value:'BAD' }),/표시 이름/)
    assert.throws(()=>check(kind,{ label:'비정상',value:0 }),/값/)
  }
  const point = {label:'포인트',value:'P',selected:true}
  for (const kind of ['select','radio']) assert.throws(()=>check(kind,point),/기본값/)
  assert.doesNotThrow(()=>check('multiselect',point))
})

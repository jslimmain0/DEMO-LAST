const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

const modules = new Map()
function load(file) {
  const filename = require.resolve(file)
  if (modules.has(filename)) return modules.get(filename)
  const source = fs.readFileSync(filename, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const result = {}
  modules.set(filename, result)
  new Function('exports', 'require', outputText)(result, name =>
    name.startsWith('.') ? load(path.resolve(path.dirname(filename), name + '.ts')) : require(name))
  return result
}
const fields = load('../src/lib/choiceFields.ts')
const { inputSteps, completedInputs, answerMatches, pageFailure, submitFirst } = load('../src/work/inputSteps.ts')

test('HTTP 오류 안내는 다음 조치를 말하고 응답 원문을 노출하거나 재실행을 권하지 않는다', () => {
  const message = httpStatus => pageFailure({ status: 'FAILED', error: 'private',
    nodes: [{ status: 'FAILED', nodeType: 'http', nodeName: '승인 조회', httpStatus, responseText: 'private' }] })
  for (const [status, check] of [[404,/주소와 입력값/], [401,/인증/], [403,/권한/], [409,/이미 처리/], [429,/요청 한도/], [504,/처리 여부/]]) {
    assert.match(message(status), check)
    assert.doesNotMatch(message(status), /private|다시 실행하세요/)
  }
})
const { insertInput, insertionPoint } = load('../src/work/insertInput.ts')
const { toRF } = load('../src/canvas/graphAdapter.ts')
const { stepSize } = load('../src/canvas/arrangeSteps.ts')
const start = { id: 's', type: 'start', x: 100, y: 40 }
const end = { id: 'e', type: 'end', x: 100, y: 750 }
const question = (id, data = {}) => ({
  id, name: '입력 ' + id, type: 'input',
  waitFields: [{ id: 'ref', key: 'code', label: '결제 코드', type: 'string' }], ...data,
})
const edge = (from, to, fromPort) => ({ id: from + '-' + to, from, to, fromPort })
const linear = (...nodes) => ({ nodes, edges: nodes.slice(1).map((n, i) => edge(nodes[i].id, n.id)) })
const payment = JSON.parse(fs.readFileSync(require.resolve('../../demo-payment-app/FlowLink-Payment-Steps.json'), 'utf8'))
const stepIds = graph => inputSteps(graph).steps.map(s => s.node.id)
function assertSeparate(graph, a, b) {
  const { nodes } = toRF(graph)
  const first = stepSize(nodes.find(n => n.id === a.id))
  const second = stepSize(nodes.find(n => n.id === b.id))
  assert.ok(a.x + first.width <= b.x || b.x + second.width <= a.x ||
    a.y + first.height <= b.y || b.y + second.height <= a.y, a.id + ' overlaps ' + b.id)
}

test('좌표·저장 순서와 관계없이 시작점에서 연결된 입력만 한 번씩 표시한다', () => {
  const graph = linear(start, question('a', { y: 700 }), { id: 'lookup', type: 'http' }, question('b', { y: 100 }), end)
  graph.nodes.reverse()
  graph.nodes.unshift(question('off'), { id: 'memo', type: 'note' }, { id: 'group', type: 'group' })
  graph.edges.push(edge('s', 'memo'), edge('memo', 'off'), edge('s', 'group'), edge('group', 'off'))
  const before = structuredClone(graph)
  assert.deepEqual(stepIds(graph), ['a', 'b'])
  const { steps, direct, branching } = inputSteps(graph)
  assert.equal(steps[0], direct)
  assert.equal(steps[0].request.fields[0].key, 'code')
  assert.equal(steps[1].request.fields[0].key, 'code')
  assert.equal(branching, false)
  assert.deepEqual(graph, before)
})

test('실행 엔진과 같은 분기 간선 순서로 표시하고 합류 뒤에는 분기 표시를 뺀다', () => {
  const graph = {
    nodes: [start, { id: 'b', name: '인증', type: 'if' }, question('yes'), question('no'), question('join'), end],
    edges: [edge('s', 'b'), edge('b', 'no', 'false'), edge('b', 'yes', 'true'), edge('yes', 'join'), edge('no', 'join'), edge('join', 'e')],
  }
  const { steps, branching, direct } = inputSteps(graph)
  assert.deepEqual(steps.map(s => s.node.id), ['no','yes','join'])
  assert.deepEqual(steps.map(s => s.branch), ['인증 · 거짓', '인증 · 참', undefined])
  assert.equal(branching, true)
  assert.equal(direct, undefined)
  graph.nodes[1] = { id: 'b', type: 'switch', switchPorts: [{ id: 'false', label: '간편 결제' }, { id: 'true', label: '카드' }] }
  assert.deepEqual(inputSteps(graph).steps.map(s => s.branch), ['간편 결제','카드',undefined])
})

test('이전 wait 형식의 사용자 입력만 읽고 콜백·결제 폼은 입력으로 바꾸지 않는다', () => {
  const graph = linear(start, question('legacy', { type: 'wait' }), question('cb', { type: 'wait', waitTimeoutSec: 2 }),
    question('form', { type: 'wait', formAction: '/open' }), question('resp', { type: 'wait', callbackRespType: 'text' }), end)
  assert.deepEqual(stepIds(graph), ['legacy'])
})

test('선행 조회·동적 메시지·갈림길·순환 경로는 서버가 입력을 요청할 때까지 실행 전 답을 받지 않는다', () => {
  const a = question('a')
  assert.equal(inputSteps(linear(start, { type: 'set', id: 'before' }, a, end)).direct, undefined)
  assert.equal(inputSteps(linear(start, question('q', { waitMsg: '{{shop@env}}' }), end)).direct, undefined)
  const fork = linear(start, a, end)
  fork.edges.push(edge('s','e'))
  assert.equal(inputSteps(fork).direct, undefined)
  const cycle = linear(start, a, question('b'), end)
  cycle.edges.push(edge('b','a'))
  assert.equal(inputSteps(cycle).direct, undefined)
  assert.deepEqual(stepIds(cycle), ['a','b'])
})

test('모의 결제의 선택지·기본값·숫자 규칙을 그대로 사용한다. 변경된 질문에 이전 값을 제출하지 않는다', () => {
  const { steps, direct } = inputSteps(payment)
  assert.equal(direct, steps[0])
  assert.deepEqual(steps.map(s => s.node.id), ['order','benefits','verify'])
  assert.equal(direct.request.fields[0].min, 1)
  assert.equal(direct.request.fields[1].options[0].value, '01')
  const first = { request: direct.request, values: { amount: 70000, method: '01' } }
  const pending = structuredClone(first.request)
  pending.fields[1].options[1].selected = false
  pending.fields[0].required = true
  assert.equal(answerMatches(first, pending), true, 'server may send explicit defaults')
  for (const patch of [
    p => { p.nodeId = 'other' }, p => { p.message = '추가 결제' }, p => { p.nodeName = '다른 이름' },
    p => { p.fields[1].options[0].value = 'NEW' }, p => { p.fields.reverse() },
    p => { p.fields[0].min = 10 }, p => { p.fields[0].required = false },
    p => { p.fields[0].integer = false }, p => { p.fields[0].label = '총액' },
  ]) {
    const changed = structuredClone(pending)
    patch(changed)
    assert.equal(answerMatches(first, changed), false)
  }
})

test('입력이 실제로 완료된 순서만 진행 상황에 표시하고 검증식과 내부 오류는 공개하지 않는다', () => {
  const { steps } = inputSteps(payment)
  const execution = { status: 'FAILED', error: '{{ private@secret }}', nodes: [
    { nodeId: 'verify', status: 'SKIPPED', seq: 3 }, { nodeId: 'benefits', status: 'SUCCEEDED', seq: 2 },
    { nodeId: 'order', status: 'SUCCEEDED', seq: 1 }, { nodeId: 'a', nodeType: 'assert', status: 'FAILED', seq: 4 },
  ] }
  assert.deepEqual(completedInputs(execution, steps).map(n => n.nodeId), ['order', 'benefits'])
  assert.match(pageFailure(execution), /검증 조건/)
  assert.doesNotMatch(pageFailure(execution), /secret/)
  assert.match(pageFailure({ ...execution, status: 'CANCELLED' }), /중단/)
  assert.match(pageFailure({ ...execution, error: '대기 타임아웃' }), /대기 시간/)
})

test('빈 흐름에 단계 추가 시 단일 연결을 만들고 중간 삽입도 원래 키·연결·그래프를 보존한다', () => {
  const blank = { nodes: [start], edges: [] }
  const a = insertInput(blank)
  const b = insertInput(a.graph, a.id)
  const c = insertInput(b.graph, a.id)
  assert.deepEqual(stepIds(c.graph), [a.id, c.id, b.id])
  assert.equal(a.graph.layoutDirection, 'TB')
  assert.equal(c.graph.nodes.length, 5)
  assert.equal(c.graph.edges.length, 4)
  assert.deepEqual(blank, { nodes: [start], edges: [] })
  assert.equal(c.graph.nodes.find(n => n.type === 'start').workScreen, undefined)
  const sorted = c.graph.nodes.toSorted((a,b) => a.y - b.y)
  assert.deepEqual(sorted.map(n => n.type), ['start','input','input','input','end'])
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i].y > sorted[i-1].y + 100)
  assert.deepEqual(a.graph.nodes.find(n => n.id === a.id).waitFields, c.graph.nodes.find(n => n.id === a.id).waitFields)
})

test('첫 입력은 메모와 영역을 그대로 두고 기존 종료 노드를 한 번만 연결한다', () => {
  const note = { id: 'note', type: 'note', x: 100, y: 210, noteText: '설명' }
  const group = { id: 'group', type: 'group', x: 900, y: 20, groupW: 400, groupH: 850 }
  const spare = { ...end, x: 900, y: -300, name: '기존 종료' }
  const source = { ...start, workScreen: { title: '기존 제목', fields: [] } }
  const blank = { name: '결제', layoutDirection: 'LR', nodes: [spare, note, source, group], edges: [] }
  const before = structuredClone(blank)
  const { graph, id } = insertInput(blank)
  assert.deepEqual(blank, before)
  assert.equal(graph.layoutDirection, 'TB')
  assert.deepEqual(graph.edges.map(e => [e.from, e.fromPort, e.to]), [['s', 'out', id], [id, 'out', 'e']])
  assert.equal(graph.nodes.length, 5)
  for (const n of [note, source, group]) assert.deepEqual(graph.nodes.find(node => node.id === n.id), n)
  const input = graph.nodes.find(n => n.id === id)
  const terminal = graph.nodes.find(n => n.id === spare.id)
  assert.equal(terminal.name, spare.name)
  assert.ok(terminal.y > input.y && input.y > source.y)
  assertSeparate(graph, input, note)
  assertSeparate(graph, terminal, note)
})

test('세로·가로 흐름에서 긴 스위치를 피하고 이전 입력 형식·번호·간선 순서와 포트를 보존한다', () => {
  for (const layoutDirection of ['TB', 'LR']) {
    const vertical = layoutDirection === 'TB'
    const source = { ...start, x: vertical ? 136 : -280, y: vertical ? -240 : 0 }
    const legacy = question('q', { type: 'wait', name: '입력 1', x: 0, y: 0 })
    const dest = { ...end, x: vertical ? 136 : 1000, y: vertical ? 800 : 0 }
    const sw = { id: 'sw', type: 'switch', name: '입력 3', x: vertical ? 0 : 500, y: vertical ? 180 : -240,
      switchPorts: Array.from({ length: 12 }, (_, i) => ({ id: 'p' + i })) }
    const link = { from: 'q', to: 'e', ...(vertical ? { id: 'original', fromPort: 'out' } : {}), detail: '원본' }
    const original = { version: 3, layoutDirection, resourceWorkspaceId: 'public', palette: [], nodes: [source, legacy, dest, sw],
      edges: [edge('s', 'q'), link, edge('sw', 'e', 'p7')] }
    const before = structuredClone(original)
    const { graph, id } = insertInput(original, 'q')
    assert.deepEqual(original, before)
    const added = graph.nodes.find(n => n.id === id)
    assert.equal(added.name, '입력 2')
    assertSeparate(graph, added, sw)
    assert.deepEqual(graph, { ...before, nodes: [...before.nodes, added],
      edges: [before.edges[0], { ...link, to: id }, before.edges[2], { id: graph.edges.at(-1).id, from: id, fromPort: 'out', to: 'e' }] })
  }
})

test('이미 입력이 있으면 연결이 없는 그 입력 뒤에만 추가하고 무관한 끝은 연결하지 않는다', () => {
  const original = linear(start, question('a', { x: 80.25, y: 220 }))
  original.nodes.push(end)
  const { graph, id } = insertInput(original, 'a')
  assert.deepEqual(graph.nodes.slice(0, -1), original.nodes)
  assert.deepEqual(graph.edges.map(e => [e.from, e.to]), [['s', 'a'], ['a', id]])
  assert.deepEqual(stepIds(graph), ['a', id])
})

test('연결이 하나일 때만 삽입하고 기존 분기와 별개인 노드 위치는 바꾸지 않는다', () => {
  const before = structuredClone(payment)
  const next = insertInput(payment, 'order')
  assert.deepEqual(stepIds(next.graph), ['order', next.id, 'benefits', 'verify'])
  assert.deepEqual(next.graph.edges.filter(e => e.from === 'limit'), payment.edges.filter(e => e.from === 'limit'))
  assert.deepEqual(next.graph.nodes.slice(0,-1), before.nodes)
  assert.deepEqual(payment, before)
  assert.equal(insertionPoint(payment, 'limit'), undefined)
  assert.equal(insertInput(payment, 'deleted'), undefined)
  const fork = linear(start, question('a'), end)
  fork.edges.push(edge('a', 's'))
  assert.equal(insertInput(fork,'a'),undefined)
  assert.equal(insertInput({ nodes: [start, { ...start, id: 's2' }], edges: [] }), undefined)
  const nodes = [start, question('a'), question('b'), end]
  for (const edges of [
    [edge('a', 'b'), edge('b', 'a')], [edge('a', 'missing')], [edge('a', 'b', 'bad')],
    [edge('a', 'b'), { ...edge('b', 'e'), id: 'a-b' }],
  ]) {
    assert.equal(insertionPoint({ nodes, edges }, 'a'), undefined)
    assert.equal(insertInput({ nodes, edges }, 'a'), undefined)
  }
})

test('유효한 범위·선택지·중복 키를 확인하고 이전 입력 노드에도 똑같이 적용한다', () => {
  const amount = { type: 'number', label: '금액', key: 'amount', min: 1, max: 5, integer: true }
  const step = question('first', { type:'wait', waitFields: [amount] })
  assert.equal(fields.inputIssue([step]), undefined)
  assert.equal(fields.numberIssue(1, amount), undefined)
  assert.equal(fields.numberIssue(5, amount), undefined)
  assert.match(fields.numberIssue(0, amount), /이상/)
  assert.match(fields.numberIssue(6, amount), /이하/)
  assert.match(fields.numberIssue(1.1, amount), /정수/)
  assert.match(fields.numberIssue(Infinity, amount), /숫자/)
  assert.match(fields.rangeIssue({ min: 0.2, max: 0.6, integer: true }), /정수/)
  assert.match(fields.inputIssue([{ ...step, waitFields: [{ ...amount, min: 6 }] }]).message, /최솟값/)
  assert.match(fields.inputIssue([{ ...step, waitFields: [amount, { key:' amount ' }] }]).message, /중복/)
})

test('공유 링크의 선입력은 같은 실행의 첫 요청에만 한 번 제출한다', async () => {
  const { direct } = inputSteps(payment)
  const first = { request: direct.request, values: { amount: 1, method:'01' } }
  const running = { id:'a', flowId:'flow', status:'RUNNING' }
  const wait = { ...running, status:'WAITING', pendingInput: first.request }
  let reads = 0
  const answers = []
  const api = {
    get: async () => { reads++; return wait },
    resume: async (id, body) => { answers.push({ id, body }); return { ...running, status:'SUCCEEDED' } },
  }
  const done = await submitFirst(running, first, () => true, api)
  assert.equal(reads, 1)
  assert.equal(done.status, 'SUCCEEDED')
  assert.deepEqual(answers, [{ id:'a', body: { nodeId:'order', formValues:first.values } }])
  for (const other of [
    { ...wait, waitDeadline:'2000-01-01T00:00:00Z' }, { ...wait, waitDeadline:'invalid' },
    { ...wait, pendingInput: { ...wait.pendingInput, nodeId:'other' } }, { ...running, pendingWait: {} },
    { ...running, status:'FAILED' },
  ]) assert.equal(await submitFirst(other, first, () => true, api), other)
  assert.equal(await submitFirst(wait, first, () => false, api), wait)
  await assert.rejects(() => submitFirst(running, first, () => true, { ...api, get: async () => ({ ...wait, id:'other' }) }), /실행 정보/)
  assert.equal(answers.length, 1)
})

test('시작 노드가 없으면 떠 있는 입력 노드에 대해 실행 페이지를 만들지 않는다', () => {
  assert.deepEqual(stepIds(linear(question('missing'), end)), [])
})

test('안내 문구는 선행 단계의 공개 출력만 제안하며 요청·시크릿·환경 참조를 미리보기에서 감춘다', () => {
  const { messageFields, previewMessage, outputUses } = load('../src/work/messageFields.ts')
  assert.deepEqual(outputUses(payment.nodes, undefined, 'order', 'amount').map(item => item.id), ['valid','benefits','limit','approved'])
  assert.deepEqual(outputUses([
    { id: 'q', type: 'input', waitMsg: '{{code}} {{code@req:order}} {{code@other}} {{codeExtra@order}}' },
    { id: 'a', type: 'input', waitMsg: '{{code[1].id@order}} {{code@order}}' },
    { id: 'b', type: 'set', vars: [{ bound: { sourceId: 'order', key: 'code.bank' } }] },
    { id: 'c', type: 'set', vars: [{ bound: { sourceId: 'order', key: 'code', scope: 'req' } }] },
  ], [{ node: 'order', key: 'code' }], 'order', 'code').map(item => item.name), ['a','b','실행 결과'])
  const steps = messageFields(payment.nodes, payment.edges, 'benefits')
  assert.deepEqual(steps.map(f => f.name), ['결제 금액 (원)', '결제 수단'])
  assert.equal(previewMessage('{{amount@order}}원 · {{method@order}}', steps), '〔결제 금액 (원)〕원 · 〔결제 수단〕')
  assert.equal(previewMessage('{{ amount@req:order }} {{ method@env }} {{ method }} {{ other@order }}', steps), '… … … …')
  const graph = linear(start, {
    id: 'pre', type: 'set', vars: [{ key: 'key', secret: true }, { key: 'name' }],
    outputs: [{ key: 'card' }, { key: 'card.code', type: 'secret' }, { key: 'bad key' }],
  }, question('q'), question('after'), end)
  graph.nodes.push(question('unrelated'))
  assert.deepEqual(messageFields(graph.nodes, graph.edges, 'q').map(f => f.name), ['name'])
})

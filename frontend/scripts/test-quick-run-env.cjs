const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, modules = {}) {
  const source = fs.readFileSync(require.resolve('../src/' + file + '.ts'), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } })
  const exports = {}
  vm.runInNewContext(outputText, { exports, require: name => modules[name] })
  return exports
}
const addresses = load('lib/httpAddress', {
  '../canvas/graphAdapter': load('canvas/graphAdapter'),
  './runProgress': load('lib/runProgress'),
  './tokenGrammar': load('lib/tokenGrammar'),
})
const source = fs.readFileSync(require.resolve('../src/work/Launch.tsx'), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
} })
const flow = { id: 'order', currentVersion: 3, workspaceId: 'pc', graph: {
  nodes: [{ id: 'set', type: 'set', vars: [{ key: 'region', value: '{{region@env}}' }] }],
} }
const input = { orderId: '주문-42', amount: 0 }

function fixture(onStarted, openInput) {
  const slots = [], effects = [], runs = [], prepared = [], paths = []
  let index, dirty, launch
  function useState(value) {
    const slot = slots[index++] ??= { value }
    return [slot.value, next => { dirty ||= !Object.is(slot.value, next); slot.value = next }]
  }
  function useEffect(effect, deps) {
    const slot = slots[index++] ??= {}
    if (slot.deps?.length === deps.length && deps.every((d, i) => Object.is(d, slot.deps[i]))) return
    slot.deps = deps
    effects.push(() => { slot.cleanup?.(); slot.cleanup = effect() })
  }
  function store(origin) {
    const envs = { QA: { region: origin + '-private' } }
    return {
      origin, active: null, envs,
      activeEnvName() { return this.active },
      activeEnvSource: () => origin,
      activeEnvVars() { return envs[this.active] },
      getLoadStatus: () => 'ready',
      getEnvStore: () => ({ envs }),
      async prepareForRun(name) { prepared.push([origin, name]) },
    }
  }
  const local = store('local'), server = store('server')
  const scope = {
    current: { id: 'pc', origin: 'local', myRole: 'OWNER' }, scopeKey: 'local:pc',
    remoteKey: 'alice', connected: true, resourceIdentity: { login: 'alice' },
    api: { runsApi: { async run(id, body) { runs.push({ id, body }); return { id: 'receipt' } } } },
  }
  const state = { env: local }
  const bindings = { ready: true, bindings: {} }
  const modules = {
    react: { useState, useRef: current => useState({ current })[0], useEffect, useLayoutEffect: useEffect },
    'react/jsx-runtime': require('react/jsx-runtime'),
    '@tanstack/react-query': { useQueryClient: () => ({ setQueryData() {}, invalidateQueries() {} }) },
    'react-router-dom': { useLocation: () => ({ key: 'task' }), useNavigate: () => (path, options) => {
      state.lastNavigation = options?.state
      paths.push(path)
    } },
    '../app/WorkspaceContext': { useWorkspace: () => scope },
    '../components/ExecutionPlanDialog': { ExecutionPlanDialog: 'plan' },
    '../components/RunEnvironmentPrompt': { RunEnvironmentPrompt: 'prompt' },
    '../components/Modal': { Modal: 'problem' },
    '../lib/environments': { useEnvironment: () => state.env },
    '../lib/useAgentEnvironmentBindings': { useAgentEnvironmentBindings: () => bindings },
    '../lib/useCatalogNavigation': { useCatalogNavigation: () => ({ detail: id => ({
      to: '/flows/' + id + '?space=local%3Apc', state: { catalogReturn: 'list' },
    }) }) },
    '../lib/httpAddress': addresses,
    '../lib/choiceFields': { inputIssue: () => undefined },
    '../lib/reachable': { reachableNodes: graph => graph.nodes },
    '../lib/runEnvironment': { needsEnvironment: graph => graph === flow.graph },
    '../lib/apiError': { apiErrorMessage: error => error.message },
    './runSession': { browserStartKey: (...key) => key },
    './appScheme': { schemeIssue: () => undefined, usesApp: node => !!node.appScheme },
    './inputSteps': { inputSteps: graph => ({ direct: graph.direct, steps: graph.nodes.filter(node => node.type === 'input') }) },
    './model': { screenOf: () => null, at: path => path },
    './pageDraft': { initialPage: graph => graph.screen ?? { fields: [] } },
    './taskValues': { runDefaults: (fields, saved) => ({ values: saved, needsInput: fields.some(f => !saved[f.key]) }) },
    './RunFieldsDialog': { RunFieldsDialog: 'fields' },
  }
  const exports = {}
  vm.runInNewContext(outputText, { exports, require: name => modules[name], window: { setTimeout() {} }, clearTimeout() {} })
  async function render() {
    for (let i = 0; i < 12; i++) {
      index = 0
      dirty = false
      launch = exports.useLaunch(onStarted, openInput)
      effects.splice(0).forEach(effect => effect())
      await new Promise(resolve => setImmediate(resolve))
      if (!dirty) return launch
    }
    assert.fail('useLaunch did not settle')
  }
  function props(type) {
    return launch.views.props.children.find(child => child?.type === type)?.props
  }
  async function start() {
    await render()
    await launch.start(flow, flow, input)
    return render()
  }
  function chooseServer() {
    server.active = 'QA'
    state.env = server
    props('prompt').onChoose(server, 'QA')
  }
  return { state, scope, bindings, server, local, prepared, runs, paths, render, start, props, chooseServer }
}

const begin = { id: 's', type: 'start' }
const blank = { id: 'h', type: 'http', name: '주문 조회', baseUrl: ' ', path: '/orders' }
const edge = (from, to, fromPort) => ({ from, to, fromPort })
const missing = (nodes, edges) => addresses.missingRequiredHttpAddress({ nodes, edges })

test('필수 요청은 실행 순서대로 찾고 미연결, 주석, 실행 순서를 거스르는 순환 연결은 제외한다', () => {
  const first = { ...blank, id: 'first' }
  assert.equal(missing([blank, first, begin], [edge('s', 'first'), edge('first', 'h')]), first)
  assert.equal(missing([blank], []), undefined)
  assert.equal(missing([begin, blank], []), undefined)
  for (const type of ['note', 'group', 'end', 'unknown']) {
    assert.equal(missing([begin, { id: 'a', type }, blank], [edge('s', 'a'), edge('a', 'h')]), undefined)
  }
  assert.equal(missing([begin, blank, { ...blank, baseUrl: 'https://example.test' }], [edge('s', 'h')]), undefined)
  const cycle = [edge('s', 'a'), edge('a', 'h'), edge('h', 'a')]
  const a = { id: 'a', type: 'set' }
  assert.equal(missing([begin, blank, a], cycle), undefined)
  assert.equal(missing([begin, a, blank], cycle), blank)
})

test('IF는 두 분기가 모두 지나는 요청만, 스위치는 선택 트랙과 실행기의 기본 트랙만 확인한다', () => {
  const branch = { id: 'b', type: 'if' }
  const a = { id: 'a', type: 'set' }
  const nodes = [begin, branch, a, blank]
  const arms = [edge('s', 'b'), edge('b', 'h', 'true'), edge('b', 'a', 'false')]
  assert.equal(missing(nodes, arms), undefined)
  assert.equal(missing(nodes, [...arms, edge('a', 'h')]), blank)
  assert.equal(missing(nodes, [...arms, edge('s', 'h')]), blank)
  const track = switchActive => missing([begin, { ...branch, type: 'switch', switchActive }, blank],
    [edge('s', 'b'), edge('b', 'h', '1')])
  assert.equal(track(undefined), blank)
  assert.equal(track('  '), blank)
  assert.equal(track('2'), undefined)
  assert.equal(track('1'), blank)
  assert.equal(track(2), undefined)
  assert.equal(missing([begin, { id: 'b', type: 'switch', switchActive: 'out' }, blank],
    [edge('s', 'b'), edge('b', 'h')]), blank)
})

test('주소가 실행 시 정해지거나 브라우저에서 해석할 수 있으면 안내 없이 통과한다', () => {
  const check = patch => missing([begin, { ...blank, ...patch }], [edge('s', 'h')])
  for (const patch of [
    { agentMock: 'orders' }, { baseUrlBound: { sourceId: 'env', key: 'base' } },
    { path: 'https://example.test/orders' }, { path: '{{ url@previous }}' }, { path: 'http{{ suffix@env }}://example.test' },
    { baseUrl: '{{ url@input }}' }, { reqMode: 'client' }, { reqMode: 'client', path: '../orders' },
    { reqMode: 'client', agentMock: 'old', path: '/orders' }, { path: { key: 'base' } },
  ]) assert.equal(check(patch), undefined)
  for (const patch of [
    { path: '' }, { path: '/orders/{{ id@input }}' }, { path: '?id=5' }, { agentMock: '  ' },
    { path: ' ', agentMock: 'orders', reqMode: 'client' },
  ]) assert.equal(check(patch).id, blank.id)
})

test('저장된 필수 요청에 URL이 없으면 입력을 받거나 실행하지 않고 원래 목록을 보존해 그 요청으로 이동한다', async () => {
  const f = fixture()
  const graph = { nodes: [begin, blank], edges: [edge('s', 'h')], screen: { fields: [{ key: 'amount' }] } }
  f.scope.api.flowsApi = { get: async () => ({ ...flow, graph }) }
  let reads = 0
  f.scope.api.runInputApi = { get: async () => { reads++; return { vars: {} } } }
  await (await f.render()).start(flow)
  assert.equal((await f.render()).pending, '')
  assert.equal(reads, 0)
  assert.equal(f.props('plan'), undefined)
  assert.equal(f.props('fields'), undefined)
  assert.deepEqual(f.prepared, [])
  assert.deepEqual(f.runs, [])
  const modal = f.props('problem')
  assert.match(modal.children.find(c => c?.props.role === 'alert').props.children, /주문 조회.*요청 URL.*Mock/)
  const buttons = modal.children.find(c => c?.type === 'div').props.children
  buttons.find(b => b?.props.children === '요청 URL 입력').props.onClick()
  assert.deepEqual(f.paths, ['/flows/order?space=local%3Apc'])
  assert.equal(f.state.lastNavigation.missingHttpAddress, blank.id)
  assert.equal(f.state.lastNavigation.catalogReturn, 'list')
})

test('입력 페이지도 빈 URL을 차단하고, 선택되지 않은 경로에만 있으면 원래 입력으로 한 번 실행한다', async () => {
  const f = fixture()
  const graph = { nodes: [begin, { id: 'b', type: 'switch', switchActive: '1' }, blank], edges: [edge('s','b'), edge('b','h','1')] }
  const start = async () => {
    await (await f.render()).start(flow, { ...flow, graph }, input)
    await f.render()
  }
  await start()
  assert.ok(f.props('problem'))
  assert.deepEqual(f.runs, [])
  f.props('problem').onClose()
  graph.nodes[1].switchActive = '2'
  await start()
  const plan = f.props('plan')
  plan.onClose()
  plan.onRun({}, {})
  await f.render()
  assert.equal(f.runs.length, 1)
  assert.deepEqual(f.runs[0].body.input, { orderId: '주문-42', amount: 0 })
})

test('브라우저 요청 안내는 Mock을 권하지 않고 계정이 바뀌면 편집 링크를 닫는다', async () => {
  const f = fixture()
  const graph = { nodes: [begin, { ...blank, reqMode: 'client', path: '' }], edges: [edge('s', 'h')] }
  await (await f.render()).start(flow, { ...flow, graph }, input)
  await f.render()
  const message = f.props('problem').children.find(c => c?.props.role === 'alert').props.children
  assert.match(message, /요청 URL/)
  assert.doesNotMatch(message, /Mock/)
  f.scope.remoteKey = 'other'
  await f.render()
  assert.equal(f.props('problem'), undefined)
  assert.deepEqual(f.runs, [])
})

test('환경 선택 취소 후 다시 시작하면 입력을 보존하고 서버 환경 이름만 한 번 전송한다', async () => {
  const f = fixture()
  f.bindings.ready = false
  await f.start()
  assert.equal(f.props('prompt'), undefined)
  f.bindings.ready = true
  await f.render()
  const cancelled = f.props('prompt')
  cancelled.onClose()
  assert.equal((await f.render()).pending, '')
  await f.start()
  cancelled.onChoose(f.server, 'QA')
  await f.render()
  assert.deepEqual(f.prepared, [])
  assert.deepEqual(f.runs, [])
  f.chooseServer()
  await f.render()
  assert.deepEqual(f.prepared, [['server', 'QA']])
  assert.deepEqual(f.runs, [])
  const plan = f.props('plan')
  assert.equal(plan.graph, flow.graph)
  assert.equal(plan.quick, true)
  // The plan closes and submits synchronously in one event.
  plan.onClose()
  plan.onRun({}, {})
  plan.onRun({}, {})
  assert.equal((await f.render()).pending, '')
  assert.equal(f.runs.length, 1)
  const { id, body } = f.runs[0]
  assert.equal(id, flow.id)
  assert.equal(body.versionNo, flow.currentVersion)
  assert.deepEqual(body.input, input)
  assert.equal(body.envSource, 'server')
  assert.equal(body.envName, 'QA')
  assert.equal(body.resourceWorkspaceId, 'public')
  assert.equal(body.resourceIdentity.login, 'alice')
  assert.equal(Object.hasOwn(body, 'env'), false)
  assert.doesNotMatch(JSON.stringify(body), /-private/)
  assert.deepEqual(f.paths, ['/result/receipt'])
})

test('PC에서 서버 로그인 후 이전 선택은 무시하고 새 계정으로 직접 선택해야 실행한다', async () => {
  const f = fixture()
  f.scope.connected = false
  await f.start()
  const old = f.props('prompt')
  Object.assign(f.scope, { connected: true, remoteKey: 'bob', resourceIdentity: { login: 'bob' } })
  await f.render()
  old.onChoose(f.server, 'QA')
  await f.render()
  assert.deepEqual(f.prepared, [])
  f.chooseServer()
  await f.render()
  const plan = f.props('plan')
  plan.onClose()
  plan.onRun({}, {})
  await f.render()
  assert.equal(f.runs.length, 1)
  assert.equal(f.runs[0].body.resourceIdentity.login, 'bob')
})

test('준비 도중 계정이 변경되면 이전 준비가 끝나도 실행 계획을 열지 않는다', async () => {
  const f = fixture()
  let finish
  f.server.prepareForRun = () => new Promise(resolve => { finish = resolve })
  await f.start()
  f.chooseServer()
  await f.render()
  Object.assign(f.scope, { remoteKey: 'bob', resourceIdentity: { login: 'bob' } })
  await f.render()
  finish()
  assert.equal((await f.render()).pending, '')
  assert.ok(f.props('problem'))
  assert.equal(f.props('plan'), undefined)
  assert.deepEqual(f.runs, [])
})

test('삭제된 서버 환경을 같은 이름의 PC 환경으로 대체하지 않고 이전 계정의 실행 요청을 차단한다', async () => {
  const f = fixture()
  f.local.active = f.server.active = 'QA'
  f.state.env = f.server
  delete f.server.envs.QA
  await f.start()
  assert.ok(f.props('prompt'))
  assert.deepEqual(f.prepared, [])
  f.server.envs.QA = { region: 'restored' }
  f.chooseServer()
  await f.render()
  const stale = f.props('plan')
  Object.assign(f.scope, { remoteKey: 'bob', resourceIdentity: { login: 'bob' } })
  await f.render()
  stale.onClose()
  stale.onRun({}, {})
  await f.render()
  assert.ok(f.props('problem'))
  assert.deepEqual(f.runs, [])
})

test('실행 버튼을 더블클릭해도 두 번째 클릭이 막 열린 창을 닫거나 환경을 선택하지 않는다', () => {
  const code = fs.readFileSync(require.resolve('../src/components/Modal.tsx'), 'utf8')
  const exports = {}
  const modules = {
    react: { useRef: current => ({ current }), useEffect() {} },
    'react/jsx-runtime': require('react/jsx-runtime'),
    './useEscapeClose': { useEscapeClose() {} },
  }
  vm.runInNewContext(ts.transpileModule(code, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText, { exports, document: { activeElement: null }, require: name => modules[name] })
  const { props } = exports.Modal({ ariaLabel: '실행 환경 선택', onClose() {} })
  function click(detail) {
    const event = { detail, preventDefault() { this.prevented = true }, stopPropagation() { this.stopped = true } }
    props.onClickCapture(event)
    return [!!event.prevented, !!event.stopped]
  }
  assert.deepEqual(click(2), [true, true])
  assert.deepEqual(click(1), [false, false])
  assert.deepEqual(click(2), [false, false])
  assert.deepEqual(click(0), [false, false])
})


test('제작실 빠른 실행은 입력 취소 시 요청하지 않고 같은 제출을 한 번만 처리한다', async () => {
  const started = []
  const f = fixture((...args) => started.push(args))
  const screen = {title:'주문',fields:[{key:'method',kind:'select'}]}
  f.scope.api.flowsApi = {get: async () => ({...flow, graph: {...flow.graph,screen}})}
  f.scope.api.runInputApi = {get: async () => ({vars:{}})}
  const open = async () => {
    await (await f.render()).start(flow)
    await f.render()
    return f.props('fields')
  }
  const first = await open()
  first.onClose()
  const next = await open()
  first.onRun({method:'STALE'})
  await f.render()
  assert.equal(f.runs.length,0)
  assert.equal(f.props('fields').screen,screen)
  next.onRun({method:'01'})
  next.onRun({method:'BANK'})
  await f.render()
  const plan = f.props('plan')
  plan.onClose()
  plan.onRun({}, {})
  await f.render()
  assert.equal(f.runs.length,1)
  assert.equal(f.runs[0].body.input.method,'01')
  assert.deepEqual(started,[['order','receipt',false]])
  assert.deepEqual(f.paths,[])
})

test('제작실 목록의 버전이 바뀌면 실행하지 않고, 입력이 없으면 입력 창을 건너뛴다', async () => {
  const f = fixture()
  f.scope.api.flowsApi = {get: async () => ({...flow, graph:{...flow.graph}})}
  await (await f.render()).start({...flow,currentVersion:2})
  await f.render()
  assert.ok(f.props('problem'))
  assert.equal(f.runs.length,0)
  f.props('problem').onClose()
  await (await f.render()).start(flow)
  await f.render()
  assert.ok(f.props('plan'))
  assert.equal(f.props('fields'),undefined)
})

test('브라우저의 요청과 결제창은 실행을 새로 만들지 않고 편집기에서 이어간다', async () => {
  for (const node of [{ type:'form', formAction:'about:blank' }, { type:'http', reqMode:'client', baseUrl:'https://example.test' }]) {
    const started = []
    const f = fixture((...args) => started.push(args))
    f.scope.api.flowsApi = { get:async () => ({...flow, graph:{ nodes:[node] }}) }
    await (await f.render()).start(flow)
    await f.render()
    const plan = f.props('plan')
    plan.onClose()
    plan.onRun({}, {})
    await f.render()
    assert.equal(f.runs.length,1)
    assert.deepEqual(started,[['order','receipt',true]])
  }
})

test('바로 입력 가능한 질문은 확인 전에 실행하지 않고, 선행 요청과 앱 스킴은 생성된 실행으로 연결한다', async () => {
  for (const type of ['direct', 'afterLookup', 'scheme']) {
    const opened = []
    const f = fixture(() => assert.fail('캔버스로 이동하면 안 됩니다.'), (...args) => opened.push(args))
    const graph = { nodes: [type === 'scheme' ? {type:'http',appScheme:{}} : {type:'input'}], direct:type === 'direct' }
    f.scope.api.flowsApi = { get:async () => ({...flow, graph}) }
    await (await f.render()).start(flow)
    await f.render()
    assert.equal(f.runs.length, 0)
    if (type === 'direct') {
      assert.equal(f.props('plan'), undefined)
      assert.deepEqual(opened, [['order']])
    } else {
      const plan = f.props('plan')
      plan.onClose()
      plan.onRun({}, {})
      await f.render()
      assert.equal(f.runs.length, 1)
      assert.deepEqual(opened, [['order', 'receipt']])
    }
  }
})

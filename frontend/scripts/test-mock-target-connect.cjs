// 실제 선택기의 버튼과 API 경계를 실행한다. 네트워크나 리스너는 열지 않는다.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
const modules = {}
function load(file, dependencies = modules) {
  const source = fs.readFileSync(path.join(__dirname, '../src', file), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, require: name => dependencies[name] ?? {}, URLSearchParams })
  return exports
}
const jsx = (type, props) => ({ type, props })
const text = item => Array.isArray(item) ? item.map(text).join('') : typeof item === 'string' ? item : item?.props ? text(item.props.children) : ''
function find(item, predicate) {
  if (Array.isArray(item)) return item.map(child => find(child, predicate)).find(Boolean)
  if (item?.props) return predicate(item) ? item.props : find(item.props.children, predicate)
}
let view
modules.react = {
  useRef(value) { return view.slots[view.index++] ??= { current: value } },
  useState(value) {
    const slot = modules.react.useRef(value)
    return [slot.current, next => { slot.current = next }]
  },
  useEffect(fn, deps) {
    const slot = modules.react.useRef()
    if (!slot.deps || deps.some((value, i) => slot.deps[i] !== value)) {
      slot.cleanup?.()
      slot.cleanup = fn()
      slot.deps = deps
    }
  },
}
modules['react/jsx-runtime'] = { jsx, jsxs: jsx }
modules['react-router-dom'] = { useParams: () => ({ id: view.flow }), Link: 'link' }
modules['../lib/catalog'] = load('lib/catalog.ts')
modules['../lib/apiError'] = load('lib/apiError.ts')
modules['./model'] = load('work/model.ts')
modules['./mockTarget'] = load('work/mockTarget.ts')
modules['../auth/AuthContext'] = { useAuth: () => ({ desktop: true, me: { username: view.user } }) }
modules['../store/editorStore'] = { useEditorStore: { getState: () => ({
  flowId: view.flow, selectedId: view.node.id, nodes: [{ id: view.node.id, data: view.node }],
}) } }
modules['../app/WorkspaceContext'] = { useWorkspace: () => view.scope }
modules['../components/AgentSettings'] = { nodeAgent: node => node.executionAgent }
modules['./targetFolders'] = { useTargetFolders: () => ({ data: new Map(), refetch() {} }) }
modules['@tanstack/react-query'] = {
  useQueryClient: () => ({ getQueryData() {}, invalidateQueries() {} }),
  useQuery: ({ queryKey }) => queryKey[0] === 'mock-fleet' ? view.query : { data: view.mock.routeLabels },
}
const { ChooseMock } = load('work/NodeMockTarget.tsx')
const settle = () => new Promise(resolve => setImmediate(resolve))
function open({ tcp = false, local = false, labels = ['POST /pay'], creating = false } = {}) {
  const agent = local ? 'local' : 'server', workspaceId = local ? 'pc' : 'qa'
  const mock = { id: 'm', name: '승인', slug: 'pay', kind: tcp ? 'TCP' : 'HTTP', workspaceId, myRole: 'EDITOR',
    readable: true, enabled: false, currentVersion: 1, routeLabels: labels, routeCount: labels.length,
    tcpPort: tcp ? 19000 : null, listening: false, listener: { agent, state: 'OFF' } }
  const space = { id: workspaceId, origin: agent, myRole: 'EDITOR', name: '실행 위치' }
  const data = { servers: [mock], workspaces: [space] }
  const node = { id: 'request', type: tcp ? 'tcp' : 'http', executionAgent: agent, agentWorkspaceId: local ? undefined : workspaceId,
    agentEnvironment: '테스트', name: '내 초안', method: 'GET', baseUrl: 'https://sample.test', fields: { headers: [{ key: 'A' }] },
    rawBody: '초안', tcpPort: 1234, protocolId: 'protocol', tcpHost: 'old' }
  const detail = () => ({ ...mock, spec: { tcp: tcp ? { port: mock.tcpPort, protocolId: 'protocol' } : null } })
  const v = { slots: [], flow: 'new', user: 'alice', mock, node, writes: [], updates: [], closed: 0, refreshes: 0,
    scope: { current: { id: 'owner', origin: 'server' }, scopeKey: 'owner', remoteKey: 'alice', connected: true, workspaces: [space],
      agentApi: (origin, id) => ({ mocksApi: { get: async () => detail(), update: async (key, body) => {
        v.writes.push([origin, id, key, body.enabled])
        await v.beforeSave?.()
        Object.assign(mock, { enabled: true, listening: tcp && !v.failed, listener: { agent, state: v.failed ? 'FAILED' : 'LISTENING' } })
        return detail()
      } } }) },
    query: { data, refetch: async () => {
      v.refreshes++
      await v.beforeRead?.()
      return { data: v.fresh ?? data }
    } },
  }
  v.render = () => {
    view = v
    view.index = 0
    return ChooseMock({ node, creating, disabled: !!v.disabled, update: patch => v.updates.push(patch), close: () => v.closed++ })
  }
  v.field = label => find(v.render(), el => el.props['aria-label'] === label)
  v.start = () => v.field('승인 켜고 연결')
  return v
}

test('공유 서버를 명시적으로 한 번만 켜고, 고정 경로와 요청 초안을 함께 유지한다', async () => {
  const v = open()
  assert.match(text(v.render()), /공유 서버/)
  assert.equal(v.field('승인 연결'), undefined)
  assert.match(text(v.render()), /꺼짐/)
  assert.equal(v.writes.length, 0)
  const action = v.start().onClick
  const first = action()
  assert.equal(v.start().disabled, true)
  await Promise.all([first, action()])
  assert.deepEqual(v.writes, [['server', 'qa', 'm', true]])
  assert.equal(v.closed, 1)
  assert.equal(v.updates.length, 1)
  assert.equal(v.refreshes, 2)
  assert.deepEqual({ ...v.node, ...v.updates[0] }, { ...v.node, agentMock: 'pay', method: 'POST', path: '/pay', baseUrl: '', baseUrlBound: null })
})

test('여러 경로는 먼저 선택하고, 기존 경로 유지와 새 단계 만들기를 구분한다', async () => {
  for (const [label, path] of [['GET /status', '/status'], ['keep', '/draft'], ['GET /users/{id}', undefined]]) {
    const v = open({ creating: label !== 'keep', labels: ['GET /status', 'GET /users/{id}'] })
    if (label === 'keep') v.node.path = '/draft'
    assert.equal(v.start(), undefined)
    v.field('승인 경로 선택').onClick()
    assert.equal(v.start().disabled, true)
    v.field('승인 연결할 경로').onChange({ target: { value: label } })
    assert.equal(v.writes.length, 0)
    assert.equal(v.start().disabled, false)
    await v.start().onClick()
    const result = { ...v.node, ...v.updates[0] }
    assert.equal(result.agentMock, 'pay')
    assert.equal(result.path, path)
    assert.equal(result.name, label === 'keep' ? '내 초안' : '승인')
  }
})

test('내 PC TCP는 수신을 확인하고, 켜기 실패 후 다시 시도할 수 있다', async () => {
  const v = open({ tcp: true, local: true })
  assert.doesNotMatch(text(v.render()), /공유 서버/)
  v.beforeSave = async () => { throw Error('포트 사용 중') }
  await v.start().onClick()
  assert.match(text(v.render()), /포트 사용 중/)
  assert.equal(v.mock.enabled, false)
  assert.equal(v.closed, 0)
  assert.equal(v.updates.length, 0)
  v.beforeSave = undefined
  assert.equal(v.start().disabled, false)
  await v.start().onClick()
  assert.deepEqual(v.writes.at(-1), ['local', 'pc', 'm', true])
  assert.deepEqual({ ...v.node, ...v.updates[0] }, { ...v.node, agentMock: 'pay', tcpHost: '', tcpPort: undefined, tcpPortEnvKey: undefined })
  const failed = open({ tcp: true })
  failed.failed = true
  await failed.start().onClick()
  assert.equal(failed.closed, 0)
  assert.equal(failed.updates.length, 0)
  assert.match(text(failed.render()), /수신 중지/)
  assert.equal(failed.start(), undefined)
})

test('권한 없는 대상과 꺼진 포트는 활성화하지 않는다. 빈 목록에서는 해당 공간의 관리 탭을 연다', () => {
  const v = open({ tcp: true })
  v.disabled = true
  assert.equal(v.start(), undefined)
  const viewer = open()
  viewer.mock.myRole = 'VIEWER'
  assert.equal(viewer.start(), undefined)
  assert.match(text(viewer.render()), /읽기 전용/)
  const missing = open({ tcp: true })
  missing.mock.tcpPort = null
  assert.equal(missing.start(), undefined)
  const empty = open()
  empty.query.data.servers = []
  const link = find(empty.render(), el => el.type === 'link')
  assert.equal(link.target, '_blank')
  assert.equal(link.to, '/mocks?space=server%3Aqa&serverSpace=qa')
  empty.field('Mock 목록 새로고침').onClick()
  assert.equal(empty.refreshes, 1)
  assert.equal(empty.closed, 0)
})

test('최신 상태가 다른 공간·버전·권한이면 연결도 켜기도 수행하지 않는다', async () => {
  for (const changes of [{ workspaceId: 'other' }, { currentVersion: 2 }, { myRole: 'VIEWER' }, { readable: false }]) {
    const v = open()
    v.fresh = { ...v.query.data, servers: [{ ...v.mock, ...changes }] }
    await v.start().onClick()
    assert.equal(v.writes.length + v.updates.length + v.closed, 0)
    assert.ok(find(v.render(), el => el.props.role === 'alert'))
  }
  const v = open()
  Object.assign(v.mock, { enabled: true, listener: { agent: 'server', state: 'LISTENING' } })
  v.query.isStale = true
  v.fresh = { ...v.query.data, servers: [{ ...v.mock, enabled: false }] }
  await v.field('승인 연결').onClick()
  assert.equal(v.writes.length + v.updates.length + v.closed, 0)
})

test('확인 중 닫기·계정 전환은 켜기를 중지하고, 켜는 도중 흐름을 바꾸면 초안을 건드리지 않는다', async () => {
  for (const change of [v => v.field('닫기').onClick(), v => { v.user = 'bob' }, v => { v.scope.remoteKey = 'other' }, v => { v.flow = 'other' }]) {
    const v = open()
    const gate = Promise.withResolvers()
    v.beforeRead = () => gate.promise
    const pending = v.start().onClick()
    change(v)
    v.render()
    gate.resolve()
    await pending
    assert.equal(v.writes.length + v.updates.length, 0)
  }
  const v = open()
  const gate = Promise.withResolvers()
  v.beforeSave = () => gate.promise
  const pending = v.start().onClick()
  await settle()
  assert.equal(v.writes.length, 1)
  v.flow = 'other' // 저장소만 먼저 바뀌고 라우트가 렌더링되기 전
  gate.resolve()
  await pending
  assert.equal(v.updates.length, 0)
})


test('꺼진 단일 경로는 이미 같은 요청을 사용해도 켜고 연결 버튼 하나만 제공한다', async () => {
  const v = open()
  Object.assign(v.node, { path: '/pay', method: 'POST', agentMock: 'pay' })
  const row = find(v.render(), el => el.props.className === 'fl-target-item')
  const actions = []
  find(row.children, el => { if (el.type === 'button') actions.push(el.props['aria-label']) })
  assert.deepEqual(actions, ['승인 켜고 연결'])
  assert.equal(v.field('승인 연결할 경로'), undefined)
  await v.start().onClick()
  assert.equal(v.updates.length, 1)
  assert.equal(v.updates[0].method, undefined)
  assert.equal(v.updates[0].path, undefined)
})

test('새로 연 캔버스는 필요한 실행 위치마다 Mock 목록을 한 번만 구독하고 폴링하지 않는다', () => {
  let pc = true
  const calls = []
  const { useMockNames } = load('canvas/useMockNames.ts', {
    './graphAdapter': { asGraphNode: item => item },
    '../lib/agentEnvironments': load('lib/agentEnvironments.ts'),
    '../auth/AuthContext': { useAuth: () => ({ desktop: pc }) },
    '@tanstack/react-query': { useQuery: opts => {
      assert.equal(opts.refetchInterval, false)
      assert.equal(opts.retry, false)
      if (opts.enabled) { assert.ok(opts.staleTime > 0); opts.queryFn() }
    } },
  })
  const scope = { remoteKey: 'alice', connected: true, current: { origin: 'local' },
    workspaces: [{ id: 'pc', origin: 'local' }],
    agentApi: (origin, id) => ({ mocksApi: { fleet: () => calls.push(origin + '/' + id) } }),
  }
  const http = { data: { agentMock: 'pay', type: 'http' } }
  const tcp = { data: { agentMock: 'wire', type: 'tcp', executionAgent: 'server' } }
  useMockNames([http, tcp], scope, false)
  useMockNames([{ data: {type:'input'} }, { data: { ...http.data, reqMode: 'client' } },
    { ...http, hidden: true }, { data: { ...tcp.data, collapsed: true } }], scope, true)
  assert.deepEqual(calls, [])
  useMockNames([http, http, http, tcp, tcp], scope, true)
  assert.deepEqual(calls.splice(0), ['local/pc', 'server/public'])
  scope.connected = false
  useMockNames([http, tcp], scope, true)
  assert.deepEqual(calls.splice(0), ['local/pc'])
  pc = false
  useMockNames([http, tcp], scope, true)
  assert.deepEqual(calls, [])
})

test('각 카드는 추가 요청 없이 Mock 이름과 경로를 구분하고 다른 공간의 이름과 쿼리를 노출하지 않는다', () => {
  const node = { id: 'http', type: 'http', agentMock: 'payments', path: '/payments?token=private' }
  const target = { readable: true, kind: 'HTTP', workspaceId: 'qa', slug: 'payments', name: '결제 응답 샘플' }
  const servers = [{ ...target, workspaceId: 'other', name: '다른 공간' }, { ...target, readable: false, name: '비공개' }, target]
  const renderJsx = (type, props) => typeof type === 'function' ? type(props) : jsx(type, props)
  const resources = { agent: 'server', workspaceId: 'qa', available: true, key: [], api: { protocolsApi: {}, mocksApi: { fleet() { assert.fail('카드가 직접 목록을 요청함') } } } }
  const { NodeCard } = load('canvas/NodeCard.tsx', {
    'react/jsx-runtime': { jsx: renderJsx, jsxs: renderJsx }, '@xyflow/react': { Position: {} },
    '../store/editorStore': { useEditorStore: select => select({}) },
    '../lib/reachable': { getReachInfoCached: () => ({ hasStart: false }) },
    '../lib/httpAddress': load('lib/httpAddress.ts'),
    '../app/WorkspaceContext': { useWorkspace: () => ({ remoteKey: 'alice' }) },
    '../components/AgentSettings': { useNodeResources: () => resources },
    './graphAdapter': { asGraphNode: item => item }, './stepActions': { useStepActions: () => ({}) },
    './nodeMeta': { METHOD_COLOR: {}, typeLabel: () => 'HTTP' },
    '@tanstack/react-query': { useQuery: query => {
      if (query.queryKey[0] !== 'mock-fleet') return {}
      assert.equal(query.enabled, false)
      assert.deepEqual([...query.queryKey], ['mock-fleet', 'server', 'alice'])
      return { data: { servers } }
    } },
  })
  const label = () => text(NodeCard({ data: node }))
  assert.match(label(), /Mock 결제 응답 샘플 → \/payments/)
  assert.doesNotMatch(label(), /private|payments\/payments/)
  servers.pop()
  assert.match(label(), /Mock ID payments → \/payments/)
  assert.doesNotMatch(label(), /다른 공간|비공개/)
  node.reqMode = 'client'
  assert.doesNotMatch(label(), /Mock ID/)
})

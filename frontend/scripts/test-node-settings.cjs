// Actual node-setting handlers: IME, source preservation, read-only and save-before-test.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
const sameDeps = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]))
let rendering, fields = [], focused, inputLabels = []
const frames = new Set(), addressFocus = [], captionActions = [], clipboard = []
const document = { body: { matches: () => false } }
document.activeElement = document.body
const nextFrame = () => { for (const callback of frames) { frames.delete(callback); callback() } }
const react = {
  lazy: () => 'code-editor', Suspense: 'suspense',
  useState(initial) { const index = rendering.index++, slot = rendering.slots[index] ??= { value: typeof initial === 'function' ? initial() : initial }; return [slot.value, value => { slot.value = typeof value === 'function' ? value(slot.value) : value }] },
  useRef(initial) { return react.useMemo(() => ({ current: initial }), []) },
  useMemo(make, deps) { const index = rendering.index++; if (!rendering.slots[index] || !sameDeps(rendering.slots[index].deps, deps)) rendering.slots[index] = { value: make(), deps }; return rendering.slots[index].value },
  useEffect(effect, deps) { const index = rendering.index++, previous = rendering.slots[index]; if (!previous || !sameDeps(previous.deps, deps)) { const slot = rendering.slots[index] = { deps }; rendering.effects.push(() => { previous?.cleanup?.(); slot.cleanup = effect() }) } },
}
const jsx = (type, props, key) => {
  if (props?.['data-http-address']) props.ref.current = { querySelector: () => ({
    textContent: props.children.props.value, focus: opts => addressFocus.push(opts), closest: () => null,
  }) }
  if (props?.['data-input-settings']) props.ref.current = { querySelector: selector => selector === '[data-input-label]' && ({
    value: node.waitFields[0].label, closest: () => null, focus: () => captionActions.push('focus'), select: () => captionActions.push('select'),
  }) }
  if (props?.className === 'fl-node-input-fields') props.ref.current = { querySelectorAll: () => inputLabels }
  return { type, props, key }
}
function renderer(component) {
  const state = { slots: [], effects: [], index: 0 }
  const render = () => { rendering = state; state.index = 0; state.effects = []; const tree = component(); rendering = null; state.effects.forEach(effect => effect()); return tree }
  render.unmount = () => state.slots.forEach(slot => slot.cleanup?.())
  return render
}
function walk(node, predicate, found = []) { if (Array.isArray(node)) node.forEach(child => walk(child, predicate, found)); else if (node && typeof node === 'object') { if (predicate(node)) found.push(node); walk(node.props?.children, predicate, found) } return found }
const text = node => Array.isArray(node) ? node.map(text).join('') : node && typeof node === 'object' ? text(node.props?.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : ''
const find = (tree, predicate) => walk(tree, predicate)[0]
const byLabel = (tree, label) => find(tree, node => node.props?.['aria-label'] === label)
const button = (tree, label) => find(tree, node => node.type === 'button' && text(node).trim() === label)
const enter = (composing = false) => ({ key: 'Enter', keyCode: composing ? 229 : 13, nativeEvent: { isComposing: composing }, preventDefault() {} })
const saved = new Map(), notices = []
let id = 0, canEdit = true, mockFleet, environment = {}
function load(file, modules = {}, extra = '') {
  const exports = {}, code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8') + extra, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText
  vm.runInNewContext(code, { exports, require: name => modules[name] ?? {}, localStorage: { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) }, navigator: { clipboard: { writeText: async value => clipboard.push(value) } }, setTimeout, clearTimeout, structuredClone,
    document, URLSearchParams, requestAnimationFrame: cb => { frames.add(cb); return cb }, cancelAnimationFrame: cb => frames.delete(cb) })
  return exports
}
const grammar = load('lib/tokenGrammar.ts'), bulk = load('lib/bulkPaste.ts')
const modules = { react, 'react/jsx-runtime': { jsx, jsxs: jsx }, '../design/ui': { ui: {} }, '../lib/ids': { newId: () => `field-${++id}` }, '../lib/bulkPaste': bulk, '../lib/tokenGrammar': grammar, '../components/toast': { toast: message => notices.push(message) } }
modules['../work/appScheme'] = load('work/appScheme.ts')
modules['../lib/bodyConvert'] = load('lib/bodyConvert.ts')
modules['../lib/httpPreview'] = load('lib/httpPreview.ts', { './tokenGrammar': grammar, './bodyConvert': modules['../lib/bodyConvert'] })
modules['../lib/curl'] = load('lib/curl.ts')
modules['../lib/httpAddress'] = load('lib/httpAddress.ts', { './tokenGrammar': grammar })
modules['../work/pageDraft'] = { publicResultKeys: n => (n.outputs ?? []).map(o=>o.key) }
modules['../canvas/StepButtons'] = { RestoreLink: 'restore-link' }
modules['../work/NodeMockTarget'] = { NodeMockTarget: 'mock-target' }
const { makeNode } = load('canvas/nodeFactory.ts', modules)
let node = { id: 'http', type: 'http', method: 'POST', bodyType: 'json', jsonRaw: true, rawBody: '{"name":"처음"}', baseUrl: 'https://api.test', path: '/orders', fields: { params: [], headers: [], body: [] }, outputs: [] }
const updates = [], order = [], apiRuns = []
const inputVariables = { orderId: '처음 입력' }
const structureChanges = []
let preparation, failSave = false
const store = { flowId: 'flow', selectedId: 'http', edges: [], dirty: true, readOnly: false, nodes: [{ id: 'http', data: node }], updateNodeData: (nodeId, patch) => { updates.push({ nodeId, patch }); node = { ...node, ...patch }; store.nodes = [{ id: node.id, data: node }]; store.dirty = true }, getGraph: () => ({ nodes: [{ ...node }], edges: [] }), markSaved: version => { store.dirty = false; store.savedVersion = version }, deleteNode: () => structureChanges.push('delete'), selectNode() {}, removeEdge() {}, duplicateSelection: () => structureChanges.push('duplicate'), focusNode() {} }
const useEditorStore = selector => selector(store); useEditorStore.getState = () => store
store.clearNewNodeFocus = nodeId => { if (store.newNodeFocusId === nodeId) store.newNodeFocusId = null }
const api = { runsApi: { runNode: async (_flow, _node, body) => { order.push('run'); apiRuns.push(body); return { ok: true, output: { name: '최신 결과' } } }, listForFlow: async () => [] }, flowsApi: { saveVersion: async (_flow, body) => { order.push('save'); if (failSave) throw Error('저장 실패'); assert.equal(body.graph.nodes[0].rawBody, node.rawBody); return { versionNo: 7 } } }, environmentsApi: { list: async () => [] }, secretsApi: { list: async () => [] } }
const scope = { current: { origin: 'local', id: 'pc' }, scopeKey: 'local:pc', connected: true, resourceIdentity: { serverUrl: 'https://company.test', login: 'alice' } }
Object.assign(modules, {
  '../lib/choiceFields': load('lib/choiceFields.ts'), '../components/ChoiceEditor': { ChoiceEditor: 'choice-editor' },
  '../app/WorkspaceContext': { useApi: () => api, useWorkspace: () => scope },
  '../lib/responseMapping': load('lib/responseMapping.ts', { './bulkPaste': bulk }), './ResponseMapping': { ResponseMapping: 'mapping' },
  '../lib/frontendMock': { FRONTEND_MOCK: true }, '../auth/AuthContext': { usePermissions: () => ({ canEdit }) },
  '@tanstack/react-query': { useQueryClient: () => ({ invalidateQueries() {} }), useQuery: options => ({ data: options.queryKey[0] === 'lastNodeRun' ? null : options.queryKey[0] === 'mock-fleet' ? mockFleet : [], isSuccess: true }) }, axios: { isAxiosError: () => false },
  '../canvas/graphAdapter': { asGraphNode: value => value }, '../canvas/nodeMeta': { typeLabel: type => type, typeIcon: () => '', METHOD_COLOR: {}, catColor: () => 'black' },
  '../lib/environments': { useEnvironment: () => ({ prepareForRun: async () => { order.push('prepare'); await preparation }, activeEnvVars: () => ({}), activeEnvName: () => '개발', activeEnvSource: () => 'local' }), useEnvStore: () => ({ active: '개발', envs: { 개발: environment } }) },
  '../lib/runInput': { useRunInput: () => inputVariables, useRunInputActions: () => ({ activeInputVars: () => ({ ...inputVariables }) }) }, '../store/editorStore': { useEditorStore }, '../lib/reachable': load('lib/reachable.ts'),
  '../binding/upstream': { bindableSources: () => [] }, '../binding/TokenInput': { TokenInput: 'token-input' },
  './KeyValueEditor': { KeyValueEditor: 'key-value' },
  '../lib/useTransformCatalog': { useTransformCatalog: () => ({ query: { data: [] } }) },
  '../components/AgentSettings': { useNodeResources: () => ({ api, agent: 'local', workspaceId: 'pc', environmentKey: [], key: [], available: true, crossBoundary: false }), usesOwnerResources: () => true, isBrowserRequest: n => n.reqMode === 'client' },
  '../lib/useAgentEnvironmentBindings': { useAgentEnvironmentBindings: () => ({ save: async () => ({}), bindings: {} }) }, '../lib/agentEnvironments': load('lib/agentEnvironments.ts'),
  '../lib/presence': { presence: { sendSaved() {} } }, '../lib/appBase': { appUrl: value => value },
})
const requestFields = load('binding/requestFields.ts', { ...modules, '../work/model': load('work/model.ts'), '../work/pageDraft': load('work/pageDraft.ts') })
modules['../binding/requestFields'] = requestFields
modules['../binding/simpleCondition'] = load('binding/simpleCondition.ts')
modules['./ConditionBuilder'] = load('panels/ConditionBuilder.tsx', { ...modules, '../binding/requestFields': requestFields })
const property = load('panels/PropertyPanel.tsx', modules, '\nexport { OutputsEditor, VarsEditor, ConditionEditor, coerceUpstreamInput };')
for (const type of ['string', 'select', 'radio', 'textarea']) {
  assert.equal(property.coerceUpstreamInput('007', type), '007')
  assert.equal(property.coerceUpstreamInput('false', type), 'false')
}
assert.equal(property.coerceUpstreamInput('32000', 'number'), 32000)
assert.equal(property.coerceUpstreamInput('true', 'boolean'), true)
assert.equal(property.coerceUpstreamInput('32000'), 32000)
const fieldEditor = load('panels/KeyValueEditor.tsx', modules)
// 실제 Mock 선택기의 목록 행을 누른다. 고정 경로 하나만 있는 경우의 바로 연결 여부를 패널까지 확인한다.
const mockPicker = load('work/NodeMockTarget.tsx', {
  ...modules,
  'react-router-dom': { useParams: () => ({ id: 'flow' }) },
  '../app/WorkspaceContext': { useWorkspace: () => ({ ...scope, workspaces: [scope.current], agentApi: () => ({ mocksApi: {} }) }) },
  '../auth/AuthContext': { useAuth: () => ({ desktop: true }) },
  '../components/AgentSettings': { nodeAgent: () => 'local' },
  './targetFolders': { useTargetFolders: () => ({ data: new Map() }) },
  './mockTarget': load('work/mockTarget.ts', { './model': load('work/model.ts', { '../lib/catalog': load('lib/catalog.ts') }) }),
  '@tanstack/react-query': {
    useQueryClient: () => ({ getQueryData() {} }),
    useQuery: ({ queryKey }) => queryKey[0] === 'mock-fleet' ? { data: { workspaces: [], servers: [{
      name: '승인', slug: 'pay', id: 'm', workspaceId: 'pc', kind: 'HTTP', enabled: true, readable: true,
      routeLabels: ['POST /approve'], routeCount: 1,
    }] } } : {},
  },
})
const token = (tree, label) => find(tree, element => element.type === 'token-input' && element.props.ariaLabel === label)
async function testHttpAddress() {
  const fresh = makeNode('http', 20, 30)
  assert.equal(fresh.baseUrl, '')
  assert.equal(fresh.path, '')
  assert.equal(fresh.outputs.length, 0)
  const { missingHttpAddress, addressQuery, queryFields, requestUrlTemplate } = modules['../lib/httpAddress']
  const missing = patch => missingHttpAddress({ ...fresh, ...patch })
  for (const patch of [{}, { baseUrl: 'htps://pay.test' }, { path: 'ftp://pay.test', reqMode: 'client' }, { path: '/' }, { path: '?q=1' }, { baseUrl: '?q=1' }, { agentMock: '  ' }, { agentMock: 'pay', reqMode: 'client' }]) {
    assert.equal(missing(patch), true)
  }
  for (const patch of [{baseUrl:'https://{{ host@env }}/pay'}, { baseUrl:'{{ address@env }}' }, {baseUrl:'HTTPS://gateway.test'}, { agentMock: 'pay', baseUrl:'htps://unused' }, { agentMock: 'pay' }, { baseUrlBound: { key: 'base', sourceId: 'env' } }, { path: 'https://example.test/' },
    { path: '{{ base@env }}/v1/' }, { reqMode: 'client', path: '/orders' }, { type: 'tcp' }]) assert.equal(missing(patch), false)
  assert.equal(addressQuery({ baseUrl: 'https://example.test/?q=1', path: '/keep' }), undefined)
  assert.equal(addressQuery({ baseUrl: '{{ now:HH?mm }}' }), undefined)
  for (const query of ['flag', '=no-name', 'q=%ZZ', 'q=%7B%7Bkey%40secret%7D%7D']) assert.equal(queryFields(query), null)
  assert.equal(requestUrlTemplate('https://api.test/?existing=1', { fields: { params: [
    { key: 'A+B', value: 'a&{{ key@one }}' }, { key: 'id', bound: { key: 'ref', sourceId: 'two' } },
  ] } }), 'https://api.test/?existing=1&A%2BB=a%26{{ key@one }}&id={{ ref@two }}')
  const { mockRuntimeAddress, mockRuntimeBase, fixedHttpOrigin } = modules['../lib/httpAddress']
  assert.equal(fixedHttpOrigin('https://sandbox.test/payments/{{ order@env }}'), true)
  assert.equal(fixedHttpOrigin('https://{{ host@env }}/orders'), false)
  assert.equal(fixedHttpOrigin('{{ API_BASE_URL@env }}/orders'), false)
  const target = { readable:true, workspaceId:'qa', slug:'pay', kind:'HTTP', basePath:'/mock/ws/qa/pay' }
  const selectedMock = {agentMock:'pay', path:'/begin', fields:{params:[{key:'ref',value:'A+B'}]}}
  const fleet = {httpPort:18080,contextPath:'/flow/',servers:[target]}
  assert.equal(mockRuntimeBase(fleet,'local','qa',selectedMock), 'http://localhost:18080/flow/mock/ws/qa/pay')
  assert.equal(mockRuntimeBase(fleet,'local','public',selectedMock), undefined)
  assert.equal(mockRuntimeAddress(fleet,'local','qa',{...selectedMock,path:'/pay'}), 'http://localhost:18080/flow/mock/ws/qa/pay/pay?ref=A%2BB')
  assert.equal(mockRuntimeAddress(fleet,'local','qa',selectedMock), 'http://localhost:18080/flow/mock/ws/qa/pay/begin?ref=A%2BB')
  assert.equal(mockRuntimeAddress(fleet,'server','qa',selectedMock), 'http://127.0.0.1:18080/flow/mock/ws/qa/pay/begin?ref=A%2BB')
  assert.equal(mockRuntimeAddress(fleet,'server','public',selectedMock), undefined)
  assert.equal(mockRuntimeAddress({...fleet,servers:[{...target,readable:false}]},'server','qa',selectedMock), undefined)
  const select = (data, added = false) => {
    node = data
    Object.assign(store, { selectedId: node.id, nodes: [{ id: node.id, data: node }], newNodeFocusId: added ? node.id : null })
  }
  select(fresh, true)
  const panel = renderer(() => property.PropertyPanel({ modal: false, nodeTest: null, setNodeTest() {} }))
  let tree = panel()
  assert.equal(token(tree, '요청 URL').props.value, '')
  assert.equal(token(tree, '요청 URL').props.trimPaste, true)
  assert.equal(token(tree, '요청 경로'), undefined)
  assert.equal(find(tree, e => e.type === 'key-value' && e.props.warnDupes === false).props.connectValues, '쿼리')
  assert.equal(find(tree, e => e.type === 'key-value' && e.props.rows === fresh.fields.headers).props.connectValues, undefined)
  nextFrame()
  assert.equal(addressFocus.at(-1).preventScroll, true)
  assert.equal(store.newNodeFocusId, null)
  tree = panel()
  nextFrame()
  assert.equal(addressFocus.length, 1)
  order.length = 0
  await button(tree, '이 노드 테스트').props.onClick()
  assert.deepEqual(order, [], 'missing URL does not save or run a blank node')
  assert.match(notices.at(-1), /요청 URL/)
  assert.equal(addressFocus.length, 2)
  environment = { GATEWAY: 'https://dev.example.test', ORDER_ID: '42' }
  select({ ...fresh, baseUrl: 'https://example.test', path: '/payments' })
  tree = panel()
  const address = token(tree, '요청 URL').props
  assert.equal(address.isUrlVariable('API_BASE_URL'), true)
  assert.equal(address.isUrlVariable('GATEWAY'), true)
  assert.equal(address.isUrlVariable('ORDER_ID'), false)
  assert.equal(token(tree, '요청 경로').props.isUrlVariable, undefined)
  address.onChange('{{ API_BASE_URL@env }}')
  assert.equal(node.baseUrl + node.path, '{{ API_BASE_URL@env }}/payments')
  environment = {}
  select(fresh)
  tree = panel()
  const url = 'https://orders.test/v1/{{ id@entry }}?kind=A%26B&kind=%ED%95%9C+%EA%B8%80'
  token(tree, '요청 URL').props.onChange(url)
  tree = panel()
  assert.equal(node.baseUrl + node.path, url)
  button(tree, 'cURL 복사').props.onClick()
  assert.equal(clipboard.at(-1), "curl -X GET '" + url + "'")
  button(tree, '쿼리 2개를 필드로 옮기기').props.onClick()
  tree = panel()
  assert.equal(node.baseUrl, 'https://orders.test/v1/{{ id@entry }}')
  assert.deepEqual(Array.from(node.fields.params, row => [row.key, row.value]), [['kind', 'A&B'], ['kind', '한 글']])
  button(tree, 'cURL 복사').props.onClick()
  assert.equal(clipboard.at(-1), "curl -X GET '" + url + "'", 'reserved characters are encoded once after moving fields')
  button(tree, '경로 추가').props.onClick()
  tree = panel()
  token(tree, '요청 경로').props.onChange('/')
  tree = panel()
  token(tree, '요청 URL').props.onChange('https://orders.test')
  tree = panel()
  assert.equal(node.path, '/')
  assert.match(text(tree), /https:\/\/orders\.test\//)
  const choose = tree => {
    let closed = false
    const component = find(tree, e => e.type === 'mock-target')
    const picker = renderer(() => mockPicker.ChooseMock({ ...component.props, close() { closed = true } }))
    const list = picker()
    byLabel(list, '승인 연결').props.onClick()
    assert.equal(closed, true)
    picker.unmount()
    return list
  }
  assert.ok(button(choose(tree), '경로 선택'))
  assert.equal(node.method, 'GET')
  assert.equal(node.path, '/', 'choosing a mock keeps an explicit root route')
  select(makeNode('http', 0, 0))
  panel()
  tree = panel()
  nextFrame()
  assert.equal(addressFocus.length, 2, 'selection of a saved blank request does not focus the editor')
  assert.equal(button(choose(tree), '경로 선택'), undefined)
  tree = panel()
  assert.equal(node.agentMock, 'pay')
  assert.match(text(tree), /Mock ID pay/)
  mockFleet = { servers: [{ workspaceId: 'pc', kind: 'HTTP', readable: true, name: '결제 응답 샘플', slug: 'pay' }] }
  tree = panel()
  assert.match(text(tree), /Mock 결제 응답 샘플/)
  assert.equal(token(tree, '요청 경로').props.value, '/approve')
  mockFleet = undefined
  assert.equal(node.method, 'POST')
  assert.equal(node.path, '/approve')
  assert.equal(button(tree, '본문').props['aria-pressed'], true)
  assert.equal(find(tree, e => e.type === 'key-value' && e.props.rows === node.fields.body).props.connectValues, '본문')
  button(tree, '주소 직접 입력').props.onClick()
  tree = panel()
  assert.equal(token(tree, '요청 경로').props.value, '/approve')
  const curl = command => {
    button(tree, 'cURL 붙여넣기').props.onClick()
    byLabel(panel(), 'cURL 명령').props.onChange({ target: { value: command } })
    button(panel(), '적용').props.onClick()
    tree = panel()
  }
  curl("curl -X POST 'https://api.test/start?a=1' --data '{\"a\":1}'")
  assert.equal(node.path, '')
  assert.equal(node.rawBody, '{"a":1}')
  curl("curl -X HEAD 'https://api.test/'")
  assert.equal(button(tree, '쿼리').props['aria-pressed'], true)
  assert.equal(node.rawBody, '{"a":1}')
  button(tree, 'cURL 복사').props.onClick()
  assert.equal(clipboard.at(-1), "curl -X HEAD 'https://api.test/'")
  curl("curl -X PATCH 'https://api.test/next'")
  assert.equal(button(tree, '본문 (•)').props['aria-pressed'], true)
  const bound = { sourceId: 'env', key: 'base' }
  select({ ...node, baseUrl: '', baseUrlBound: bound, path: '/orders?o=1', rawParams: 'raw=2', paramsRaw: true })
  tree = panel()
  button(tree, '쿼리 1개를 Raw로 옮기기').props.onClick()
  assert.equal(node.rawParams, 'o=1&raw=2')
  assert.equal(node.baseUrlBound, bound)
  assert.equal(node.path, '/orders')
  select({ ...fresh, baseUrl: 'https://api.test?a=%ZZ' })
  tree = panel()
  button(tree, '쿼리 1개를 필드로 옮기기').props.onClick()
  assert.equal(node.baseUrl, 'https://api.test?a=%ZZ')
  assert.match(notices.at(-1), /그대로/)
  select(makeNode('http', 0, 0), true)
  panel()
  document.activeElement = { matches: () => false }
  nextFrame()
  assert.equal(store.newNodeFocusId, null)
  assert.equal(addressFocus.length, 2, 'a new request cannot steal focus moved during the frame')
  document.activeElement = document.body
  select(makeNode('input', 0, 0), true)
  tree = panel()
  assert.ok(text(tree).indexOf('입력 항목') < text(tree).indexOf('제한 시간'))
  nextFrame()
  assert.equal(store.newNodeFocusId, null)
  assert.deepEqual(captionActions, ['focus', 'select'])
  panel(); nextFrame()
  select(makeNode('input', 0, 0), true)
  node.waitFields[0].label = '금액'
  panel(); nextFrame()
  select(makeNode('input', 0, 0), true)
  store.readOnly = true
  panel(); nextFrame()
  store.readOnly = false
  panel(); nextFrame()
  select(makeNode('input', 0, 0), true)
  panel()
  document.activeElement = { matches: () => true }
  nextFrame()
  document.activeElement = document.body
  assert.deepEqual(captionActions, ['focus', 'select'], 'no repeat, custom label, locked or displaced focus')
  panel.unmount()
  const previews = []
  const props = { modal: false, nodeTest: null, setNodeTest() {}, onPreviewInput: id => previews.push(id) }
  const inspector = renderer(() => property.PropertyPanel(props))
  const preview = () => button(inspector(), '페이지 미리보기')
  assert.equal(preview(), undefined, 'a draft without a start node has no input page')
  store.nodes = [{ id: 'start', data: { id: 'start', type: 'start' } }, ...store.nodes]
  assert.equal(preview(), undefined, 'disconnected steps have no preview')
  store.edges = [{ source: 'start', target: node.id }]
  const beforePreview = order.length
  preview().props.onClick()
  props.modal = true
  preview().props.onClick()
  assert.deepEqual(previews, [node.id, node.id])
  assert.equal(order.length, beforePreview, 'preview never saves or starts execution')
  props.canvasLocked = true
  assert.equal(preview(), undefined)
  props.canvasLocked = false
  store.readOnly = true
  assert.equal(preview(), undefined)
  store.readOnly = false
  props.onPreviewInput = undefined
  assert.equal(preview(), undefined, 'no preview while execution blocks navigation')
  store.edges = []
  inspector.unmount()
  console.log('PASS: new URL focus, one-paste URL, safe query movement, explicit root route, one-action Mock and cURL request tabs')
}
function testConditionBuilder() {
  const { bindableSources } = load('binding/upstream.ts', { ...modules, './requestFields': requestFields, '../lib/reachable': load('lib/reachable.ts') })
  const { ConditionBuilder } = modules['./ConditionBuilder']
  for (const kind of ['if', 'assert']) {
    const target = makeNode(kind, 0, 0)
    assert.equal(target.condition, '')
    const nodes = [
      { id: 's', type: 'start' },
      { id: 'entry', type: 'input', name: '주문', waitFields: [{ key: 'name', label: '이름' }, { key: 'amount', type: 'number' }, { key: 'paid', type: 'boolean' }] },
      { id: 'pay', type: 'http', name: '주문', fields: { params: [{ key: 'requestOnly' }] }, outputs: [{ key: 'name' }, { key: 'user' }, { key: 'user.pin', type: 'secret' }] },
      { id: 'off', type: 'input', waitFields: [{ key: 'unreachable' }] }, target,
    ].map(data => ({ id: data.id, data }))
    const edges = [['s', 'entry'], ['entry', 'pay'], ['pay', target.id], ['off', target.id]].map(([source, target]) => ({ source, target }))
    const sources = bindableSources(nodes, edges, target.id, { apiKey: 'secret' }, { private: 'hidden' })
    node = target
    Object.assign(store, { selectedId: target.id, nodes })
    const panel = renderer(() => property.PropertyPanel({ nodeTest: null, setNodeTest() {} }))
    const settings = () => find(panel(), item => item.type === property.ConditionEditor).props
    const initial = settings()
    assert.match(text(renderer(() => property.ConditionEditor(initial))()), kind === 'if' ? /항상 참/ : /검증에 실패/)
    const changes = []
    const edit = (value = '', readOnly = false) => renderer(() => property.ConditionEditor({ sources, value, readOnly, onChange: value => changes.push(value) }))()
    const builder = tree => find(tree, item => item.type === ConditionBuilder)
    const manual = "  {{code@req:pay}} == '0001' or {{ k@secret }} != null  "
    assert.equal(builder(edit(manual)), undefined)
    assert.equal(builder(edit('', true)), undefined)
    assert.equal(find(edit(manual), item => item.type === 'token-input').props.value, manual)
    const raw = tree => find(tree, item => item.type === 'token-input')
    assert.equal(raw(edit()), undefined)
    for (const value of [
      '{{ amount@entry }} < 0', '{{ amount@entry }} == 1 or true', '{{ amount@entry }} >= 10.0',
      '{{ amount@entry }} != null and {{ paid@entry }} != 0', '{{ unknown@entry }} == true',
      "{{ name@entry }} == 'foo' or 'bar' == 'bar'", "{{ name@entry }} == '{{ private@secret }}'",
      '{{ name@entry }} != null', 'true', '  ',
    ]) {
      if (value.trim()) assert.equal(raw(edit(value)).props.value, value)
      else assert.ok(builder(edit(value)))
    }
    const blank = builder(edit()).props
    const choose = renderer(() => ConditionBuilder(blank))
    const select = token => {
      byLabel(choose(), '앞 단계 값 선택').props.onChange({ target: { value: token } })
      const child = find(choose(), item => item.props?.link?.token === token)
      return renderer(() => child.type(child.props))
    }
    assert.deepEqual(walk(choose(), el => el.type === 'option').map(el => el.props.value),
      ['', '{{ name@pay }}', '{{ name@entry }}', '{{ amount@entry }}', '{{ paid@entry }}'])
    assert.match(text(choose()), /이름 \(name\) · 주문 #entry/)
    const name = select('{{ name@entry }}')
    const set = (render, label, value) => byLabel(render(), label).props.onChange({ target: { value } })
    set(name, '비교할 값', '{{ private@secret }}')
    assert.equal(button(name(), '조건 적용').props.disabled, true)
    set(name, '비교할 값', "O'Brien")
    byLabel(name(), '비교할 값').props.onKeyDown(enter(true))
    assert.equal(changes.length, 0)
    byLabel(name(), '비교할 값').props.onKeyDown(enter())
    assert.equal(changes.pop(), "{{ name@entry }} == 'O''Brien'")
    button(name(), '값 없음').props.onClick()
    assert.equal(changes.pop(), "{{ name@entry }} == null or {{ name@entry }} == ''")
    const amount = select('{{ amount@entry }}')
    set(amount, '비교 방법', '<=')
    set(amount, '비교할 값', '1 or true')
    assert.equal(button(amount(), '조건 적용').props.disabled, true)
    set(amount, '비교할 값', '0')
    button(amount(), '조건 적용').props.onClick()
    settings().onChange(changes.pop())
    assert.equal(node.condition, '{{ amount@entry }} != null and {{ amount@entry }} <= 0')
    const reopen = value => {
      const tree = edit(value)
      const fields = renderer(() => ConditionBuilder(builder(tree).props))()
      const child = find(fields, item => !!item.props?.link)
      return renderer(() => child.type(child.props))
    }
    const restored = reopen(node.condition)
    assert.equal(byLabel(restored(), '비교 방법').props.value, '<=')
    assert.equal(byLabel(restored(), '비교할 값').props.value, '0')
    set(restored, '비교 방법', '>=')
    set(restored, '비교할 값', '10000')
    byLabel(restored(), '비교할 값').props.onKeyDown(enter())
    const revised = changes.pop()
    assert.equal(revised, '{{ amount@entry }} >= 10000')
    const switchMode = renderer(() => property.ConditionEditor({ sources, value: revised, onChange: value => changes.push(value) }))
    assert.match(text(switchMode()), /amount ≥ 10,000/)
    button(switchMode(), '조건식 직접 입력').props.onClick()
    assert.equal(raw(switchMode()).props.value, revised)
    button(switchMode(), '앞 단계 값으로 만들기').props.onClick()
    assert.ok(builder(switchMode()))
    assert.equal(byLabel(reopen("{{ name@entry }} == 'O''Brien'")(), '비교할 값').props.value, "O'Brien")
    assert.equal(button(reopen("{{ name@entry }} == null or {{ name@entry }} == ''")(), '값 없음').props['aria-pressed'], true)
    assert.equal(button(reopen('{{ paid@entry }} == false')(), '거짓').props['aria-pressed'], true)
    panel.unmount()
    const paid = select('{{ paid@entry }}')
    button(paid(), '거짓').props.onClick()
    assert.equal(changes.pop(), '{{ paid@entry }} == false')
    assert.equal(changes.length, 0)
  }
  console.log('PASS: IF and ASSERT restore typed comparisons, toggle manual editing and preserve custom expressions')
}
async function run() {
  let nodeTest = null
  const setNodeTest = update => { nodeTest = typeof update === 'function' ? update(nodeTest) : update }
  const renderPanel = renderer(() => property.PropertyPanel({ nodeTest, setNodeTest, modal: true, width: '100%' }))
  let tree = renderPanel()
  assert.equal(button(tree, '본문 (•)').props['aria-pressed'], true, 'POST starts at the body tab')
  const rawCode = find(tree, node => node.type === 'code-editor')
  rawCode.props.onChange('{"name":"최신 입력","number":42}'); tree = renderPanel()
  button(byLabel(tree, '바디 입력 방식'), '필드').props.onClick(); tree = renderPanel()
  assert.equal(node.fields.body.find(field => field.key === 'number').type, 'number', 'raw-to-field keeps numeric types')
  button(byLabel(tree, '바디 입력 방식'), 'Raw').props.onClick(); tree = renderPanel()
  assert.equal(JSON.parse(node.rawBody).number, 42, 'field-to-raw keeps numeric values')
  const latestRaw = node.rawBody
  const beforeRaw = node.fields.body
  button(byLabel(tree, '바디 입력 방식'), '필드').props.onClick(); tree = renderPanel()
  assert.equal(node.fields.body, beforeRaw, 'Raw를 수정하지 않으면 원래 항목과 연결을 보존한다')
  button(byLabel(tree, '바디 입력 방식'), 'Raw').props.onClick(); tree = renderPanel()
  find(tree, n => n.type === 'code-editor').props.onChange('{"number":123}'); tree = renderPanel()
  button(byLabel(tree, '바디 입력 방식'), '필드').props.onClick(); tree = renderPanel()
  assert.equal(node.fields.body[0].value, '123', '직접 수정한 Raw가 이전 항목보다 우선한다')
  button(byLabel(tree, '바디 입력 방식'), 'Raw').props.onClick(); tree = renderPanel()
  find(tree, n => n.type === 'code-editor').props.onChange(latestRaw); tree = renderPanel()
  button(tree, '헤더').props.onClick(); tree = renderPanel()
  assert.equal(button(tree, '헤더').props['aria-pressed'], true)
  button(tree, '본문 (•)').props.onClick(); tree = renderPanel()
  assert.equal(find(tree, node => node.type === 'code-editor').props.value, latestRaw, 'tab changes preserve latest authoring input')
  byLabel(tree, '메서드').props.onChange({ target: { value: 'GET' } }); tree = renderPanel()
  assert.equal(button(tree, '쿼리').props['aria-pressed'], true)
  assert.equal(node.rawBody, latestRaw, 'GET hides but never erases prior body')
  byLabel(tree, '메서드').props.onChange({ target: { value: 'POST' } }); tree = renderPanel()
  assert.equal(button(tree, '본문 (•)').props['aria-pressed'], true)
  let release
  preparation = new Promise(resolve => { release = resolve })
  const runButton = button(tree, '이 노드 테스트')
  const first = runButton.props.onClick(), duplicateRun = runButton.props.onClick()
  assert.deepEqual(order, ['prepare'], 'rapid duplicate test waits share one operation')
  inputVariables.orderId = '준비 중 수정한 최신 입력'
  release(); await first; await duplicateRun
  assert.deepEqual(order, ['prepare', 'save', 'run'])
  assert.equal(apiRuns[0].versionNo, 7)
  assert.equal(store.savedVersion, 7, 'the next workflow run shares the node test save')
  assert.equal(apiRuns[0].input.orderId, '준비 중 수정한 최신 입력', 'single-node tests send the latest workflow input just like full runs')
  assert.equal(apiRuns[0].envSource, 'local')
  assert.equal(apiRuns[0].resourceWorkspaceId, 'public')
  assert.equal(JSON.stringify(apiRuns[0].resourceIdentity), JSON.stringify(scope.resourceIdentity), 'single test captures the selected server account for local runtime validation')
  assert.equal(JSON.stringify(apiRuns[0].env), '{}', 'single-node tests explicitly send an empty PC environment snapshot')
  tree = renderPanel(); assert.match(text(tree), /성공/)
  const mapping = find(tree, element => element.type === 'mapping')
  assert.equal(mapping.props.result.output.name, '최신 결과')
  mapping.props.onChange([{ key: 'name', type: 'string' }])
  tree = renderPanel()
  assert.ok(find(tree, element => element.type === 'mapping'), 'adding an output does not invalidate the response')
  assert.equal(apiRuns.length, 1, 'mapping a field must not run the node')
  find(tree, element => element.type === 'code-editor').props.onChange('{"name":"테스트 이후 변경"}'); tree = renderPanel()
  assert.match(text(tree), /테스트 후 설정이 바뀌었습니다/)
  assert.equal(find(tree, element => element.type === 'mapping'), undefined, 'never offer fields from a stale test as current')
  store.dirty = true; failSave = true; order.length = 0
  await button(tree, '이 노드 테스트').props.onClick(); tree = renderPanel()
  assert.deepEqual(order, ['prepare', 'save'], 'failed save prevents API execution')
  assert.match(text(tree), /저장 실패/)
  failSave = false
  canEdit = false; tree = renderPanel(); const before = updates.length
  byLabel(tree, '노드 이름').props.onChange({ target: { value: '권한 없이 수정' } })
  assert.equal(updates.length, before, 'panel callback independently guards existing permission')
  assert.equal(byLabel(tree, '노드 이름').props.readOnly, true)
  assert.equal(byLabel(tree, '메서드').props.disabled, true)
  assert.ok(walk(tree, element => element.type === 'token-input').every(element => element.props.readOnly))
  assert.equal(button(tree, '이 노드 테스트'), undefined)
  assert.equal(button(tree, '복제').props.disabled, true)
  button(tree, '복제').props.onClick(); button(tree, '삭제').props.onClick()
  assert.equal(structureChanges.length, 0, 'global read-only cannot duplicate/delete through property handlers')
  renderPanel.unmount()
  canEdit = true
  node = { ...node, jsonRaw: false, fields: { params: [], headers: [], body: [{ id: 'number', key: 'customer.age', value: '42', type: 'number' }, { id: 'bool', key: 'active', value: 'false', type: 'boolean' }] } }; store.nodes = [{ id: node.id, data: node }]
  const renderDocked = renderer(() => property.PropertyPanel({ nodeTest, setNodeTest, modal: false, width: 360 }))
  tree = renderDocked(); assert.equal(walk(tree, element => element.type === 'button' && text(element) === '이 노드 테스트').length, 1)
  assert.equal(button(tree, '▶ 이 노드만 실행'), undefined, 'single test action is not duplicated in collapsed tools')
  const previewRow = find(tree, e => e.props?.className === 'fl-node-test-row')
  assert.equal(walk(tree, e => e.type === 'button' && text(e).trim() === '요청 미리보기').length, 1)
  const previewButton = button(previewRow, '요청 미리보기')
  const runCount = apiRuns.length
  assert.equal(previewButton.props['aria-expanded'], false)
  const scroller = { scrollTop: 51, scrollHeight: 950, closest: () => null }
  const previewClick = { currentTarget: { isConnected: true, closest: () => scroller } }
  previewButton.props.onClick(previewClick); tree = renderDocked()
  scroller.scrollHeight += 160
  const area = find(tree, e => e.props?.className === 'fl-http-request-preview')
  let reveal
  area.props.ref.current = { scrollIntoView: options => { reveal = options.block } }
  nextFrame()
  assert.equal(scroller.scrollTop, 211)
  assert.equal(reveal, 'nearest')
  assert.equal(button(tree, '요청 미리보기').props['aria-expanded'], true)
  assert.equal(apiRuns.length, runCount)
  const requestPreview = find(tree, element => element.type === 'pre' && typeof element.props.children === 'string' && element.props.children.startsWith('POST ')).props.children
  assert.deepEqual(JSON.parse(requestPreview.split('\n\n')[1]), { customer: { age: 42 }, active: false }, 'request preview respects nested paths and JSON value types')
  const dockedElements = walk(tree, () => true)
  const indexOf = predicate => dockedElements.findIndex(predicate)
  const configIndex = indexOf(element => element.props?.['aria-label'] === '메서드')
  const previewIndex = indexOf(element => element.type === 'button' && text(element).includes('요청 미리보기'))
  const testIndex = indexOf(element => element.type === 'button' && text(element) === '이 노드 테스트')
  const toolsIndex = indexOf(element => element.type === 'summary' && text(element) === '노드 정보·연결')
  assert.ok(configIndex < previewIndex && previewIndex < testIndex && testIndex < toolsIndex, 'docked authoring follows settings → request preview → single test → node tools')
  button(tree, '요청 미리보기').props.onClick(previewClick); tree = renderDocked()
  nextFrame()
  assert.equal(scroller.scrollTop, 51, '미리보기를 닫으면 편집하던 위치로 돌아온다')
  assert.equal(apiRuns.length, runCount)
  order.length = 0
  await button(tree, '이 노드 테스트').props.onClick(); tree = renderDocked()
  assert.deepEqual(order, ['prepare', 'save', 'run'], 'relocated test keeps save-before-run and uses the same single execution handler')
  const action = find(tree, element => element.props?.className === 'fl-node-test-action')
  const actionElements = walk(action, () => true)
  assert.ok(actionElements.findIndex(element => element.type === 'button' && text(element) === '이 노드 테스트') < actionElements.findIndex(element => element.props?.className === 'fl-node-test-result'), 'the returned result stays immediately below the test action')
  assert.match(text(action), /성공/)
  renderDocked.unmount()

  fields = [{ id: 'otp', key: 'otp', type: 'string', label: '인증번호' }]
  let fieldReadOnly = false
  const renderFields = renderer(() => property.WaitFieldsEditor({ fields, readOnly: fieldReadOnly, onChange: next => { fields = next } }))
  inputLabels = [{ dataset: { inputLabel: 'otp' }, focus: () => { focused = 'label-otp' } }]
  tree = renderFields()
  assert.match(text(tree), /표시 이름.*입력 형식.*출력 키/)
  byLabel(tree, '입력 키 1').props.onKeyDown(enter(true)); assert.equal(focused, undefined); assert.equal(fields.length, 1)
  byLabel(tree, '입력 키 1').props.onKeyDown(enter()); assert.equal(focused, 'label-otp'); assert.equal(fields.length, 1)
  byLabel(tree, '입력 표시 이름 1').props.onKeyDown(enter(true)); assert.equal(fields.length, 1)
  byLabel(tree, '입력 표시 이름 1').props.onKeyDown(enter())
  inputLabels = [{ dataset: { inputLabel: fields[1].id }, focus: () => { focused = 'new-label' }, scrollIntoView() {} }]
  tree = renderFields()
  assert.equal(fields.length, 2); assert.equal(focused, 'new-label')
  assert.equal(fields[1].key, 'value')
  button(tree, '+ 입력 필드').props.onClick()
  assert.equal(fields[2].key, 'value2')
  assert.equal(fields[2].required, true, '새 항목의 초기 필수 여부는 노드와 페이지에서 동일하다')
  assert.equal(fields[0].key, 'otp')
  byLabel(tree, '입력 키 2').props.onChange({ target: { value: 'otp' } }); tree = renderFields(); assert.match(text(tree), /중복된 출력 키/)
  fields = [{ key: 'method', type: 'string' }, { key: 'company', type: 'string' }]
  tree = renderFields()
  byLabel(tree, '입력 타입 1').props.onChange({ target: { value: 'select' } })
  tree = renderFields()
  assert.equal(fields[0].options.length, 1)
  assert.equal(byLabel(tree, 'method 필수').props.checked, false, '기존 선택 입력이 형식 변경만으로 필수로 바뀌지 않는다')
  byLabel(tree, 'method 필수').props.onChange({ target: { checked: true } })
  byLabel(renderFields(), '입력 타입 1').props.onChange({ target: { value: 'radio' } })
  assert.equal(byLabel(renderFields(), 'method 필수').props.checked, true)
  byLabel(renderFields(), 'method 필수').props.onChange({ target: { checked: false } })
  assert.equal(fields[0].required, false)
  tree = renderFields()
  find(tree, element => element.type === 'choice-editor').props.onChange([{ label: '카드', value: '01' }, { label: '계좌', value: 'BANK' }])
  assert.equal(fields[0].required, false)
  assert.equal(fields[0].options[0].value, '01')
  assert.equal(fields[1].type, 'string', 'editing a legacy field without an id must not change its siblings')
  byLabel(renderFields(), '입력 필드 1 삭제').props.onClick()
  assert.equal(fields.length, 1)
  assert.equal(fields[0].key, 'company')
  fieldReadOnly = true; tree = renderFields(); const previousFields = fields
  byLabel(tree, '입력 키 1').props.onChange({ target: { value: '수정 불가' } }); button(tree, '+ 입력 필드').props.onClick()
  assert.equal(fields, previousFields); assert.equal(byLabel(tree, '입력 타입 1').props.disabled, true)
  renderFields.unmount()
  // 페이지에서 고른 항목은 표시 이름을 바로 수정하고 기존 워크플로의 출력 키는 유지한다.
  fields = [{ id: 'old', key: 'value' }, { id: 'pay', key: 'value2', label: '결제 수단', type: 'select' }]
  let selected
  const renderCompact = renderer(() => property.WaitFieldsEditor({
    fields, onChange: value => { fields = value },
    compact: { selected, uses: [], follow() {}, open: id => { selected = id ? { id, focus: false } : undefined } },
  }))
  let selectedLabel
  const focusable = id => ({
    dataset: { inputLabel: id }, closest: () => null, focus: () => { focused = id }, select: () => { selectedLabel = id }, scrollIntoView() {},
  })
  tree = renderCompact()
  assert.equal(byLabel(tree, '입력 키 2'), undefined)
  inputLabels = [focusable('pay')]
  selected = { id: 'pay', focus: true }
  tree = renderCompact()
  assert.equal(selectedLabel, 'pay')
  assert.equal(focused, 'pay')
  byLabel(tree, '입력 표시 이름 2').props.onChange({ target: { value: '카드 종류' } })
  assert.equal(fields[1].key, 'value2')
  button(tree, '+ 입력 필드').props.onClick()
  inputLabels = [focusable(fields[2].id)]
  tree = renderCompact()
  assert.equal(fields[2].key, 'value3')
  assert.equal(focused, fields[2].id)
  assert.equal(byLabel(tree, '입력 표시 이름 2'), undefined)
  assert.ok(byLabel(tree, '입력 표시 이름 3'))
  renderCompact.unmount()
  let rowUpdates = 0
  const renderReadOnlyRows = renderer(() => fieldEditor.KeyValueEditor({ rows: [{ id: 'key', key: 'name', value: '값' }], sources: [], readOnly: true, onChange: () => { rowUpdates++ } }))
  tree = renderReadOnlyRows(); button(tree, '+ 필드').props.onClick(); byLabel(tree, '1번째 필드 키').props.onChange({ target: { value: '수정 불가' } })
  assert.equal(rowUpdates, 0); assert.equal(find(tree, element => element.type === 'token-input').props.readOnly, true)
  renderReadOnlyRows.unmount()
  let helperChanges = 0
  const readonlyOutputs = renderer(() => property.OutputsEditor({ outputs: [{ key: 'result', type: 'string' }], readOnly: true, onChange: () => { helperChanges++ } }))
  tree = readonlyOutputs(); byLabel(tree, '출력 키 1').props.onChange({ target: { value: '수정 불가' } }); button(tree, '+ 출력 항목').props.onClick()
  assert.equal(helperChanges, 0); assert.equal(byLabel(tree, '출력 타입 1').props.disabled, true); readonlyOutputs.unmount()
  const readonlyVars = renderer(() => property.VarsEditor({ vars: [{ id: 'var', key: 'key', value: '값' }], sources: [], sourceType: () => null, readOnly: true, onChange: () => { helperChanges++ } }))
  tree = readonlyVars(); const varInput = find(tree, element => element.type === 'token-input')
  varInput.props.onChange('수정 불가'); button(tree, '+ 변수 추가').props.onClick()
  assert.equal(varInput.props.readOnly, true); assert.equal(helperChanges, 0); readonlyVars.unmount()
  const readonlyCondition = renderer(() => property.ConditionEditor({ label: '조건', ariaLabel: '조건', value: 'true', sources: [], readOnly: true, onChange: () => { helperChanges++ } }))()
  const conditionInput = find(readonlyCondition, element => element.type === 'token-input')
  conditionInput.props.onChange('false'); assert.equal(conditionInput.props.readOnly, true); assert.equal(helperChanges, 0)
  const { ChoiceEditor } = load('components/ChoiceEditor.tsx', { ...modules, '../lib/choiceFields': load('lib/choiceFields.ts') })
  const choices = { kind: 'radio', options: [{ label: '카드', value: '' }] }
  const renderOptions = renderer(() => ChoiceEditor({ ...choices, onChange: items => { choices.options = items } }))
  const onKey = (name, overrides = {}) => byLabel(renderOptions(), name).props.onKeyDown({ ...enter(), ...overrides })
  const firstLabel = '선택지 1 표시 이름'
  for (const flags of [enter(true), { keyCode: 229 }, { ctrlKey: true }, { metaKey: true }, { defaultPrevented: true }, { repeat: true }]) onKey(firstLabel, flags)
  assert.equal(choices.options.length, 1)
  onKey(firstLabel)
  assert.equal(choices.options.length, 2)
  onKey(firstLabel)
  onKey('선택지 2 표시 이름')
  assert.equal(choices.options.length, 2, '기존 다음 행이나 빈 행에서 새 선택지를 만들지 않는다')
  byLabel(renderOptions(), '선택지 2 표시 이름').props.onChange({ target: { value: '간편결제' } })
  byLabel(renderOptions(), '선택지 2 전송 값').props.onChange({ target: { value: 'EASY' } })
  assert.equal(load('lib/choiceFields.ts').choiceList('radio', choices.options).choices.map(item => item.value).join(','), '카드,EASY')
  onKey('선택지 2 전송 값')
  assert.equal(choices.options.length, 3)
  choices.readOnly = true
  choices.options[2].label = '계좌이체'
  onKey('선택지 3 표시 이름')
  assert.equal(choices.options.length, 3)
  renderOptions.unmount()
  testConditionBuilder()
  await testHttpAddress()
  console.log('PASS: actual HTTP body tabs preserve input, save precedes single test, duplicate/failure guards hold, read-only reaches panel/native/token controls')
  console.log('PASS: INPUT focuses labels once, generates unique keys, preserves IME, warns on duplicates and blocks read-only edits')
  console.log('PASS: condition, output and variable editors inherit read-only and block source changes independently')
}
run().catch(error => { console.error(error); process.exitCode = 1 })

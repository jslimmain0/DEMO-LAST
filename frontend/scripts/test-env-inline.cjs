// Exercise the real inline chooser with a small focusable JSX tree and in-memory stores.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const file = path.join(__dirname, '../src/components/EnvSwitcher.tsx')
const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  fileName: file,
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText

const scope = { current: { origin: 'local' }, connected: true, resourceIdentity: { login: 'alice' } }
const status = { server: 'ready', local: 'ready' }
const writes = [], requests = []
const source = { origin: 'local', setOrigin(origin) { writes.push(['origin', origin]); this.origin = origin } }
function store(origin) {
  return {
    active: null, envs: { QA: {} },
    setActiveEnv(name) { writes.push(['active', origin, name]); this.active = name },
    async refreshEnvStore() { requests.push(['refresh', origin]) },
    async ensureEnvLoaded() { requests.push(['retry', origin]) },
  }
}
const stores = { local: store('local'), server: store('server') }
const document = { activeElement: null }
const hooks = []
let cursor, effects, nodes
function jsx(type, props) {
  const node = {
    type, props,
    focus() { document.activeElement = node },
    click() { assert.ok(!props.disabled); return props.onClick() },
  }
  if (props.ref) props.ref.current = node
  return node
}
const modules = {
  react: {
    useState(initial) {
      const i = cursor++
      if (!(i in hooks)) hooks[i] = initial
      return [hooks[i], value => { hooks[i] = value }]
    },
    useRef: current => hooks[cursor++] ??= { current },
    useEffect(effect, deps) {
      const prev = hooks[cursor]
      hooks[cursor++] = deps
      if (!prev || deps.some((dep, i) => dep !== prev[i])) effects.push(effect)
    },
  },
  'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: Symbol() },
  'react-router-dom': { useLocation: () => ({ search: '' }) },
  '../app/WorkspaceContext': { useWorkspace: () => scope },
  '../auth/AuthContext': { useAuth: () => ({ desktop: true }) },
  '../auth/desktop': { desktopApi: { async loginForEnvironment() { requests.push(['login-in-place']) } } },
  './useAnchoredPopover': { useAnchoredPopover: () => ({ ready: false }) },
  '../lib/environments': {
    useEnvironmentSource: () => source, useEnvironmentLoadStatus: origin => status[origin],
    useEnvironment: origin => stores[origin], useEnvStore: origin => stores[origin],
  },
}
const component = {}
vm.runInNewContext(code, { exports: component, document, URLSearchParams, require: id => modules[id] ?? {} })

function render() {
  cursor = 0
  effects = []
  nodes = []
  function visit(node) {
    if (Array.isArray(node)) return node.forEach(visit)
    if (!node?.props) return
    nodes.push(node)
    visit(node.props.children)
  }
  visit(component.EnvSwitcher({ compact: true, onChoose(environment, name) {
    assert.equal(environment, stores[source.origin])
    assert.equal(environment.active, name)
    writes.push(['choose', source.origin, name])
  } }))
  effects.forEach(effect => effect())
}
const options = () => nodes.filter(n => n.props['data-env-option'] && !n.props.disabled)
const search = () => nodes.find(n => n.props.type === 'search')
const button = label => nodes.find(n => n.type === 'button' && n.props.children === label)
function filter(value) {
  search().props.onChange({ target: { value } })
  render()
  search().focus()
}
function key(key, ime = {}) {
  let stopped = false, prevented = false
  nodes.find(n => n.props.onKeyDown).props.onKeyDown({
    key, nativeEvent: {}, ...ime, target: document.activeElement,
    currentTarget: { querySelectorAll: options },
    stopPropagation() { stopped = true }, preventDefault() { prevented = true },
  })
  return { stopped, prevented }
}

async function test() {
  render()
  assert.equal(document.activeElement, search())
  assert.equal(options().length, 2, 'only named choices, no empty selection')
  assert.ok(!nodes.some(n => n.props.children === '환경 없음'))
  assert.deepEqual(requests.splice(0), [['refresh', 'server']])
  filter('qa')
  assert.deepEqual(key('Enter'), { stopped: true, prevented: true })
  assert.equal(document.activeElement, options()[0], 'ambiguous search only moves focus')
  key('ArrowDown')
  assert.equal(document.activeElement, options()[1])
  key('ArrowUp')
  key('ArrowUp')
  assert.equal(document.activeElement, search())
  assert.deepEqual(key('Escape'), { stopped: false, prevented: false }, 'modal handles Escape')
  filter(' 서버   qA ')
  assert.equal(options().length, 1)
  for (const ime of [{ nativeEvent: { isComposing: true } }, { keyCode: 229 }]) {
    assert.deepEqual(key('Enter', ime), { stopped: true, prevented: false })
  }
  assert.deepEqual(writes, [])
  key('Enter')
  assert.deepEqual(writes.splice(0), [['active', 'server', 'QA'], ['origin', 'server'], ['choose', 'server', 'QA']])

  scope.connected = false
  render()
  assert.equal(options().length, 0, 'cached server names are inaccessible offline')
  key('Enter')
  await button('서버 로그인').click()
  assert.deepEqual(requests.splice(0), [['login-in-place']])
  scope.connected = true
  status.server = 'error'
  render()
  assert.equal(options().length, 0)
  button('다시 불러오기').click()
  assert.deepEqual(requests.splice(0), [['refresh', 'server'], ['retry', 'server']])
  status.server = 'loading'
  filter('QA')
  assert.equal(options().length, 1)
  key('Enter')
  assert.deepEqual(writes, [], 'a partial catalogue cannot auto-select same-name PC data')
  status.server = 'ready'
  render()
  assert.equal(options().length, 2, 'retry restores the server choice')
  filter('QA pc')
  assert.equal(options().length, 1)
  key('Enter')
  assert.deepEqual(writes, [['active', 'local', 'QA'], ['origin', 'local'], ['choose', 'local', 'QA']])
  console.log('Inline environment chooser passed')
}
test().catch(error => { console.error(error); process.exitCode = 1 })

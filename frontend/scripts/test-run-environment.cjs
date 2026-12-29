const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

// Load the pure TypeScript dependency tree without mocking the graph or binding rules.
function load(file) {
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const result = {}
  new Function('exports', 'require', outputText)(result, name => load(path.resolve(path.dirname(file), name + '.ts')))
  return result
}
const { needsEnvironment } = load(require.resolve('../src/lib/runEnvironment.ts'))
const pc = { origin: 'local', id: 'pc' }
const server = { origin: 'server', id: 'team' }
const start = { id: 's', type: 'start' }
const http = { id: 'h', type: 'http', baseUrl: '{{host@env}}' }
const tcp = { id: 't', type: 'tcp', tcpPortEnvKey: 'PORT' }
function needs(node, owner = pc, bindings = {}) {
  return needsEnvironment({ nodes: [start, node], edges: [{ from: start.id, to: node.id }] }, owner, bindings)
}

test('only reachable workflow variables trigger selection', () => {
  const request = { ...http, baseUrl: 'https://example.test', path: '/{{id@input}}' }
  const nodes = [start, request, tcp]
  const edges = [{ from: 's', to: 'h' }]
  assert.equal(needsEnvironment({ nodes, edges }, pc, {}), false)
  edges.push({ from: 'h', to: 't' })
  assert.equal(needsEnvironment({ nodes, edges }, pc, {}), true)
  assert.equal(needsEnvironment({ nodes, edges }, pc, { local: 'QA' }), false)
  assert.equal(needsEnvironment({ nodes: [start, http, { ...tcp, agentEnvironment: 'QA' }], edges }, pc, {}), true)
})

test('cross-agent HTTP and TCP inherit unless explicitly bound, including common', () => {
  for (const node of [http, tcp]) {
    for (const [owner, executionAgent, key] of [[pc, 'server', 'server:public'], [server, 'local', 'local']]) {
      const remote = { ...node, executionAgent }
      assert.equal(needs(remote, owner), true)
      for (const name of ['', 'QA']) {
        assert.equal(needs({ ...remote, agentEnvironment: name }, owner), false)
        assert.equal(needs(remote, owner, { [key]: name }), false)
      }
    }
  }
})

test('server bindings apply only to the resolved workspace', () => {
  const bindings = { 'server:team': 'QA' }
  assert.equal(needs(http, server, bindings), false)
  assert.equal(needs({ ...http, agentWorkspaceId: 'other' }, server, bindings), true)
  assert.equal(needs({ ...tcp, executionAgent: 'server' }, pc, bindings), true)
  assert.equal(needs({ ...tcp, executionAgent: 'server', agentWorkspaceId: 'team' }, pc, bindings), false)
})

test('Mock replaces the target address but still evaluates request variables', () => {
  const mock = { ...http, agentMock: 'gateway' }
  assert.equal(needs(mock), false)
  assert.equal(needs({ ...mock, path: '/{{version@env}}' }), true)
  assert.equal(needs({ ...tcp, agentMock: 'gateway' }), false)
  assert.equal(needs({ ...tcp, agentMock: 'gateway', tcpValues: { region: '{{region@env}}' } }), true)
})

test('client HTTP still uses workflow bindings despite stale agent settings', () => {
  const node = { ...http, reqMode: 'client', agentEnvironment: 'old', baseUrl: '',
    baseUrlBound: { sourceId: 'env', key: '호스트' } }
  assert.equal(needs(node, pc, { local: 'QA' }), true)
})

test('blank fields and hidden HTTP bodies do not ask for variables', () => {
  const fields = { params: [{ key: ' ', value: '{{skipped@env}}' }] }
  const request = { ...http, baseUrl: '/payments', name: '{{name@env}}', fields, rawBody: '{{total@env}}', bodyType: 'raw' }
  assert.equal(needs(request), false)
  assert.equal(needs({ ...request, method: 'head' }), false)
  assert.equal(needs({ ...request, method: 'POST' }), true)
  fields.params[0].key = 'region'
  assert.equal(needs(request), true)
})

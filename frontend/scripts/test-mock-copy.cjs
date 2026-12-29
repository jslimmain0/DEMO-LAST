const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

const bindings = {}
const code = fs.readFileSync(require.resolve('../src/lib/mockTransfer.ts'), 'utf8')
vm.runInNewContext(ts.transpileModule(code, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { exports: bindings, require: () => ({}) })
const { prepareMockCopy } = bindings

test('내 PC 전용 환경을 쓰는 Mock을 서버에 복사하면 PC 계정과 로컬 환경은 따라가지 않는다', () => {
  const input = Object.freeze({
    resourceWorkspaceId: 'public', envSource: 'local', environment: '카드 개발',
    resourceIdentity: { login: 'demo', serverUrl: 'https://example.test' },
    routes: [{ method: 'POST', path: '/payments' }],
  })
  const copy = prepareMockCopy(input,'local:local','server:team')
  assert.equal(copy.spec.envSource, undefined)
  assert.equal(copy.spec.environment, undefined)
  assert.equal(copy.spec.resourceIdentity, undefined)
  assert.match(copy.warnings[0], /서버 공통 환경/)
  assert.equal(copy.spec.routes[0].path, '/payments')
  assert.equal(input.environment, '카드 개발')
  assert.equal(input.resourceIdentity.login, 'demo')
})

test('서버 공용 환경과 공용 전문 참조는 내 PC와 서버 간 양방향으로 유지한다', () => {
  const input = Object.freeze({
    resourceWorkspaceId: 'public', envSource: 'server', environment: '결제 개발',
    tcp: { port:19001, protocolId:'approval' },
  })
  for (const [from,to] of [['local:local','server:team'],['server:team','local:local']]) {
    const copy = prepareMockCopy(input,from,to)
    assert.equal(copy.spec.envSource,'server')
    assert.equal(copy.spec.environment,'결제 개발')
    assert.equal(copy.spec.tcp.protocolId,'approval')
    assert.equal(copy.warnings.length,0)
  }
})

test('공간 전용 전문은 다른 공간에 연결하지 않고 TCP 규칙을 유지한다', () => {
  const input = { tcp: Object.freeze({ port: 19000, protocolId: 'old',
    rules: [{ then: { fields: { amount: '32000' } } }] }) }
  const copy = prepareMockCopy(input,'server:a','server:b')
  assert.equal(copy.spec.tcp.protocolId, null)
  assert.equal(copy.spec.tcp.rules[0].then.fields.amount, '32000')
  assert.match(copy.warnings[0], /전문/)
  const same = prepareMockCopy(input,'server:a','server:a')
  assert.equal(same.spec.tcp.protocolId,'old')
  assert.equal(same.warnings.length,0)
})

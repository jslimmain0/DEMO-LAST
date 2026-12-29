// Run: node frontend/scripts/test-suite-identity.cjs (real suite orchestration and Axios serialization, in memory).
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const axios = require('axios')

function load(file, imports = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../src', file), 'utf8').replaceAll('import.meta.env', '({})')
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, require: name => imports[name] }, { filename: file })
  return exports
}
const { createApi } = load('api/client.ts', { axios, '../lib/appBase': { appBase: () => '' } })
const { executeSuite } = load('lib/suiteRun.ts', { './agentEnvironments': load('lib/agentEnvironments.ts') })
const resourceIdentity = { serverUrl: 'https://flow.example', login: 'alice' }
const folder = Object.freeze({ folderId: 'payments' })
const selected = Object.freeze({ flowIds: Object.freeze(['a', 'b']) })
const env = { ENDPOINT: 'pc-only' }
const requests = []
const transport = axios.create({ adapter: async config => {
  const { url, params, headers } = config
  const body = config.data && JSON.parse(config.data)
  requests.push({ url, body, workspace: params.workspaceId, account: headers.get('X-FlowLink-Account') })
  const data = url === '/suites/plan' ? selected.flowIds.map(id => ({ id }))
    : url === '/suites/run' ? [{ status: 'SUCCEEDED' }]
    : { id: url.split('/').pop(), workspaceId: 'pc', currentVersion: 7,
        graph: { nodes: [{ type: 'http', executionAgent: 'server' }] } }
  return { status: 200, headers: {}, config, data }
} })

function options(origin, source) {
  const server = origin === 'server'
  const id = server ? 'team' : 'pc'
  const api = createApi(transport, id, server ? resourceIdentity.serverUrl : undefined, server ? resourceIdentity.login : undefined)
  const snapshot = Object.freeze({ active: 'QA' })
  return {
    scope: { current: { origin, id }, connected: true, resourceIdentity, api },
    desktop: true, agentEnvironments: {}, isCurrent: () => true,
    environment: {
      activeEnvSource: () => source, activeEnvName: () => snapshot.active,
      prepareForRun: async name => assert.equal(name, snapshot.active),
      getEnvStore: () => snapshot, activeEnvVars: () => assert.fail('unexpected variable read'),
      setActiveEnv: () => assert.fail('suite changed the prior selection'),
    },
    confirmTransfer: () => assert.fail('unexpected transfer'),
  }
}

async function run() {
  for (const owner of ['local', 'server']) {
    const opt = options(owner, 'server')
    const selection = { envSource: 'server', envName: 'QA', resourceIdentity, resourceWorkspaceId: 'public', agentEnvironments: {} }
    for (const target of [selected, folder]) {
      await executeSuite(target, opt)
      assert.deepEqual(requests.splice(0), [{
        url: '/suites/run', body: { ...target, ...selection },
        workspace: owner === 'local' ? 'pc' : 'team', account: owner === 'local' ? undefined : 'alice',
      }])
    }
    // Even a caller with stale values cannot attach them to planning or a server environment.
    const api = opt.scope.api.suitesApi
    await api.plan({ ...folder, ...selection, env })
    await api.run({ ...selected, ...selection, env })
    assert.deepEqual(requests.splice(0).map(r => r.body), [folder, { ...selected, ...selection }])
  }

  const changed = options('local', 'server')
  changed.environment.prepareForRun = async () => { changed.environment.activeEnvName = () => 'PROD' }
  await assert.rejects(executeSuite(selected, changed), /실행 환경/)
  assert.equal(requests.length, 0)

  const local = options('local', 'local')
  local.agentEnvironments = Object.freeze({ 'server:public': '' })
  await executeSuite(folder, local)
  assert.deepEqual(requests.map(r => r.url), ['/suites/plan', '/flows/a', '/flows/b', '/suites/run'])
  assert.deepEqual(requests.splice(0).at(-1).body, {
    ...selected, envSource: 'local', envName: 'QA', resourceIdentity, resourceWorkspaceId: 'public',
    agentEnvironments: { 'server:public': '' }, versionNos: { a: 7, b: 7 },
  })

  const remote = options('server', 'local')
  await assert.rejects(executeSuite(folder, { ...remote, desktop: false }), /Windows/)
  await assert.rejects(remote.scope.api.suitesApi.run({ ...folder, envSource: 'local', env }), /Windows/)
  assert.equal(requests.length, 0)
  remote.confirmTransfer = async () => false
  assert.equal(await executeSuite(folder, remote), null)
  assert.deepEqual(requests.splice(0).map(r => r.body), [folder])

  remote.confirmTransfer = async () => {
    remote.environment.getEnvStore = () => ({ active: 'QA' })
    return true
  }
  await assert.rejects(executeSuite(selected, remote), /환경 변수/)
  assert.equal(requests.length, 0)

  const approved = options('server', 'local')
  let consent = false
  approved.confirmTransfer = async () => { consent = true; return true }
  approved.environment.activeEnvVars = () => { assert.ok(consent); return env }
  await executeSuite(folder, approved)
  assert.deepEqual(requests.map(r => r.body), [folder, {
    ...selected, envSource: 'local', envName: 'QA', env, resourceIdentity, resourceWorkspaceId: 'public', agentEnvironments: {},
  }])
  console.log('PASS: suite identity, protected planning, explicit destination override and PC transfer consent')
}
run().catch(error => { console.error(error); process.exitCode = 1 })

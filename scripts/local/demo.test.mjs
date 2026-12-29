import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { desktop, openUrl, readSession, seed, server } from './demo.mjs'

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'FlowLink 로컬 '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

const token = 'a'.repeat(43)

test('the session must belong to this desktop instance', t => {
  const file = join(folder(t), 'agent.json')
  const load = (baseUrl, value) => {
    writeFileSync(file, JSON.stringify({ baseUrl, token: value }))
    return readSession(file)
  }
  assert.equal(load(desktop, token), token)
  assert.throws(() => load(server, token))
  assert.throws(() => load(desktop, 'short'))
  assert.throws(() => load(desktop, [token]))
})

test('the browser opens only a local, single-use ticket with no extra parameters', async () => {
  const url = desktop + '/desktop/open?ticket=' + token
  assert.equal(await openUrl(async () => ({ url })), url + '&runtime=local')
  for (const unsafe of [url.replace(desktop, 'https://example.invalid'), url + '&next=elsewhere', url + '#extra']) {
    await assert.rejects(openUrl(async () => ({ url: unsafe })))
  }
})

function lab() {
  const flows = []
  const environments = []
  const connection = { serverUrl: server, connected: false }
  const login = { userCode: 'MOCK-LOGIN', verificationUri: '' }
  const calls = []
  const api = async (path, body, method) => {
    calls.push(path)
    switch (path) {
      case '/api/v1/workspaces':
        return [{ kind: 'PUBLIC', id: 'public' }, { kind: 'PERSONAL', id: 'a b' }]
      case '/api/v1/flows?workspaceId=a%20b':
        return [...flows]
      case '/api/v1/flows/import':
        assert.equal(body.workspaceId, 'a b')
        flows.push(body)
        return { id: flows.length }
      case '/api/v1/desktop/connection':
        return connection
      case '/api/v1/desktop/login/start':
        return login
      case '/api/v1/desktop/login/poll':
        Object.assign(connection, { connected: true, login: 'lab-admin' })
        return { status: 'ready', login: connection.login }
      case '/api/v1/remote/environments?workspaceId=public':
        return environments
      case '/api/v1/remote/environments/QA?workspaceId=public':
        assert.equal(method, 'PUT')
        environments.push({ name: 'QA', ...body })
        return
      default:
        assert.fail(path)
    }
  }
  return { api, calls, flows, environments, connection, login }
}

test('first launch prepares four examples and QA, then respects deletions', async t => {
  const dir = folder(t)
  const { api, flows, environments } = lab()
  await seed(dir, api)
  assert.equal(new Set(flows.map(f => f.name)).size, 4)
  const steps = flows.find(flow => flow.name === '단계별 카드 결제')
  assert.deepEqual(steps.nodes.filter(n => n.type === 'input').map(n => n.id), ['order','benefits','verify'])
  assert.deepEqual(steps.nodes.find(n => n.type === 'start').workScreen.fields, [])
  assert.deepEqual(environments, [{ name: 'QA', vars: { baseUrl: server } }])
  flows.pop()
  environments.pop()
  await seed(dir, () => assert.fail('a restart must not re-seed the user profile'))
})

test('retrying a failed import preserves edits and never overwrites QA', async t => {
  const dir = folder(t)
  const { api, flows, environments } = lab()
  await assert.rejects(seed(dir, (...args) => flows.length === 1 ? Promise.reject(new Error('stopped')) : api(...args)), /stopped/)
  flows[0].note = 'keep'
  environments.push({ name: 'QA', vars: { custom: 'keep' } })
  await seed(dir, api)
  assert.equal(flows.length, 4)
  assert.equal(flows[0].note, 'keep')
  assert.deepEqual(environments, [{ name: 'QA', vars: { custom: 'keep' } }])
})

test('unexpected login or server stops before changing shared settings', async t => {
  for (const mode of ['server', 'login', 'account']) {
    const { api, calls, connection, login } = lab()
    if (mode === 'server') connection.serverUrl = 'https://example.invalid'
    if (mode === 'login') login.verificationUri = 'https://example.invalid'
    if (mode === 'account') Object.assign(connection, { connected: true, login: 'other' })
    await assert.rejects(seed(folder(t), api))
    assert.ok(!calls.some(path => path.includes('/remote/') || path.endsWith('/login/poll')))
  }
})

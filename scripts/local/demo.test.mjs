import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { desktop, openUrl, paymentFolderCommand, readSession, seed, server } from './demo.mjs'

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
  const folders = []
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
      case '/api/v1/folders?workspaceId=a%20b':
        return folders
      case '/api/v1/workspaces/a%20b/folder-delivery':
        assert.equal(body.parentId, null)
        assert.equal(body.data.name, '결제 앱 연동')
        assert.equal(body.data.mocks.length, 1)
        assert.equal(body.data.flows[0].graph.nodes.find(n => n.type === 'http').agentMock, body.data.mocks[0].slug)
        folders.push({ name: body.data.name, parentId: body.parentId })
        return { folders: 1, mocks: 1, flows: 1 }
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
  return { api, calls, flows, folders, environments, connection, login }
}

test('first launch prepares four examples, the linked payment folder and QA, then respects deletions', async t => {
  const dir = folder(t)
  const { api, flows, folders, environments } = lab()
  await seed(dir, api)
  assert.equal(new Set(flows.map(f => f.name)).size, 4)
  assert.deepEqual(folders, [{ name: '결제 앱 연동', parentId: null }])
  const steps = flows.find(flow => flow.name === '단계별 카드 결제')
  assert.deepEqual(steps.nodes.filter(n => n.type === 'input').map(n => n.id), ['order','benefits','verify'])
  assert.deepEqual(steps.nodes.find(n => n.type === 'start').workScreen.fields, [])
  assert.deepEqual(environments, [{ name: 'QA', vars: { baseUrl: server } }])
  flows.pop()
  folders.pop()
  environments.pop()
  await seed(dir, () => assert.fail('a restart must not re-seed the user profile'))
})

test('a partial retry never replaces a folder with the same name', async t => {
  const { api, calls, folders } = lab()
  folders.push({ name: '결제 앱 연동', parentId: null, note: 'keep' })
  await seed(folder(t), api)
  assert.equal(calls.some(path => path.endsWith('/folder-delivery')), false)
  assert.equal(folders[0].note, 'keep')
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

test('manual import on an existing profile only adds the local folder once, even on double input', async t => {
  const dir = folder(t)
  writeFileSync(join(dir, 'payment-v1.done'), '1')
  const { api, calls, folders } = lab()
  const add = paymentFolderCommand(api)
  await seed(dir, api)
  const first = add()
  assert.match(await add(), /기다려/)
  assert.match(await first, /추가했습니다/)
  assert.deepEqual(calls, [
    '/api/v1/workspaces', '/api/v1/folders?workspaceId=a%20b', '/api/v1/workspaces/a%20b/folder-delivery',
  ])
  folders[0].note = 'keep'
  assert.match(await add(), /이미 있어/)
  assert.equal(folders[0].note, 'keep')
  assert.equal(calls.filter(path => path.endsWith('/folder-delivery')).length, 1)
  folders.pop()
  await seed(dir, () => assert.fail('manual import must preserve the first-launch marker'))
})

test('manual import suppresses error details, unlocks after failure and checks an uncertain delivery before retry', async () => {
  const { api, folders } = lab()
  let attempts = 0
  const add = paymentFolderCommand(async (path, body) => {
    if (!path.endsWith('/folder-delivery')) return api(path, body)
    if (++attempts === 1) throw new Error(token)
    await api(path, body)
    return { folders: 1, flows: 0, mocks: 0 }
  })
  const failure = await add()
  assert.doesNotMatch(failure, new RegExp(token))
  assert.match(failure, /다시 시도/)
  assert.match(await add(), /다시 시도/)
  assert.match(await add(), /이미 있어/)
  assert.equal(attempts, 2)
  assert.equal(folders.length, 1)
})

test('manual import never falls back to a shared workspace', async () => {
  const calls = []
  const add = paymentFolderCommand(async path => {
    calls.push(path)
    return [{ kind: 'PUBLIC', id: 'public' }]
  })
  assert.match(await add(), /다시 시도/)
  assert.deepEqual(calls, ['/api/v1/workspaces'])
})

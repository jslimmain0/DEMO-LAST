// Production list, folder and request routing logic against synthetic Korean workspace data.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, imports = {}) {
  const exports = {}
  const source = fs.readFileSync(path.join(__dirname, '../src', file + '.ts'), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } }).outputText
  vm.runInNewContext(code, { exports, require: name => imports[name] })
  return exports
}
const catalog = load('lib/catalog')
const { foldersById, folderFlowCounts, folderMockCounts } = load('work/model', { '../lib/catalog': catalog })
const { requestAgent, requestLabel } = load('lib/requestLocations')
const folders = [
  { id: 'a', name: '카드', flowCount: 1 },
  { id: 'child', name: '결제', parentId: 'a', mockCount: 1 },
  { id: 'leaf', name: '승인', parentId: 'child', flowCount: 1, mockCount: 2 },
  { id: 'b', name: '포인트' },
  { id: 'other', name: '결제', parentId: 'b', flowCount: 1, mockCount: 1 },
]
const flows = [
  { id: '1', name: '결제 요청', folderId: 'a' },
  { id: '2', name: '응답', nodeText: '승인 요청 HTTP', folderId: 'leaf' },
  { id: '3', name: '응답', nodeText: '승인 요청 HTTP', folderId: 'other' },
  { id: '4', name: '서명', screenTitle: '거래 확인', folderId: null },
]
const paths = foldersById(folders)
const list = (scope, query = '') => catalog.workflowResults(flows, folders, paths, scope, query)
const ids = items => Array.from(items, item => item.id)

test('입력 횟수는 조건부 인증과 시작 화면을 반영하고 병렬 흐름은 단정하지 않는다', () => {
  const summary = (inputCount, inputStepCount, min, max) => catalog.inputSummary({
    inputCount, inputStepCount, inputStepRange: min === undefined ? undefined : { min, max },
  })
  assert.equal(summary(2, 0), '입력 1단계')
  assert.equal(summary(0, 3, 2, 3), '입력 2~3단계')
  assert.equal(summary(2, 2, 1, 1), '입력 2단계')
  assert.equal(summary(0, 1, 0, 1), '조건부 입력')
  assert.equal(summary(0, 2, 0, 2), '입력 최대 2단계')
  assert.equal(summary(0, 2, 0, 0), '')
  assert.equal(summary(0, 2), '입력 포함')
  assert.equal(summary(0, undefined), '')
})

test('카드 결제의 기본 입력, 조건부 추가 인증과 입력 없는 예제는 구분된다', async () => {
  const { createMockApi } = await import('../dev/mock-api.mjs')
  const api = createMockApi({ origin: 'local' })
  for (const [suffix, expected] of [['-Steps', '입력 2~3단계'], ['-Approval', '입력 1~2단계'], ['', '입력 1단계'], ['-Response', '']]) {
    const graph = JSON.parse(fs.readFileSync(path.join(__dirname, '../../demo-payment-app/FlowLink-Payment' + suffix + '.json'), 'utf8'))
    const { id } = api('POST', '/api/v1/flows/import', graph)
    const summary = api('GET', '/api/v1/flows').find(item => item.id === id)
    assert.equal(catalog.inputSummary(summary), expected, graph.name)
  }
})

test('홈과 상위 폴더에 하위 워크플로가 한 번씩 보이고 두 탭의 수가 일치한다', () => {
  assert.deepEqual(ids(list('all').visible), ['1', '2', '3', '4'])
  assert.deepEqual(ids(list('all').scopeFolders), ['a', 'b'])
  assert.deepEqual(ids(list('a').visible), ['1', '2'])
  assert.deepEqual(ids(list('a').scopeFolders), ['child'])
  assert.deepEqual(ids(list('none').visible), ['4'])
  assert.deepEqual(ids(list('none').scopeFolders), [])
  const totals = folderFlowCounts(folders, paths)
  for (const f of folders) assert.equal(totals.get(f.id), list(f.id).visible.length)
  const mocks = folderMockCounts(folders, paths)
  assert.deepEqual(['a', 'child', 'leaf', 'b'].map(id => mocks.get(id)), [3, 3, 2, 1])
})

test('표시명, 경로, 노드와 한글 초성으로 찾고, 이름이 같은 다른 폴더는 범위에서 제외한다', () => {
  assert.deepEqual(ids(list('all', '카드 / 결제 ㅅㅇㅇㅊ').visible), ['2'])
  assert.deepEqual(ids(list('a', 'ｈｔｔｐ ㅅㅇ').visible), ['2'])
  assert.deepEqual(ids(list('a', '결제').scopeFolders), ['child', 'leaf'])
  assert.deepEqual(ids(list('child', '승인'.normalize('NFD')).scopeFolders), ['leaf'])
  assert.deepEqual(ids(list('all', '거래확인').visible), ['4'])
  assert.deepEqual(ids(list('missing', '승인').visible), [])
  const cycle = [{ id: 'x', name: 'X', parentId: 'y', flowCount: 1 }, { id: 'y', name: 'Y', parentId: 'x', flowCount: 2 }]
  assert.equal(folderFlowCounts(cycle).get('x'), 3)
})

test('환경 변수 출처와 요청 위치는 독립적이고 브라우저 요청은 노드 실행기보다 우선한다', () => {
  assert.equal(requestAgent({ type: 'http', envSource: 'server' }, 'local'), 'local')
  assert.equal(requestAgent({ type: 'tcp', executionAgent: 'server' }, 'local'), 'server')
  assert.equal(requestAgent({ type: 'http', executionAgent: 'local' }, 'server'), 'local')
  assert.equal(requestAgent({ type: 'http', reqMode: 'client', executionAgent: 'server' }, 'server'), 'browser')
  assert.equal(requestAgent({ type: 'input' }, 'server'), undefined)
  assert.equal(requestLabel(['server', 'local', 'browser', 'server']), '내 PC · 서버 · 브라우저')
  assert.equal(requestLabel(undefined), '')
})

test('경로 요약은 실행 가능한 요청·입력만 세고 빈 초안, 주석과 끊긴 노드는 제외한다', async () => {
  const { createMockApi } = await import('../dev/mock-api.mjs')
  for (const origin of ['local', 'server']) {
    const api = createMockApi({ origin })
    function summary(nodes, links) {
      const { id } = api('POST', '/api/v1/flows/import', { name: '결제', nodes, edges: links.map(([from, to]) => ({ from, to })) })
      return api('GET', '/api/v1/flows').find(f => f.id === id)
    }
    const start = { id: 's', type: 'start' }
    assert.equal(summary([start, { id: 'n', type: 'note' }, { id: 'i', type: 'input' }], []).hasTask, false)
    const route = summary([
      start, { id: 'p', type: 'http' }, { id: 'i', type: 'input' },
      { id: 'b', type: 'http', reqMode: 'client' },
      { id: 'w', type: 'wait', waitFields: [{ key: 'amount' }] },
      { id: 'callback', type: 'wait', waitFields: [{ key: 'id' }], waitTimeoutSec: 60 },
      { id: 'off', type: 'tcp', executionAgent: origin === 'server' ? 'local' : 'server' },
    ], [['s', 'p'], ['s', 'b'], ['p', 'i'], ['b', 'i'], ['i', 'p'], ['i', 'w'], ['w', 'callback']])
    assert.equal(route.hasTask, true)
    assert.equal(route.inputStepCount, 2)
    assert.deepEqual(route.requestAgents, [origin, 'browser'])
  }
})

test('여러 워크플로를 옮길 때 누락·중복·다른 공간이면 어느 항목도 바꾸지 않는다', async () => {
  const { createMockApi } = await import('../dev/mock-api.mjs')
  const api = createMockApi({ origin: 'local' })
  const list = () => api('GET', '/api/v1/flows?workspaceId=local')
  const move = (ids, folderId, workspace = 'local') =>
    api('PUT', '/api/v1/folders/flows?workspaceId=' + workspace, { ids, folderId })
  const original = list().map(f => f.folderId)
  const all = ids(list())
  const dest = api('POST', '/api/v1/folders', { name: '정산' }).id
  for (const args of [[[], dest], [[all[0], 'unknown'], dest], [[all[0], all[0]], dest], [all, 'unknown'], [all, dest, 'public']]) {
    assert.throws(() => move(...args), { status: 400 })
    assert.deepEqual(list().map(f => f.folderId), original)
  }
  move(all, dest)
  assert.deepEqual(list().map(f => f.folderId), [dest, dest])
  assert.equal(api('GET', '/api/v1/folders').find(f => f.id === dest).flowCount, 2)
  move(all, null)
  assert.deepEqual(list().map(f => f.folderId), [null, null])
})

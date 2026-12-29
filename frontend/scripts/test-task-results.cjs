const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { createElement } = require('react')
const { renderToStaticMarkup } = require('react-dom/server')

function load(fileName, imports = {}) {
  const source = fs.readFileSync(require.resolve(fileName), 'utf8')
  const { outputText } = ts.transpileModule(source, { fileName, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } })
  const exports = {}
  vm.runInNewContext(outputText, { exports, require: name => imports[name] ?? require(name) })
  return exports
}

const choices = load('../src/lib/choiceFields.ts')
const model = load('../src/work/model.ts', { '../lib/choiceFields': choices, '../lib/catalog': load('../src/lib/catalog.ts') })
const pageDraft = load('../src/work/pageDraft.ts', { '../lib/choiceFields': choices, './model': model, '../lib/reachable': load('../src/lib/reachable.ts') })
const { TaskResults } = load('../src/work/TaskResults.tsx', { './model': model, './pageDraft': pageDraft })
const { resultOutputs } = load('../src/work/resultOutputs.ts', { './model': model, './pageDraft': pageDraft })

const steps = [{
  id: 'pay', type: 'http', outputs: [{ key: 'user.token', type: 'secret' }],
  vars: [{ key: 'pin', secret: true }],
}]
const execution = {
  status: 'SUCCEEDED',
  nodes: [
    { nodeId: 'removed', output: { amount: 'stale' } },
    { nodeId: 'pay', output: {
      amount: 0, approved: false, reason: null, receipt: { id: 7 },
      items: [{ name: 'first' }, { name: '<second>' }],
      user: { token: 'private', name: '홍길동' }, pin: 'private',
    } },
  ],
}

function render(keys, current = execution) {
  const results = keys?.map(key => ({ node: 'pay', key, label: key }))
  return renderToStaticMarkup(createElement(TaskResults, { results, steps, execution: current }))
}

function values(keys, current) {
  return Array.from(render(keys, current).matchAll(/<dd>(.*?)<\/dd>/gs), match => match[1])
}

test('숫자 0과 false, 빈 값, 객체와 배열 경로를 구분해 표시한다', () => {
  assert.deepEqual(values(['amount', 'approved', 'reason', 'receipt', 'items[1].name', 'items[2].name']),
    ['0', 'false', '—', '{&quot;id&quot;:7}', '&lt;second&gt;', '—'])
})

test('삭제된 단계와 시크릿을 포함한 객체는 숨기고 공개 필드는 표시한다', () => {
  const results = [{ node: 'removed', key: 'amount', label: '결제 금액' }]
  assert.equal(renderToStaticMarkup(createElement(TaskResults, { results, steps, execution })),
    '<dl class="wk-data"><div><dt>결제 금액</dt><dd>—</dd></div></dl>')
  assert.deepEqual(values(['user.token', 'user', 'pin', 'user.name', 'constructor']),
    ['—', '—', '—', '홍길동', '—'])
})

test('결과 항목이 없으면 목록을 생략하고 성공 전에는 이전 출력을 표시하지 않는다', () => {
  assert.equal(render([]), '')
  assert.equal(render(undefined), '')
  for (const current of [null, { ...execution, status: 'RUNNING' }, { ...execution, status: 'FAILED' },
    { ...execution, nodes: [] }]) {
    assert.deepEqual(values(['amount', 'approved'], current), ['—', '—'])
  }
})

test('응답 값은 일치하는 버전의 편집자에게 선언된 공개 값만 제안한다', () => {
  const node = {
    id: 'pay', type: 'http', name: '승인',
    outputs: ['approval.no', 'order', 'approved', 'amount', 'secret', 'user', 'parent', 'missing'].map(key => ({ key }))
      .concat([{ key: 'secret', type: 'secret' }, { key: 'user.token', type: 'secret' }]),
  }
  const output = { approval:{no:'DEMO-1048'}, order:'PAY-1048', approved:false, amount:0, raw:'unmapped',
    user:{token:'private'}, secret:'private', parent:{nested:'unknown'} }
  const row = { nodeId:'pay', status:'SUCCEEDED', output, responseText: 'never shown' }
  const flow = { id:'a', myRole:'EDITOR', currentVersionId:'v2', graph:{ nodes:[{ id:'s', type:'start' }, node] } }
  const record = { flowId:'a', flowVersionId:'v2', status:'SUCCEEDED', nodes:[row] }
  const fields = () => Array.from(resultOutputs(flow,record,true)[0].fields, f => f.key)
  assert.deepEqual(fields(), ['approval.no','order','approved','amount'])
  for (const change of [{ myRole:'VIEWER' }, { currentVersionId:undefined }, { currentVersionId:'v1' }, { id:'b' }])
    assert.equal(resultOutputs({ ...flow, ...change }, record, true).length, 0)
  assert.equal(resultOutputs(flow, record, false).length, 0)
  for (const change of [{ status:'FAILED' }, { status:'RUNNING' }, { nodes:[{...row, status:'SKIPPED'}] }])
    assert.equal(resultOutputs(flow, { ...record, ...change }, true).length, 0)
  node.agentOutputs = ['approved','raw','secret']
  assert.deepEqual(fields(), ['approved'])
  node.agentOutputs = []
  assert.equal(resultOutputs(flow, record, true).length, 0)
  delete node.agentOutputs
  flow.graph.nodes[0].workScreen = { results:[{ node:'pay', key:'amount' }] }
  assert.equal(resultOutputs(flow, record, true).length, 0)
})

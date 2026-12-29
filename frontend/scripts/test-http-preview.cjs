const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const ts = require('typescript')
const vm = require('node:vm')

function load(name, imports = {}) {
  const code = readFileSync(join(__dirname, '../src/lib', name + '.ts'), 'utf8')
  const { outputText } = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } })
  const exports = {}
  vm.runInNewContext(outputText, { exports, require: name => imports[name] })
  return exports
}
const body = load('bodyConvert')
const { requestPreview } = load('httpPreview', { './tokenGrammar': load('tokenGrammar'), './bodyConvert': body })
const sources = [
  { name: '사용자 입력', id: 'payment', type: 'input', items: [
    { key: 'value', label: '결제 금액', scope: null }, { key: 'receipt', label: '영수증', scope: null },
  ], requestOutputs: [{ key: 'value', label: '결제 금액', type: 'number' }] },
  { name: '승인 조회', id: 'lookup', type: 'http', items: [{ key: 'value', scope: 'req' }, { key: 'value', scope: null }] },
]
const header = 'POST https://example.test/payments'
const preview = rows => requestPreview(header, body.fieldsToRaw(rows, 'json'), rows, sources)

test('입력 이름과 숫자·참거짓 형식은 미리보기에서만 바뀐다', () => {
  const rows = [
    { key: 'order.amount', value: '{{ value@payment }}', type: 'number' },
    { key: 'rows[0].receipt', value: '{{ receipt@payment }}', type: 'boolean' },
    { key: 'order.count', value: '2', type: 'number' },
  ]
  const before = JSON.stringify(rows)
  const { template, display } = preview(rows)
  assert.ok(display.includes('"amount": ‹결제 금액 · 숫자›'))
  assert.ok(display.includes('"receipt": ‹영수증 · 참/거짓›'))
  assert.ok(display.includes('"count": 2'))
  assert.ok(!display.includes('@payment'))
  assert.deepEqual(JSON.parse(template.split('\n\n')[1]), { order: { amount: '{{ value@payment }}', count: 2 }, rows: [{ receipt: '{{ receipt@payment }}' }] })
  assert.equal(JSON.stringify(rows), before)
})

test('문자열에 섞인 토큰과 Raw 안의 따옴표는 유지하고 단일 연결은 원래 형식을 표시한다', () => {
  const rows = [{ key: 'amount', value: '{{ value@payment }}' }, { key: 'caption', value: '합계 {{ value@payment }}원' }]
  assert.ok(preview(rows).display.includes('"amount": ‹결제 금액 · 숫자›'))
  assert.ok(preview(rows).display.includes('"caption": "합계 ‹결제 금액›원"'))
  const raw = '{"amount":"{{ value@payment }}"}'
  const out = requestPreview(header, raw, undefined, sources)
  assert.equal(out.template, header + '\n\n' + raw)
  assert.equal(out.display, header + '\n\n{"amount":"‹결제 금액›"}')
})

test('출처와 요청·응답을 구분하고 없는 키와 연결이 끊어진 토큰은 임의로 바꾸지 않는다', () => {
  const out = requestPreview(header, '{{ value@req:lookup }} / {{ value@lookup }} / {{ value@old }} / {{ missing@payment }}', undefined, sources)
  assert.equal(out.display, header + '\n\n‹승인 조회 · 요청 · value› / ‹승인 조회 · value› / {{ value@old }} / {{ missing@payment }}')
  assert.equal(preview([{key:'url',value:'https://example.test'}]).display, preview([{key:'url',value:'https://example.test'}]).template)
})

test('헤더와 환경은 선언된 이름만 표시하고 값을 읽지 않는다', () => {
  const key = { key: 'TOKEN', scope: null, get value() { throw Error('값 접근') } }
  const source = { name: '시크릿', id: 'secret', type: 'secret', items: [key] }
  const h = 'POST {{ URL@env }}\nAuthorization: Bearer {{ TOKEN@secret }}'
  const out = requestPreview(h, '', undefined, [source, { id:'env', type:'env', name:'환경 변수', items:[{ key:'URL', scope:null }] }])
  assert.equal(out.template, h)
  assert.equal(out.display, 'POST ‹환경 변수 · URL›\nAuthorization: Bearer ‹시크릿 · TOKEN›')
})

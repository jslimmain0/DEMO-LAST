const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { Children, isValidElement } = require('react')

function load(fileName, imports = {}) {
  const source = fs.readFileSync(require.resolve(fileName), 'utf8')
  const { outputText } = ts.transpileModule(source, { fileName, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } })
  const exports = {}
  vm.runInNewContext(outputText, {
    exports, require: name => imports[name] ?? require(name),
    FormData: class extends Map { constructor(form) { super(Object.entries(form)) } },
  })
  return exports
}

const model = load('../src/work/model.ts', { '../lib/catalog': load('../src/lib/catalog.ts') })
const helpers = load('../src/work/taskValues.ts', { './model': model })
const { taskValues } = helpers
const { TaskFields } = load('../src/work/TaskFields.tsx', { './taskValues': helpers })
const fields = [
  { key: '수량', label: '주문 수량', kind: 'number' },
  { key: '이름', label: '받는 사람', kind: 'text', required: true },
  { key: '메모', label: '요청 사항', kind: 'text', required: false },
  { key: '배송', label: '배송 방식', kind: 'select', options: [' 일반 ', '', '일반', '특급'] },
]

function controls(element) {
  if (['input', 'select'].includes(element.type)) return [element.props]
  return Children.toArray(element.props.children).filter(isValidElement).flatMap(controls)
}

test('필수 입력과 선택 입력을 구분하고 실행 중에는 전체 입력을 잠근다', () => {
  const form = TaskFields({ fields, disabled: false })
  assert.equal(form.props.disabled, false)
  assert.equal(TaskFields({ fields, disabled: true }).props.disabled, true)
  const inputs = controls(form)
  assert.deepEqual(inputs.map(input => input.name), fields.map(field => field.key))
  assert.deepEqual(inputs.map(input => input.required), [true, true, false, true])
  assert.equal(inputs[0].type, 'number')
  assert.equal(inputs[0].step, 'any')
  assert.equal(inputs[0]['aria-label'], '주문 수량')
})

test('선택 목록은 중복과 공백을 제거하고 선택 입력만 빈 값으로 되돌릴 수 있다', () => {
  for (const required of [true, false]) {
    const [select] = controls(TaskFields({ fields: [{ ...fields[3], required }], disabled: false }))
    const options = Children.toArray(select.children).map(option => option.props)
    assert.equal(select.defaultValue, '')
    assert.deepEqual(options.map(option => option.value), ['', '일반', '특급'])
    assert.equal(options[0].children, '선택하세요')
    assert.equal(options[0].disabled, required)
  }
})

test('한글 입력과 선택값, 숫자 0과 소수는 유지하고 빈 선택 항목은 생략한다', () => {
  for (const 수량 of [0, 2.5]) {
    const data = { 수량: String(수량), 이름: '김민지', 메모: '', 배송: '특급', 기타: '제외' }
    assert.deepEqual({ ...taskValues(data, fields) }, { 수량, 이름: '김민지', 배송: '특급' })
  }
})

test('미리 보기에서 중복 키와 위험한 키를 비활성화하고 제출값에 포함하지 않는다', () => {
  const keys = ['이름', ' 이름 ', '', null, 0, '잘못된 키', '__proto__', 'constructor', 'prototype']
  const draft = keys.map(key => ({ ...fields[1], key }))
  const inputs = controls(TaskFields({ fields: draft, disabled: false }))
  assert.equal(inputs.length, keys.length)
  assert.equal(inputs[0].name, '이름')
  assert.ok(inputs.slice(1).every(input => input.disabled && !input.name))
  const data = Object.fromEntries(keys.map(key => [key, '입력']))
  const values = taskValues(data, draft)
  assert.deepEqual(Object.keys(values), ['이름'])
  const proto = Object.getPrototypeOf(values)
  assert.ok(proto === null || proto === proto.constructor.prototype)
})

test('입력 순서와 표시 이름을 바꿔도 항목별 키를 유지하고 새 순서로 제출한다', () => {
  const keys = fields => TaskFields({ fields, disabled: false }).props.children.map(label => label.key)
  const reordered = [...fields].reverse().map(field => ({ ...field, label: field.key }))
  assert.deepEqual(keys(reordered), keys(fields).reverse())
  const values = taskValues({ 수량: '0', 이름: '김민지', 배송: '일반' }, reordered)
  assert.deepEqual(Object.entries(values), [['배송', '일반'], ['이름', '김민지'], ['수량', 0]])
})

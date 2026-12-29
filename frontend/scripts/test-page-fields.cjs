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
    FormData: class extends Map { constructor(form) { super(Object.entries(form)) } getAll(name) { return [this.get(name) ?? []].flat() } },
  })
  return exports
}

const choices = load('../src/lib/choiceFields.ts')
const model = load('../src/work/model.ts', { '../lib/choiceFields': choices, '../lib/catalog': load('../src/lib/catalog.ts') })
const choiceField = load('../src/components/ChoiceField.tsx', { '../lib/choiceFields': choices, './choice-field.css': {}, './SearchSelect': { SearchSelect: 'search-select', SearchMultiSelect: 'search-multi' } })
const helpers = load('../src/work/taskValues.ts', { './model': model, '../lib/choiceFields': choices })
const { taskValues } = helpers
const { TaskFields } = load('../src/work/TaskFields.tsx', { '../components/AppIcon': {AppIcon:'icon'}, './taskValues': helpers, '../components/ChoiceField': choiceField, '../lib/choiceFields': choices })
const fields = [
  { key: '수량', label: '주문 수량', kind: 'number' },
  { key: '이름', label: '받는 사람', kind: 'text', required: true },
  { key: '메모', label: '요청 사항', kind: 'text', required: false },
  { key: '배송', label: '배송 방식', kind: 'select', options: [' 일반 ', '', '일반', '특급'] },
]

function controls(element) {
  if (typeof element.type === 'function') return controls(element.type(element.props))
  if (['input', 'select', 'textarea'].includes(element.type)) return [element.props]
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

test('표시 이름, 전송 코드와 기본값을 분리하고 변경하지 않은 코드는 문자열로 보낸다', () => {
  const channels = [{label:'신용카드', value:'01',selected:true}, {label:'계좌이체',value:'BANK'}]
  const field = { key:'method',label:'결제 수단',kind:'select',options:channels }
  const [select] = controls(TaskFields({ fields:[field], disabled:false }))
  const options = Children.toArray(select.children)
  assert.equal(select.defaultValue,'01')
  assert.equal(options[1].props.children,'신용카드')
  assert.equal(options[1].props.value,'01')
  assert.deepEqual({...taskValues({method:'01'},[field])},{method:'01'})
  assert.deepEqual({...taskValues({method:'신용카드'},[field])},{})
  const [saved] = controls(TaskFields({ fields:[field],initial:{method:'BANK'},disabled:false }))
  assert.equal(saved.defaultValue,'BANK')
  assert.equal(helpers.runDefaults([field]).needsInput,false)
  assert.equal(helpers.runDefaults([field],{method:'OTHER'}).needsInput,true)
  assert.equal(helpers.runDefaults([field],{method:'BANK'}).values.method,'BANK')
})

test('단일·복수 선택과 여러 줄 입력의 전송 형식을 보존한다', () => {
  const checkout = [
    {key:'invoice',label:'영수증',kind:'radio',options:['신청','미신청']},
    {key:'benefits',label:'혜택',kind:'multiselect',options:[{label:'쿠폰',value:'C',selected:true},{label:'포인트',value:'P',selected:true}]},
    {key:'note',label:'메모',kind:'textarea',required:false},
  ]
  const inputs = controls(TaskFields({ fields:checkout, disabled:false }))
  assert.deepEqual(inputs.slice(0,4).map(i=>i.type),['radio','radio','checkbox','checkbox'])
  assert.equal(inputs.filter(i=>i.defaultChecked).length,2)
  const data = taskValues({invoice:'신청',benefits:['C','P'],note:'문 앞에\n두세요'},checkout)
  assert.equal(data.invoice,'신청')
  assert.deepEqual([...data.benefits],['C','P'])
  assert.equal(data.note,'문 앞에\n두세요')
  assert.deepEqual({...taskValues({benefits:['C','다른 값']},checkout)},{})
  assert.equal(helpers.runDefaults(checkout).needsInput,true)
  assert.deepEqual([...helpers.runDefaults(checkout).values.benefits],['C','P'])
  assert.equal(helpers.runDefaults(checkout,{invoice:'신청'}).needsInput,false)
  assert.deepEqual({...taskValues({},[{ ...checkout[1], required:false }])},{})
})

test('엑셀의 두 열, 한 줄에 한 항목, 앞자리 0과 쉼표가 있는 이름을 읽는다', () => {
  const rows = choices.pasteChoices('신용카드\t001\r\n\r\n계좌, 간편 이체\t BANK \n포인트')
  const {choices: formatted, problem} = choices.choiceList('select',rows)
  assert.equal(problem,'')
  assert.deepEqual(Array.from(formatted,v=>[v.label,v.value]),[['신용카드','001'],['계좌, 간편 이체','BANK'],['포인트','포인트']])
  const multi = rows.map(row => ({ ...row, selected:true }))
  assert.equal(choices.optionPatch('select', multi).options.filter(v=>v.selected).length,1)
  assert.equal(multi.filter(v=>v.selected).length,3)
})

test('저장된 숫자 0과 날짜는 바로 실행하고 잘못된 저장값은 다시 받는다', () => {
  const fields = [{key:'amount',label:'금액',kind:'number'},{key:'date',label:'일자',kind:'date'}]
  const saved = {amount:'0',date:'2024-02-29'}
  assert.equal(helpers.runDefaults(fields,saved).needsInput,false)
  assert.deepEqual({...helpers.runDefaults(fields,saved).values},{amount:0,date:saved.date})
  assert.equal(helpers.runDefaults(fields,{...saved,amount:'NaN'}).needsInput,true)
  assert.equal(helpers.runDefaults(fields,{...saved,date:'2023-02-29'}).needsInput,true)
})

test('사용자 입력 노드의 선택지가 잘못되면 실행 전에 해당 노드를 표시한다', () => {
  const input = {id:'confirm',type:'input',waitFields:[{key:'method',label:'결제수단',type:'select',options:[{label:'카드',value:'01'}]}]}
  assert.equal(choices.inputIssue([input]),undefined)
  input.waitFields.push({key:'method',type:'string'})
  assert.match(choices.inputIssue([input]).message,/출력 키가 중복/)
  input.waitFields.pop()
  input.waitFields[0].options.push({label:'은행',value:'01'})
  assert.equal(choices.inputIssue([input]).nodeId,'confirm')
  assert.match(choices.inputIssue([input]).message,/결제수단.*중복/)
  input.waitFields[0].options = []
  assert.match(choices.inputIssue([input]).message,/선택지를 추가/)
})

test('긴 선택 목록에만 검색을 제공한다', () => {
  const field = {key:'bank',label:'은행',kind:'select',options:Array.from({length:10},(_,i)=>String(i))}
  function control(field) {
    const f = TaskFields({ fields:[field], disabled:false }).props.children[0]
    return f.type(f.props)
  }
  assert.equal(control(field).type,'search-select')
  assert.equal(control({...field,kind:'multiselect'}).type,'search-multi')
  assert.equal(control({...field,options:field.options.slice(0,9)}).type,'label')
})

test('이름만 담은 선택지도 서버와 같은 값으로 해석한다', () => {
  const options = [{label:'승인'}, {label:'취소',value:''}]
  const { choices: rows, problem } = choices.choiceList('radio', options)
  assert.equal(problem,'')
  assert.deepEqual(Array.from(rows, o => o.value), ['승인', '취소'])
  assert.equal(choices.readChoice(new Map([['status','취소']]),'status','radio',options),'취소')
})

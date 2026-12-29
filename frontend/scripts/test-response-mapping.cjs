const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
function load(file, deps = {}) {
  const exports = {}
  const {outputText} = ts.transpileModule(fs.readFileSync(require.resolve('../src/lib/'+file+'.ts'), 'utf8'),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}})
  vm.runInNewContext(outputText, {exports, require: name => deps[name]})
  return exports
}
const { responseFields, unmappedFields, requestChanged } = load('responseMapping', { './bulkPaste':load('bulkPaste') })
const keys = fields => Array.from(fields, f => f.key)
const remaining = (received,...names) => unmappedFields(received,names.map(key=>({key})))
const response = { orderId:'PAY-1048', amount:32000, approval:{code:'0000',refundable:false}, reason:null, httpStatus:200 }
test('값 전체와 허용 출력 + 메모리 키 목록의 미매핑 비교가 같다', () => {
  const all = responseFields({output:response}, 'http')
  const filtered = responseFields({output:{orderId:'PAY-1048', body:null, httpStatus:200}, responseHints:{
    fields:{orderId:'string',amount:'number',approval:'object','approval.code':'string','approval.refundable':'boolean',reason:'string'},limited:false
  }}, 'http')
  assert.deepEqual(filtered,all)
  assert.doesNotMatch(JSON.stringify(filtered),/PAY-1048|0000|32000|httpStatus/)
  const pending=remaining(all,' orderId ','approval.code','custom','')
  assert.deepEqual(keys(pending.leaves),['amount','approval.refundable','reason'])
  assert.deepEqual(keys(pending.groups),['approval'])
  assert.equal(remaining(all,'orderId','amount','approval','reason').leaves.length,0)
  assert.equal(remaining(all,'orderId','amount','approval','reason').groups.length,2)
})
test('한글 키·배열 인덱스·중첩 실키 우선순위와 선언 별칭을 유지한다', () => {
  const all=responseFields({output:{카드:{번호:1234},'카드.번호':'부분 표시',details:[{amount:0}],empty:[]}},'http')
  assert.equal(all.fields.filter(f=>f.key==='카드.번호').length,1)
  assert.equal(all.fields.find(f=>f.key==='카드.번호').type,'string')
  assert.deepEqual(keys(remaining(all,'details.0.amount','empty').leaves),['카드.번호'])
  const root=responseFields({output:[{id:1},{id:2}]},'http')
  assert.deepEqual(keys(remaining(root,'id').leaves),['[1].id'])
  assert.deepEqual(keys(remaining(root,'[0].id','[1].id').leaves),[])
})
test('원문 재해석 금지, 콜백 기본 키, 응답 대체 본문과 null·실패 구분', () => {
  assert.equal(responseFields({responseText:'{"secret":"hidden"}'},'http'),null)
  assert.deepEqual(keys(responseFields({output:{httpStatus:200,body:null}},'http').fields),[])
  assert.deepEqual(keys(responseFields({output:{body:'raw',httpStatus:400}},'http').fields),['body'])
  assert.deepEqual(keys(responseFields({output:{body:'raw',url:'cb',receipt:'OK',httpStatus:13}},'wait').fields),['receipt','httpStatus'])
  assert.deepEqual(keys(responseFields({output:{a:'x'},responseHints:{fields:{},limited:true}},'http').fields),[])
})
test('크고 깊은 응답은 상한을 알리고 참조할 수 없는 경로를 제외한다', () => {
  const large=responseFields({output:Object.fromEntries(Array.from({length:360},(_,i)=>['k'+i,i]))},'http')
  assert.equal(large.fields.length,256);assert.equal(large.limited,true)
  const nested=responseFields({output:Array.from({length:300}).reduce(v=>[v],42)},'http')
  assert.equal(nested.fields.length,10);assert.equal(nested.limited,true)
  const odd=responseFields({output:{' key ':1,'wrong@env':'abc','{{ token }}':3,'정상':true}},'http')
  assert.deepEqual(keys(odd.fields),['정상']);assert.equal(odd.limited,true)
})
test('출력 편집은 테스트를 무효화하지 않고 요청 경로 변경은 구분한다', () => {
  const tested={type:'http',path:'/payments',outputs:[{key:'orderId'}]}
  assert.equal(requestChanged(tested,{...tested,outputs:[{key:'amount',type:'number'}]}),false)
  assert.equal(requestChanged(tested,{...tested,path:'/approval'}),true)
})

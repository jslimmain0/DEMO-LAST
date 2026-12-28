const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const source = fs.readFileSync(require.resolve('../src/work/model.ts'), 'utf8')
const model = {}
const {outputText} = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}})
vm.runInNewContext(outputText, {exports:model})
const graph = () => ({name:'주문',nodes:[{id:'s',type:'start'},{id:'e',type:'end'}],edges:[{id:'se',from:'s',to:'e'}]})
test('업무 검색은 띄어쓰기, 초성, 정규화된 한글 및 영문 대소문자를 구분하지 않는다', () => {
  for(const [term,query] of [['일일 정산','ㅇㅇㅈㅅ'], ['일일 정산','일일정산'], ['API 상태','api'],['팀'.normalize('NFD'),'팀']]) {
    assert.equal(model.matches(term,query),true)
  }
  assert.equal(model.matches('일일 정산','ㅈㅁ'),false)
})
test('상위 폴더 경로와 순환하거나 누락된 부모를 처리한다', () => {
  const tree = model.foldersById([{id:'b',name:'배송',parentId:'a'},{id:'a',name:'발송',parentId:'missing'},{id:'x',name:'X',parentId:'y'},{id:'y',name:'Y',parentId:'x'}])
  assert.equal(tree.get('b').label,'발송 / 배송')
  assert.equal(tree.get('x').ids.size,2)
  assert.ok(tree.get('b').ids.has('a'))
})
test('JSON에 BOM이나 내보내기용 graph 래퍼가 있어도 읽는다', () => {
  const file = graph()
  assert.equal(model.parseWorkflow('\uFEFF'+JSON.stringify(file)).name,'주문')
  assert.equal(model.parseWorkflow(JSON.stringify({graph:file})).nodes.length,2)
  assert.throws(()=>model.parseWorkflow('{'),/JSON/)
  assert.throws(()=>model.parseWorkflow('{"kind":"flowlink-workspace"}'),/워크스페이스/)
})
test('중복 노드, 존재하지 않는 연결, 끝 노드가 빠진 파일은 가져오지 않는다', () => {
  const file = graph()
  file.nodes.push({id:'s',type:'set'})
  assert.throws(()=>model.parseWorkflow(JSON.stringify(file)),/노드 ID/)
  file.nodes.pop()
  file.edges[0].to='unknown'
  assert.throws(()=>model.parseWorkflow(JSON.stringify(file)),/연결 대상/)
  file.edges=[];file.nodes.pop()
  assert.throws(()=>model.parseWorkflow(JSON.stringify(file)),/시작과 끝/)
})
test('실행 화면에서 중복 입력 키와 비어 있는 선택 목록을 거부한다', () => {
  const file = graph()
  const field={kind:'text',key:'품목',label:'품목명'}
  file.nodes[0].workScreen={title:'구매',fields:[field]}
  assert.equal(model.screenOf(file).fields[0].key,'품목')
  file.nodes[0].workScreen.fields.push(field)
  assert.throws(()=>model.screenOf(file),/중복 키/)
  file.nodes[0].workScreen.fields=[{...field,kind:'select',options:[]}]
  assert.throws(()=>model.screenOf(file),/선택 목록/)
  file.nodes[0].workScreen.fields=[{...field,key:'__proto__'}]
  assert.throws(()=>model.screenOf(file))
})
test('실행에 실제로 사용하는 입력과 환경만 구분해 중복 없이 읽는다', () => {
  const nodes=[{type:'note',note:'{{fake@env}}'},{type:'set',vars:[{value:'{{ region@env }}{{region@env}} {{ item@input }} {{ constructor@input }}'}]}]
  assert.deepEqual([...model.keysFor(nodes,'env')],['region'])
  assert.deepEqual([...model.keysFor(nodes,'input')],['item'])
})
test('다른 저장 공간으로 이동해도 폴더와 출처를 전달한다', () => {
  assert.equal(model.at('/flows?folder=1',{origin:'server',id:'public'}),'/flows?folder=1&space=server%3Apublic')
  assert.equal(model.at('/overview',{origin:'local',id:'pc'}),'/overview?space=local%3Apc')
})

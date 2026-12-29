const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const source = fs.readFileSync(require.resolve('../src/work/model.ts'), 'utf8')
const model = {}
const {outputText} = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}})
const catalog = {}
const catalogSource = fs.readFileSync(require.resolve('../src/lib/catalog.ts'), 'utf8')
vm.runInNewContext(ts.transpileModule(catalogSource, {compilerOptions: {module: ts.ModuleKind.CommonJS}}).outputText, {exports:catalog})
const choices = {}
const choiceSource = fs.readFileSync(require.resolve('../src/lib/choiceFields.ts'), 'utf8')
vm.runInNewContext(ts.transpileModule(choiceSource, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText, {exports:choices})
vm.runInNewContext(outputText, {exports:model, require: name => name === '../lib/choiceFields' ? choices : catalog})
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
  const nodes=[{type:'note',note:'{{fake@env}}'},{type:'set',vars:[{key:'region',value:'{{ region@env }}{{region@env}} {{ item@input }} {{ constructor@input }}'}]}]
  assert.deepEqual([...model.keysFor(nodes,'env')],['region'])
  assert.deepEqual([...model.keysFor(nodes,'input')],['item'])
})
test('다른 저장 공간으로 이동해도 폴더와 출처를 전달한다', () => {
  assert.equal(model.at('/flows?folder=1',{origin:'server',id:'public'}),'/flows?folder=1&space=server%3Apublic')
  assert.equal(model.at('/overview',{origin:'local',id:'pc'}),'/overview?space=local%3Apc')
})
test('결제 데모는 실제 가져오기 형식이며 주문, 금액과 표시할 결과가 워크플로에 연결된다', () => {
  const demo = model.parseWorkflow(fs.readFileSync(require.resolve('../../demo-payment-app/FlowLink-Payment.json'), 'utf8'))
  const screen = model.screenOf(demo)
  assert.equal(screen.title, '카드 결제 테스트')
  assert.deepEqual([...model.keysFor(demo.nodes, 'input')].sort(), ['amount', 'orderId'])
  assert.deepEqual(Array.from(screen.fields, f => f.kind), ['text', 'number'])
  for (const result of screen.results) {
    const node = demo.nodes.find(n => n.id === result.node)
    assert.ok(node?.vars?.some(v => v.key === result.key), result.label)
  }
  assert.ok(demo.nodes.every(n => ['start', 'end', 'set', 'if', 'assert'].includes(n.type)))
  assert.equal(model.statusNames.SUCCEEDED, '실행 완료')
})

test('업무 화면 이름과 폴더 경로를 번호 순서에 맞춰 정렬한다', () => {
  const tasks = [
    { id:'latest', name:'가장 최근', screenTitle:'결제 10', updatedAt:'2026-12-20' },
    { id:'older', name:'이전 작업', screenTitle:'결제 2', updatedAt:'2026-01-01' },
    { id:'bare', name:'결제 3' },
  ]
  assert.deepEqual(tasks.sort(model.byTaskTitle).map(model.titleOf), ['결제 2','결제 3','결제 10'])
  const folders = model.foldersById([{id:'a',name:'승인 10'}, {id:'b',name:'승인 2'}, {id:'c',name:'카드',parentId:'b'}])
  assert.deepEqual([...folders.keys()], ['b','c','a'])
})
test('메모·안내·숨은 요청 본문은 시작 입력을 요구하지 않는다', () => {
  const graph = [{ type: 'http', method: 'GET', name:'{{ 표시@input }}', path:'/payments',
    rawBody:'{{ hidden@input }}', fields:{body:[{key:'order',value:'{{ skip@input }}'}]},
    outputs:[{key:'{{ label@input }}'}] },
    { type:'set', vars:[{key:'x', value:'{{ old@input }}', bound:{sourceId:'env',key:'api'}}] },
    { type:'note', noteText:'{{ hint@input }}' }]
  assert.deepEqual([...model.keysFor(graph,'input')],[])
  assert.deepEqual([...model.keysFor(graph,'env')],['api'])
  graph[0].method='POST'
  graph[0].jsonRaw=true
  assert.deepEqual([...model.keysFor(graph,'input')],['hidden'])
  graph[0].jsonRaw=false
  assert.deepEqual([...model.keysFor(graph,'input')],['skip'])
})
test('업무 결과는 같은 결제 필드를 PC 실키·서버 중첩 경로와 배열에서 찾는다', () => {
  const body={approval:{code:'0000'},items:[{amount:0}],active:false}
  assert.equal(model.resultValue(body,'approval.code'),'0000')
  assert.equal(model.resultValue({...body,'approval.code':'0051'},'approval.code'),'0051')
  assert.equal(model.resultValue(body,'items[0].amount'),0)
  assert.equal(model.resultValue([body],'[0].active'),false)
  assert.equal(model.resultValue([body],'approval.code'),'0000')
  assert.equal(model.resultValue(body,'__proto__.secret'),undefined)
  assert.equal(model.resultValue(Object.create({approval:body.approval}),'approval.code'),undefined)
  assert.equal(model.resultValue(body,'items[9].amount'),undefined)
  assert.deepEqual([...model.resultKeys({outputs:[{key:'approval.code'},{key:'items[0].amount'},{key:'secret',type:'secret'}],vars:[{key:'secret',secret:true}]})],['approval.code','items[0].amount'])
  assert.equal(model.screenOf({nodes:[{type:'start',workScreen:{title:'승인 결과',fields:[],results:[{node:'pay',key:'items[0].amount',label:'금액'}]}}]}).title,'승인 결과')
})

test('카드 승인 조회는 별도 입력 없이 로컬 예제의 주문 번호만 먼저 매핑한다', () => {
  const sample = model.parseWorkflow(fs.readFileSync(require.resolve('../../demo-payment-app/FlowLink-Payment-Response.json'), 'utf8'))
  const fixture = JSON.parse(fs.readFileSync(require.resolve('../../demo-payment-app/mapping/payments/PAY-1048.json'), 'utf8'))
  const screen = model.screenOf(sample)
  assert.equal(screen.title, '카드 승인 내역 조회')
  assert.equal(screen.fields.length, 0)
  for (const source of ['input', 'env']) assert.deepEqual([...model.keysFor(sample.nodes, source)], [])
  const request = sample.nodes.find(n => n.id === 'payment')
  assert.equal(request.method, 'GET')
  assert.equal(request.baseUrl + request.path, 'http://127.0.0.1:18085/payments/PAY-1048.json')
  assert.deepEqual(Array.from(screen.results, r => [r.node, r.key]), [['payment', 'orderId']])
  assert.deepEqual([...model.resultKeys(request)], ['orderId'])
  assert.equal(model.resultValue(fixture, 'orderId'), 'PAY-1048')
  assert.equal(model.resultValue(fixture, 'approval.approvalNo'), 'DEMO-1048')
  assert.equal(model.resultValue(fixture, 'amount'), 32000)
})

test('모의 결제 선택지 예제에 시작 입력과 실행 중 선택지가 함께 들어 있다', () => {
  const graph=model.parseWorkflow(fs.readFileSync(require.resolve('../../demo-payment-app/FlowLink-Payment-Choices.json'),'utf8'))
  const fields=model.screenOf(graph).fields
  assert.deepEqual(Array.from(fields,f=>f.kind),['select','radio','multiselect'])
  assert.equal(fields[0].options[0].label,'신용카드')
  assert.equal(fields[0].options[0].value,'01')
  assert.equal(fields[2].required,false)
  assert.equal(graph.nodes.find(n=>n.type==='input').waitFields[0].options[0].value,'APP')
})

test('제작실 Mock 바로가기는 같은 이름의 다른 폴더를 제외하고 하위 폴더만 한 번씩 센다', () => {
  const counts = model.folderMockCounts([
    { id:'one', name:'카드', mockCount:2 },
    { id:'two', name:'승인', parentId:'one' },
    { id:'three', name:'취소', parentId:'two', mockCount:3 },
    { id:'four', name:'카드', mockCount:8 },
    { id:'five', name:'빈 폴더' },
    { id:'loop', name:'순환', parentId:'loop', mockCount:1 },
  ])
  assert.equal(counts.get('one'),5)
  assert.equal(counts.get('two'),3)
  assert.equal(counts.get('three'),3)
  assert.equal(counts.get('four'),8)
  assert.equal(counts.has('five'),false)
  assert.equal(counts.get('loop'),1)
})

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

function load(file, imports = {}) {
  const source = fs.readFileSync(require.resolve('../src/' + file + '.ts'), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const result = {}
  new Function('exports', 'require', outputText)(result, name => imports[name])
  return result
}
const catalog = load('lib/catalog')
const choices = load('lib/choiceFields')
const model = load('work/model', { '../lib/choiceFields': choices, '../lib/catalog': catalog })
const pageDraft = load('work/pageDraft', { '../lib/choiceFields': choices, './model': model, '../lib/reachable': load('lib/reachable') })
const scheme = load('work/appScheme', { './model': model, './pageDraft': pageDraft })
const folders = load('work/folderFile')
const { explorerGroups } = load('work/mockExplorer', { './model': model, '../lib/catalog': catalog })
const preview = load('work/previewValues', {'../lib/choiceFields':choices})
const session = load('work/runSession')
const node = { type: 'http', id: 'approve', appScheme: {} }
const uri = 'flowlinkpay://approve?order=DEMO-1048&amount=32000'
const execution = {
  id: 'run', status:'WAITING',
  nodes:[{ nodeId:'approve', seq:2, status:'SUCCEEDED', output:{appScheme:uri} }],
}

test('앱 스킴을 켠 요청에만 Android 기본값을 한 번 적용하고 원래 헤더를 보존한다', () => {
  const headers = [{key:'user-AGENT',value:'prior'}, {key:'User-Agent',value:'legacy'}, {key:'Accept',value:'application/json'}]
  assert.equal(scheme.appHeaders({type:'http'}, headers), headers)
  const sent = scheme.appHeaders(node, headers)
  assert.deepEqual(sent.map(h => h.key), ['Accept','User-Agent'])
  assert.match(sent[1].value, /Android.*Mobile/)
  assert.equal(headers[0].value, 'prior')
  for (const userAgent of [scheme.iphoneUA, 'Merchant Mobile/2.0']) {
    const n = {...node,appScheme:{userAgent}}
    assert.equal(scheme.appHeaders(n,headers).at(-1).value,userAgent)
    assert.equal(scheme.schemeIssue(n),undefined)
  }
  for (const userAgent of ['', ' ', 'abc\r\nX-bad: t', '{{token}}', 1, '비밀', 'z'.repeat(513)]) {
    assert.ok(scheme.schemeIssue({...node,appScheme:{userAgent}}))
  }
  assert.match(scheme.schemeIssue({...node,reqMode:'client'}),/브라우저/)
  const kotlin = fs.readFileSync(require.resolve('../../backend/flow-agent/src/main/kotlin/com/flowlink/core/graph/AppScheme.kt'), 'utf8')
  assert.equal(kotlin.match(/const val ANDROID = "([^"]+)"/)?.[1],scheme.androidUA)
})

test('유효한 앱 주소 하나만 허용하고 위험한 주소, 마스킹된 값, 중복 intent를 제외한다', () => {
  const intent = 'intent://pay#Intent;scheme=examplebank;package=bank.example;end'
  for (const good of [uri, intent, 'bank+app://v1/order?data=a%20b']) assert.equal(scheme.appAddress(good), good)
  for (const bad of [
    'https://example.test', 'javascript://alert(1)', 'data://demo', 'file:///private', 'bank://***',
    'app://[redacted]', 'app://a\u202eb', 'bank://a\nX: bad', 'app://{{secret}}', '<a href="'+uri+'">',
    'intent://pay', 'intent://pay#Intent;scheme=javascript;end', 'intent://x;scheme=app;#Intent;end',
    'intent://pay#Intent;scheme=bank;scheme=javascript;end', 'bank://'+ 'x'.repeat(4100), { uri },
  ]) assert.equal(scheme.appAddress(bad), undefined)
})

test('QR은 실행에 성공한 앱 노드의 허용된 응답만 사용하고 이전 단계로 돌아가지 않는다', () => {
  assert.equal(scheme.appTransfer([node],execution).uri,uri)
  assert.equal(scheme.appTransfer([{ ...node,appScheme:null }],execution), undefined)
  for (const status of ['FAILED','CANCELLED']) assert.equal(scheme.appTransfer([node],{...execution,status}), undefined)
  const selected = { ...node, appScheme:{responseKey:'data.next'} }
  const nested = { ...execution, nodes:[{ ...execution.nodes[0],output:{data:{next:uri}} }] }
  assert.equal(scheme.appTransfer([selected], nested).uri, uri)
  assert.equal(scheme.appTransfer([selected], execution).uri, undefined)
  assert.equal(scheme.appTransfer([selected], { ...execution, nodes:[{ ...execution.nodes[0], httpStatus:302 }] }).uri, uri)
  assert.equal(scheme.appTransfer([{...selected, agentOutputs:['id']}], nested), undefined)
  assert.equal(scheme.appTransfer([{...selected, outputs:[{key:'data',type:'secret'}]}], nested), undefined)
  assert.equal(scheme.appTransfer([{...node, outputs:[{key:'appScheme', type:'secret'}]}], execution)?.uri, undefined)
  for (const path of ['__proto__','data..next','data[','[1].constructor','']) assert.ok(scheme.schemeIssue({...node,appScheme:{responseKey:path}}))
  const later = {...node,id:'pay-2'}
  const last = {...execution,nodes:[...execution.nodes,{nodeId:later.id,status:'SUCCEEDED',seq:3,output:{}}]}
  assert.equal(scheme.appTransfer([node,later],last).uri,undefined)
  assert.equal(scheme.appTransfer([node,later],last).node.id,later.id)
})

test('미리보기는 같은 필드 구성에만 복원되고 민감값과 임의 텍스트를 안내 문구에 노출하지 않는다', () => {
  const input = { fields:[{key:'amount',type:'number'}, {key:'channel',type:'multiselect'}, {key:'memo',type:'string'}, {key:'otp',type:'number'}, {key:'code',label:'인증 번호',type:'string'}] }
  const data = new FormData()
  for (const [k,v] of [['amount','32000'],['channel','P'],['channel','C'],['memo','example'],['otp','32'],['code','32']]) data.append(k,v)
  const draft = preview.capturePreview(input,data)
  assert.equal(preview.exampleValue(draft,input,'amount'),'32000')
  assert.equal(preview.exampleValue(draft,input,'channel'),'P, C')
  assert.equal(preview.exampleValue(draft,input,'memo'),undefined)
  assert.deepEqual(Object.keys(preview.previewValues(draft,input)),['amount','channel','memo'])
  assert.equal(preview.previewValues(draft,{fields:input.fields.slice(1)}),undefined)
})

test('기한이 남은 실제 입력만 이어가고 새 탭이나 만료된 카드에서는 브라우저 요청을 자동 전송하지 않는다', () => {
  const saved = session.pausedInput({...execution,pendingInput:{nodeId:'auth'},waitDeadline:'2026-01-01T00:00:00.000Z'})
  assert.equal(session.pausedInput(execution), null)
  assert.equal(session.continueInput(saved,undefined,saved.until - 1), 'run')
  assert.equal(session.continueInput(saved,undefined,saved.until), undefined)
  assert.equal(session.continueInput(saved,{id:'run',status:'SUCCEEDED'},saved.until-1),undefined)
  const store = new Map()
  const client = {getQueryData:key=>store.get(JSON.stringify(key)), removeQueries:({queryKey})=>store.delete(JSON.stringify(queryKey))}
  const args = ['pc','order','run']
  const key = JSON.stringify(session.browserStartKey(...args))
  store.set(key,1)
  assert.equal(session.claimBrowserStart(client,'other','order','run',5),false)
  assert.equal(session.claimBrowserStart(client,...args,5),true)
  assert.equal(session.claimBrowserStart(client,...args,5),false)
  store.set(key,1)
  assert.equal(session.claimBrowserStart(client,...args,60001),false)
})

test('앱 결제 폴더 예제는 워크플로와 HTTP Mock을 함께 복원하고 고립된 참조는 거절한다', async () => {
  const text = fs.readFileSync(require.resolve('../../demo-payment-app/FlowLink-Payment-App-Folder.json'),'utf8')
  const original = folders.parseFolderFile('\ufeff'+text)
  assert.equal(original.mocks.length,1)
  const graph = model.parseWorkflow(JSON.stringify(original.flows[0].graph))
  const request = graph.nodes.find(n=>n.type==='http')
  assert.equal(request.agentMock,original.mocks[0].slug)
  assert.equal(scheme.schemeIssue(request),undefined)
  assert.equal(scheme.appHeaders(request,[])[0].value,scheme.androidUA)
  assert.equal(folders.parseFolderFile(JSON.stringify(graph)),undefined)
  assert.equal(folders.parseFolderFile('{"kind":"flowlink-mock"}'),undefined)
  for (const patch of [{version:5},{folders:[]},{rootRef:null},{folders:original.folders.concat(original.folders)},{flows:[{}]},{mocks:[{folderRef:'other'}]}]) {
    assert.throws(()=>folders.parseFolderFile(JSON.stringify({...original,...patch})))
  }
  await assert.rejects(folders.readJsonFile({size:17*1024*1024}), /16MB/)
})

test('Mock 탐색기는 공간별 경로와 같은 이름을 구분하고 권한 밖의 항목을 제외한다', () => {
  const space = id=>({ws:{id,name:id},paths:model.foldersById([{id:'x',name:'승인',parentId:'p'},{id:'p',name:'결제'}])})
  const picker={groups:[space('local:w'),space('server:w'),space('server:t')]}
  const mock=(workspaceId,slug,readable=true)=>({id:slug,slug,name:'카드 결제',folderId:'x',workspaceId,readable})
  const list=[mock('w','one'),mock('t','two'),mock('hidden','third'),mock('w','private',false)]
  const result=explorerGroups('server',list,picker,'승인')
  assert.equal(result.count,2)
  assert.equal(result.names.get('카드 결제'),2)
  assert.deepEqual(new Set(result.groups.map(g=>g.folder)),new Set(['server:w:x','server:t:x']))
  assert.equal(explorerGroups('local',list,picker,'결제 / 승인').count,1)
  assert.equal(explorerGroups('server',list,picker,'private').count,0)
})

const { mockChoices, fixedRoute, mockPatch } = load('work/mockTarget', { './model': model, '../lib/catalog': catalog })
const { collectIssues } = load('lib/issues', { './reachable': load('lib/reachable'), './httpAddress': load('lib/httpAddress') })
const mock = {id:'m', name:'결제 승인', slug:'pay', workspaceId:'pay-team', kind:'HTTP', folderId:'pay', readable:true,
  enabled:true, routeLabels:['GET /approve'], routeCount:1}

test('Mock 연결은 같은 폴더부터, 현재 공간에서 읽을 수 있는 같은 종류만 표시한다', () => {
  const paths = model.foldersById([{id:'pay',name:'결제'},{id:'cancel',name:'취소',parentId:'pay'}])
  const items = [mock,{...mock,id:'other',name:'다른 팀',workspaceId:'other-team'}, {...mock,id:'hidden',readable:false},
    {...mock,id:'cancel',folderId:'cancel',name:'승인 취소'}, {...mock,id:'plain',name:'검증',folderId:null}, {...mock,id:'tcp',kind:'TCP'}]
  const list = (filter, search='', type='http')=>mockChoices(items,'pay-team',type,paths,'pay',filter,search).map(m=>m.mock.id)
  assert.deepEqual(list(''),['m','cancel','plain'])
  assert.deepEqual(list('pay'),['m','cancel'])
  assert.deepEqual(list('', '취소'),['cancel'])
  assert.deepEqual(list('none'),['plain'])
  assert.deepEqual(list('','/approve','tcp'),['tcp'])
})

test('주소만 연결하면 기존 경로와 메서드를 보존하고 명시한 고정 경로만 적용한다', () => {
  const node = {id:'n',type:'http',method:'POST',baseUrl:'https://example.invalid',path:'/orders/{{ id@entry }}'}
  const attach = (m, label)=>mockPatch(node,'server','pay-team',m,label)
  const result = {...node,...attach(mock)}
  assert.equal(result.path,node.path)
  assert.equal(result.method,'POST')
  assert.equal(result.baseUrl,'')
  assert.equal(result.agentMock,'pay')
  assert.equal(attach(mock,'GET /approve').path,'/approve')
  assert.equal(attach(mock,'GET /approve').method,'GET')
  assert.ok(fixedRoute('GET /'))
  for(const label of ['ANY /pay','GET /pay/{id}','POST //host','GET https://other', 'GET /../orders','GET /%2E./pay','GET /pay?session=404','GET /pay/*']) {
    assert.equal(fixedRoute(label),undefined)
    assert.equal(attach(mock,label),null)
  }
  for(const m of [{...mock,workspaceId:'other'},{...mock,enabled:false},{...mock,readable:false},{...mock,kind:'TCP'}]) assert.equal(attach(m),null)
  assert.equal(mockPatch({...node,reqMode:'client'},'server','pay-team',mock),null)
})

test('실행기 Mock의 실제 주소는 실행 시 정해지고 TCP 전문 설정과 브라우저 URL은 여전히 검사한다', () => {
  const tcp = {...mock,kind:'TCP',tcpPort:18880,listening:true}
  const node = {id:'n',type:'tcp',tcpHost:'localhost',tcpPort:8000,tcpPortEnvKey:'port'}
  const patch = mockPatch(node,'local','pay-team',tcp)
  assert.equal(patch.agentMock,'pay')
  assert.equal(patch.tcpHost,'')
  assert.equal(patch.tcpPort,undefined)
  assert.equal(patch.tcpPortEnvKey,undefined)
  assert.equal(mockPatch(node,'local','pay-team',{...tcp,listening:false}),null)
  const errors = data=>collectIssues([{id:'s',data:{type:'start'}},{id:'n',data}], [{source:'s',target:'n'}]).map(i=>i.detail)
  assert.deepEqual(errors({type:'http',agentMock:'pay'}),[])
  assert.deepEqual(errors({type:'http',path:'https://example.test/orders'}),[])
  assert.deepEqual(errors({type:'http',path:'{{ base@env }}/orders'}),[])
  assert.deepEqual(errors({type:'http',path:'/orders',reqMode:'client'}),[])
  assert.deepEqual(errors({type:'http',path:'/orders'}),['URL 이 비어 있음'])
  assert.deepEqual(errors({type:'http',agentMock:'pay',reqMode:'client'}),['URL 이 비어 있음'])
  assert.deepEqual(errors({type:'http',agentMock:'  '}),['URL 이 비어 있음'])
  assert.deepEqual(errors({type:'tcp',...patch}),['프로토콜 미선택'])
  assert.deepEqual(errors({type:'tcp',...patch,protocolId:'p',tcpMessage:'payment'}),[])
})

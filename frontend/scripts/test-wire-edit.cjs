const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

// Exercise the real menu callbacks, graph validation and Zustand history without a browser.
const cache = new Map()
function load(file, overrides = {}) {
  file = path.resolve(__dirname, '../src', file)
  if (cache.has(file)) return cache.get(file)
  const exports = {}
  cache.set(file,exports)
  const code = ts.transpileModule(fs.readFileSync(file,'utf8'), {
    fileName:file, compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
  }).outputText
  const resolve = name => overrides[name] ?? (name.startsWith('.') ? load(path.resolve(path.dirname(file),name+'.ts')) : require(name))
  new Function('exports','require','document','HTMLElement','SVGElement',code)(exports,resolve,{},class {},class {})
  return exports
}
const { useEditorStore:store } = load('store/editorStore.ts')
const state = store.getState
const { edgeOption } = load('canvas/stepTargets.ts')
const { wireChoices } = load('canvas/wireEdit.ts')
const { wireDetour, wireShortcutPosition } = load('canvas/wirePath.ts')
const flow = { nodesConnectable:true }
let slots, cursor
const hooks = {
  useCallback:f=>f, useMemo:f=>f(), useId:()=> 'menu', useRef:current=>({current}),
  useEffect:()=>{}, useLayoutEffect:()=>{},
  useState(initial) {
    const i = cursor++
    if (slots.length===i) slots.push(initial)
    return [slots[i],value=>{slots[i]=value}]
  },
}
const imports = {
  react:hooks, 'react-dom':{createPortal:el=>el},
  '@xyflow/react':{useStore:f=>f(flow),useReactFlow:()=>({}),useStoreApi:()=>({getState:()=>flow})},
  '../store/editorStore':{useEditorStore:Object.assign(f=>f(state()),store)},
  './stepActions':{StepContext:{Provider:'steps'},useStepActions:()=>({enabled:true})},
  '../components/AppIcon':{}, '../work/NodeMockTarget':{}, '../components/toast':{}, './step-actions.css':{},
}
const menu = load('canvas/NodeAddMenu.tsx',imports)
const { StepComposer } = load('canvas/StepComposer.tsx',{...imports,'./NodeAddMenu':menu})

const node = (id,type,name,more) => ({id,type,name,...more})
const edge = (id,from,to,fromPort='out') => ({id,from,to,fromPort})
const nodes = [
  node('s','start','시작'), node('if','if','승인 여부'), node('a','http','결제'), node('b','end','완료'),
  node('sw','switch','서버',{switchActive:'dev',switchPorts:[{id:'dev',label:'개발'},{id:'prod',label:'운영'}]}),
  node('c','input','계좌 입력'), node('d','http','계좌 조회'), node('z','group','영역'), node('x','note','메모'),
]
const edges = [edge('1','s','if'),edge('2','if','a','true'),edge('3','if','d','true'),edge('4','a','b')]
function reset() {
  flow.nodesConnectable = true
  slots = []
  state().setReadOnly(false)
  state().loadGraph('test','결제 흐름',{nodes,edges},1)
}
function render(disabled=false) {
  cursor = 0
  return StepComposer({disabled}).props
}
function elements(el) {
  if (Array.isArray(el)) return el.flatMap(elements)
  if (!el?.props) return []
  return [el.props, ...elements(el.props.children)]
}
function dialog() {
  const view = render().children[1]
  if (!view) return null
  const els = elements(menu.NodeAddMenu(view.props))
  const input = els.find(p=>p.role==='combobox')
  const panel = els.find(p=>p.role==='dialog')
  return {
    title:panel['aria-label'], input:input['aria-label'],
    click:label=>els.find(p=>p.onClick && (p['aria-label'] === label || [p.children].flat().includes(label))).onClick(),
    rows:els.filter(p=>p.role==='option'),
    search:value=>input.onChange({target:{value}}),
    key:(key,isComposing=false)=>panel.onKeyDown({key,target:input.ref.current,nativeEvent:{isComposing},preventDefault(){},stopPropagation(){}}),
  }
}
function open() {render().value.editWire({x:0,y:0},'2')}
const current = () => state().edges.find(e=>e.id==='2')
function changed(before) {
  const after = state()
  assert.equal(after.past.length,1)
  assert.deepEqual(after.edges.filter(e=>e.id!=='2'),before.edges.filter(e=>e.id!=='2'))
  assert.deepEqual(after.nodes,before.nodes)
  after.undo()
  assert.equal(state().edges,before.edges)
  state().redo()
  assert.equal(state().edges,after.edges)
}

test('선의 + 메뉴에서 도착 노드를 검색해 바꿔도 원래 조건과 선 ID를 유지하고 한 번에 되돌린다',()=>{
  reset()
  const before = state()
  render().value.open({x:12,y:34},edgeOption(current(),before.nodes))
  assert.equal(dialog().title,'사이에 단계 추가')
  dialog().click('연결 변경')
  assert.equal(dialog().title,'연결 변경')
  assert.equal(dialog().input,'도착 노드 검색')
  assert.deepEqual(dialog().rows.map(r=>r.title.split(' · ')[0]),['완료','서버','계좌 입력'])
  dialog().search('ㄱㅈ')
  assert.equal(dialog().rows.length,1)
  dialog().key('Enter',true)
  assert.equal(state(),before)
  dialog().key('Enter')
  assert.equal(dialog(),null)
  assert.deepEqual(current(),{...before.edges[1],target:'c',targetHandle:null})
  changed(before)
})

test('출발 노드와 스위치 경로를 이름으로 선택하고 기존 스위치 설정을 보존한다',()=>{
  reset()
  const before = state()
  open()
  dialog().click('출발 노드 · 경로')
  assert.equal(dialog().rows[0].title,'승인 여부 · 거짓')
  dialog().search('서버')
  assert.deepEqual(dialog().rows.map(r=>r.title),['서버 · 개발','서버 · 운영'])
  dialog().key('ArrowDown')
  dialog().key('Enter')
  assert.deepEqual(current(),{...before.edges[1],source:'sw',sourceHandle:'prod',targetHandle:null})
  changed(before)
})

test('취소, Esc, 이전 선택은 변경 사항이 없고 연결 삭제는 한 번만 기록된다',()=>{
  reset()
  const before = state()
  render().value.open({},edgeOption(current(),state().nodes))
  dialog().click('연결 변경')
  dialog().click('이전 선택으로')
  assert.equal(dialog().title,'사이에 단계 추가')
  dialog().click('연결 변경')
  dialog().click('취소')
  assert.equal(dialog(),null)
  open()
  dialog().key('Escape')
  assert.equal(dialog(),null)
  assert.equal(state(),before)
  open()
  dialog().click('연결 삭제')
  assert.equal(current(),undefined)
  changed(before)
})

test('원격 변경과 잠금 뒤에는 이미 열린 메뉴의 연결 변경과 삭제도 무시한다',()=>{
  for (const change of [
    ()=>{flow.nodesConnectable=false}, ()=>state().setReadOnly(true),
    ()=>state().loadGraph('another','결제 흐름',{nodes,edges},2),
    ()=>state().updateEdge('2',{source:'if',sourceHandle:'false',target:'a',targetHandle:null}),
    ()=>state().updateNodeData('sw',{switchPorts:[{id:'dev'},{id:'qa'}]}),
  ]) {
    reset()
    open()
    const saved = dialog()
    change()
    const before = state()
    saved.rows[0].onClick()
    saved.click('연결 삭제')
    assert.equal(state(),before)
    assert.equal(dialog(),null)
  }
  reset()
  assert.equal(render(true).value.enabled,false)
  render(true).value.editWire({},'2')
  assert.equal(dialog(),null)
})

test('동일한 노드의 다른 갈래는 허용하고 중복, 순환, 삭제된 갈래는 제외한다',()=>{
  reset()
  const available = () => wireChoices(state().nodes,state().edges,current(),'source').map(r=>r.connection)
  assert.deepEqual(available()[0],{source:'if',sourceHandle:'false',target:'a',targetHandle:null})
  state().onConnect(available()[0])
  assert.ok(!available().some(c=>c.source==='if'))
  assert.ok(!available().some(c=>['a','b','x','z'].includes(c.source)))
  const previous = current()
  state().updateEdge('2',{source:'s',sourceHandle:'out',target:'c',targetHandle:null})
  for (const end of ['source','target']) assert.deepEqual(wireChoices(state().nodes,state().edges,previous,end),[])
})

test('세로와 가로에서 중간 카드의 실측 크기 바깥에 선과 +를 두고 빈 구간은 유지한다',()=>{
  const card = {id:'a',data:{type:'http'},position:{x:-100,y:180},measured:{width:440,height:125}}
  const vertical = {source:'s',target:'e',sourcePosition:'bottom',sourceX:120,sourceY:80,targetX:120,targetY:400}
  const horizontal = {...vertical,sourcePosition:'right',sourceX:-210,sourceY:240,targetX:425,targetY:257}
  const [v,x,y] = wireDetour([card],vertical)
  assert.match(v,/^M120 80 .*L120 400$/)
  assert.ok((x < -115 || x > 355) && y > 180 && y < 305)
  const [h,a,b] = wireDetour([card],horizontal)
  assert.match(h,/^M-210 240 .*L425 257$/)
  assert.ok((b < 165 || b > 320) && a > -100 && a < 340)
  for (const wire of [horizontal,vertical]) {
    assert.equal(wireDetour([{...card,data:{type:'group'}}],wire),null)
    assert.equal(wireDetour([{...card,position:{x:800,y:800}}],wire),null)
    assert.equal(wireDetour([{...card,id:'s'}],wire),null)
  }
  const neighbour = {...card,id:'n',position:{x:366,y:160}}
  assert.ok(wireDetour([neighbour,card],vertical)[1]<-115)
  const backwards = wireDetour([card],{...vertical,sourceY:400,targetY:80})
  assert.match(backwards[0],/^M120 400 .*L120 80$/)
})

test('같은 이름의 노드와 같은 이름의 스위치 경로도 구별하며 선택한 경로 이름을 유지한다',()=>{
  reset()
  state().updateNodeData('c',{name:'서버'})
  state().updateNodeData('sw',{switchPorts:[{id:'dev',label:'환경'},{id:'prod',label:'환경'}]})
  open()
  dialog().click('출발 노드 · 경로')
  dialog().search('서버')
  const rows = dialog().rows
  assert.equal(rows.length,3)
  assert.equal(new Set(rows.map(r=>r.title)).size,3)
  rows.find(r=>r.title.includes('prod')).onClick()
  assert.equal(current().source,'sw')
  assert.equal(current().sourceHandle,'prod')
  assert.equal(edgeOption(current(),state().nodes).title,'서버 · 환경 · prod → 결제')
})

test('연결 변경은 +를 제자리에 두고 반대편 카드와 화면 경계를 피해 표시한다',()=>{
  const viewport = {left:0,top:0,right:400,bottom:300}
  const plus = Object.freeze({left:188,top:138,right:212,bottom:162})
  const cards = [{...viewport,bottom:124},{...viewport,top:176}]
  const placed = (obstacles,bounds=viewport) => wireShortcutPosition(plus,bounds,[plus,...cards,...obstacles],true)
  const right = placed([])
  assert.ok(plus.left+right.x>plus.right)
  for (const left of [placed([{left:240,right:260,top:130,bottom:158}]),placed([],{...viewport,right:260})]) {
    assert.ok(left.x+left.width<0)
    assert.ok(plus.top+left.y>cards[0].bottom)
    assert.ok(plus.top+left.y+left.height<cards[1].top)
  }
  assert.equal(placed([],{...viewport,left:160,right:240}),undefined)
})

test('짧은 가로 연결선에서는 아래나 위에 두 줄로 놓고 공간이 부족하면 다른 조작을 가리지 않는다',()=>{
  const plus = {left:190,top:100,right:210,bottom:120}
  const viewport = {left:0,top:0,right:400,bottom:220}
  const place = (gap,extra=[]) => wireShortcutPosition(plus,viewport,[
    plus,{...viewport,right:200-gap/2},{...viewport,left:200+gap/2},...extra,
  ],false)
  const full = place(100)
  const narrow = place(50)
  assert.ok(narrow.width<full.width && narrow.height>full.height)
  assert.ok(plus.top+narrow.y>plus.bottom)
  const above = place(50,[{left:180,top:130,right:220,bottom:160}])
  assert.ok(above.y+above.height<0)
  assert.equal(place(34),undefined)
})

test('캔버스를 잠그면 선택한 선에 단계를 추가하거나 변경할 수 없다',()=>{
  reset()
  const before = state()
  const locked = render(true).value
  locked.open({},edgeOption(current(),state().nodes),'input')
  locked.editWire({},'2')
  assert.equal(state(),before)
  assert.equal(dialog(),null)
})

const {stepMenuPosition} = load('canvas/stepMenuPosition.ts')
const screen = {left:0,top:0,right:1366,bottom:768}
const bound = {left:210,top:62,right:1366,bottom:768}
const size = {width:308,height:494}
const box = (left,top,right,bottom) => ({left,top,right,bottom})
const trigger = (x,y) => ({x,y:y+16,trigger:box(x-10,y-10,x+10,y+10)})
test('가로 연결선의 + 바로 아래에 메뉴를 두고 양쪽 카드와 팔레트를 가리지 않는다',()=>{
  const cards = [box(449,260,734,327),box(830,260,1115,341)]
  const at = trigger(782,297)
  const menu = stepMenuPosition(at,size,screen,cards,bound)
  assert.equal(menu.left+size.width/2,782)
  assert.equal(menu.top,351)
  assert.equal(menu.maxHeight,409)
  assert.ok(menu.left>bound.left && menu.top+menu.maxHeight<=760)
  const above = stepMenuPosition(trigger(782,717),size,screen,[box(449,680,734,747),box(830,680,1115,761)],bound)
  assert.equal(above.top+size.height,670)
  assert.equal(above.left,menu.left)
})

test('세로 연결선과 단계 추가 버튼은 가까운 쪽에 배치하고 좁은 화면에서도 메뉴 전체가 보인다',()=>{
  const vertical = stepMenuPosition(trigger(560,320),size,screen,[box(394,190,726,276),box(394,362,726,458)],bound)
  assert.equal(vertical.left,736)
  assert.equal(vertical.top+size.height,screen.bottom-8)
  const tail = stepMenuPosition(trigger(940,297),size,screen,[box(534,260,866,341)],bound)
  assert.equal(tail.left,960)
  const anchored = trigger(782,297)
  for (const viewport of [screen,box(0,0,320,260),box(0,0,375,667),box(12,142,392,488),box(0,0,1440,1600)]) {
    const width = Math.min(size.width,viewport.right-viewport.left-16)
    for (const at of [anchored,trigger(viewport.left+2,viewport.top+2),trigger(viewport.right-2,viewport.bottom-2),
      trigger(viewport.left+2,viewport.bottom-2),trigger(viewport.right-2,viewport.top+2)]) {
      const position = stepMenuPosition(at,{...size,width},viewport,[box(0,160,332,266)],bound)
      assert.ok(position.left>=viewport.left+8 && position.left+width<=viewport.right-8)
      assert.ok(position.top>=viewport.top+8 && position.top+position.maxHeight<=viewport.bottom-8)
      assert.ok(position.maxHeight>=Math.min(240,viewport.bottom-viewport.top-16))
    }
  }
})

test('메뉴가 열린 동안 팔레트도 선택한 선의 이름을 표시하고 취소하면 기본 위치로 돌아간다',()=>{
  reset()
  state().loadGraph('a','결제',{nodes:nodes.filter(n=>['s','a','b'].includes(n.id)),edges:[edge('sa','s','a'),edge('ab','a','b')]},1)
  const before = state()
  const {Palette} = load('canvas/Palette.tsx',{
    ...imports,'./node-visuals.css':{},'../app/WorkspaceContext':{useWorkspace(){}},'../components/MethodTag':{},
    './stepActions':{useStepActions:()=>render().value},
    react:{...hooks,useState:v=>[typeof v==='function'?v():v,()=>{}]},
  })
  const label = () => elements(Palette({})).find(el=>el.className==='fl-palette-context').title
  assert.equal(label(),'결제 → 완료')
  render().value.open(trigger(782,297),edgeOption(before.edges[0],before.nodes))
  assert.equal(label(),'시작 → 결제')
  assert.equal(render().value.menuPlace.target.edgeId,'sa')
  dialog().key('Escape')
  assert.equal(label(),'결제 → 완료')
  assert.equal(state(),before)
})

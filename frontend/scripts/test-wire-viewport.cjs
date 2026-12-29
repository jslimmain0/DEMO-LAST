const assert = require('node:assert/strict')
const { test } = require('node:test')
const { getEventListeners } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

const frames = new Map()
let sequence = 0
const request = f => { frames.set(++sequence,f); return sequence }
const cancel = id => frames.delete(id)
function paint() {
  for (const [id,f] of [...frames]) { frames.delete(id); f() }
}
const cache = new Map()
function load(file) {
  file = path.resolve(__dirname,'../src',file)
  if (cache.has(file)) return cache.get(file)
  const exports = {}
  cache.set(file,exports)
  const code = ts.transpileModule(fs.readFileSync(file,'utf8'), {
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText
  new Function('exports','require','requestAnimationFrame','cancelAnimationFrame',code)(exports,name=>
    name.startsWith('.') ? load(path.resolve(path.dirname(file),name+'.ts')) : require(name),request,cancel)
  return exports
}
const {useEditorStore:store} = load('store/editorStore.ts')
const state = store.getState
const viewport = load('canvas/insertViewport.ts')
const {stepSize} = load('canvas/arrangeSteps.ts')
const {insertedPath,insertionArea,insertionViewport} = viewport
const wire = {kind:'edge',edgeId:'ab'}
const initial = {x:42,y:98,zoom:0.859}
function reset(vertical=false) {
  state().loadGraph('a','결제',{
    layoutDirection:vertical?'TB':'LR',
    nodes:[
      {id:'a',name:'주문 정보',type:'set',x:310,y:120},
      {id:'b',name:'결제 요청',type:'http',x:vertical?310:755,y:vertical?320:120},
      {id:'note',type:'note',x:-7500,y:-7000},
      {id:'other',type:'http',x:7500,y:7000},
    ],edges:[{id:'ab',from:'a',to:'b'}],
  },1)
}
function verifyVisible(id,view,area,inset=5) {
  const n = state().nodes.find(n=>n.id===id)
  const size = stepSize(n)
  const left = n.position.x*view.zoom+view.x, top = n.position.y*view.zoom+view.y
  assert.ok(left>=inset && left+size.width*view.zoom<=area.width-inset,'horizontal '+id)
  assert.ok(top>=inset && top+size.height*view.zoom<=area.height-inset,'vertical '+id)
}

// Run the actual canvas subscription with the real step insertion commands.
// Paint the panel between animation frames without depending on a browser.
const source = ts.createSourceFile('FlowCanvas.tsx',fs.readFileSync(path.resolve(__dirname,'../src/canvas/FlowCanvas.tsx'),'utf8'),ts.ScriptTarget.ES2022)
function findEffect(node) {
  if (ts.isCallExpression(node) && node.expression.getText(source)==='useEffect' && node.getText(source).includes('scheduleStepReveal(')) return node.arguments[0]
  return ts.forEachChild(node,findEffect)
}
const body = ts.transpileModule('const mount = '+findEffect(source).getText(source),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText
function camera() {
  const canvas = Object.assign(new EventTarget(),{clientWidth:1156,clientHeight:706,closest:()=>null,querySelector:()=>null})
  const calls = []
  const pendingReveal = { current:null }
  const env = {...viewport,stepSize,useEditorStore:store,canvasRef:{current:canvas},pendingReveal,
    cancelPendingReveal:()=>pendingReveal.current?.(),manualZoom:{current:false},
    inactive:false,wsReadOnly:false,getViewport:()=>initial,setViewport:v=>calls.push(v)}
  const mount = new Function(...Object.keys(env),'canvasLocked',body+'\nreturn mount()')
  return {canvas,calls,attach:locked=>mount(...Object.values(env),locked)}
}

test('1366×768에서 속성 패널이 열린 뒤 새 카드와 앞뒤 카드를 한 번만 표시한다',()=>{
  reset()
  const {canvas,calls,attach} = camera()
  const stop = attach(false)
  const id = state().insertStep('input',wire)
  paint()
  assert.equal(calls.length,0)
  canvas.clientWidth = 746
  state().onNodesChange([{id,type:'dimensions',dimensions:{width:332,height:94}}])
  paint()
  assert.equal(calls.length,1)
  assert.equal(state().newNodeFocusId,id)
  assert.ok(calls[0].zoom>=0.60)
  for (const task of ['a',id,'b']) verifyVisible(task,calls[0],insertionArea(746,706))
  state().updateNodeData(id,{name:'결제 금액'})
  state().selectNode('a')
  paint(); paint()
  assert.equal(calls.length,1)
  stop()
})

test('세로 삽입, 미니맵, 좁은 서랍에서도 새 단계를 우선하고 사용자가 정한 배율은 유지한다',()=>{
  reset(true)
  const before = state()
  const id = state().insertStep('input',wire)
  const live = state()
  const route = insertedPath(live,before)
  assert.deepEqual(route,{id,source:'a',target:'b'})
  const area = insertionArea(640,680,240,72)
  assert.deepEqual(area,{width:240,height:584})
  assert.equal(insertionArea(360,680,0).width,360)
  const view = insertionViewport(live.nodes,route,area,initial,true)
  for (const task of ['a',id,'b']) verifyVisible(task,view,area)
  assert.equal(insertionViewport(live.nodes,route,area,view,true),null)
  for (const [zoom,manual] of [[0.51,false],[0.8,true],[1.25,false]]) {
    assert.equal(insertionViewport(live.nodes,route,area,{...initial,zoom},true,manual).zoom,zoom)
  }
  const narrow = insertionArea(320,320,undefined,72)
  const fallback = insertionViewport(live.nodes,route,narrow,initial,true)
  assert.equal(fallback.zoom,0.60)
  verifyVisible(id,fallback,narrow)
})

test('확대, 터치, 수동 이동, 잠금은 대기 중인 자동 맞춤을 취소하고 잠금 해제 시 다시 맞추지 않는다',()=>{
  for (const action of ['wheel','touchstart','pointerdown','keydown','lock','undo']) {
    reset()
    const {canvas,calls,attach} = camera()
    const stop = attach(false)
    state().insertStep('input',wire)
    paint()
    if (action==='lock') {
      stop()
      assert.equal(attach(true),undefined)
      attach(false)()
    } else if (action==='undo') state().undo()
    else canvas.dispatchEvent(new Event(action))
    paint(); paint()
    assert.equal(calls.length,0,action)
    for (const type of ['wheel','touchstart','pointerdown','keydown']) assert.equal(getEventListeners(canvas,type).length,0)
    stop()
  }
})

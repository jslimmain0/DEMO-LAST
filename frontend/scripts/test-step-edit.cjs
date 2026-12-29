const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

// Run the actual Zustand store and React Flow change handlers with their local dependencies.
const cache = new Map()
function load(file) {
  file = path.resolve(file)
  if (cache.has(file)) return cache.get(file).exports
  const module = { exports: {} }
  cache.set(file, module)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  new Function('require', 'module', 'exports', code)(
    name => name.startsWith('.') ? load(path.resolve(path.dirname(file), name + '.ts')) : require(name),
    module, module.exports,
  )
  return module.exports
}

const { useEditorStore: store } = load(path.join(__dirname, '../src/store/editorStore.ts'))
const { canLink, linkTargets, canBypass, stepPorts } = load(path.join(__dirname, '../src/canvas/stepEdit.ts'))
const { stepSize } = load(path.join(__dirname, '../src/canvas/arrangeSteps.ts'))
const state = store.getState
const node = (id, type, x = 0, y = 0, data) => ({ id, type, x, y, ...data })
const edge = (id, from, to, fromPort = 'out') => ({ id, from, to, fromPort })
const link = (source, target, sourceHandle = 'out') => ({ source, target, sourceHandle, targetHandle: null })
const first = (source = 's') => ({ kind: 'first', source })
const after = (source, handle = 'out', position) => ({ kind: 'after', source, handle, position })
const split = edgeId => ({ kind: 'edge', edgeId })
const find = id => state().nodes.find(n => n.id === id)
const route = () => state().getGraph().edges.map(e => [e.from, e.fromPort, e.to])
const measure = (id, width, height) => state().onNodesChange([{ type: 'dimensions', id, dimensions: { width, height } }])
function reset(nodes = [], edges = [], layoutDirection) {
  state().setReadOnly(false)
  state().loadGraph('example', 'example', { nodes, edges, layoutDirection }, 1)
}
function separated(a, b) {
  const sa = stepSize(a), sb = stepSize(b)
  return a.position.x + sa.width <= b.position.x || b.position.x + sb.width <= a.position.x ||
    a.position.y + sa.height <= b.position.y || b.position.y + sb.height <= a.position.y
}
function checkSpace() {
  const { nodes } = state()
  nodes.forEach((a, index) => nodes.slice(index + 1).forEach(b => {
    assert.ok(separated(a, b), a.id + ' overlaps ' + b.id)
  }))
}
function roundTrip(before) {
  const next = state()
  assert.equal(next.past.length, before.past.length + 1)
  assert.equal(next.dirty, true)
  next.undo()
  for (const key of ['nodes', 'edges', 'layoutDirection', 'selectedId', 'palette', 'flowName']) {
    assert.equal(state()[key], before[key], 'undo ' + key)
  }
  state().redo()
  for (const key of ['nodes', 'edges', 'layoutDirection', 'selectedId', 'palette', 'flowName']) {
    assert.equal(state()[key], next[key], 'redo ' + key)
  }
}

test('first action creates a centered vertical chain and publishes one complete transaction', () => {
  reset([], [], 'LR')
  assert.equal(state().layoutDirection, 'LR')
  reset()
  assert.equal(state().layoutDirection, 'TB')
  const start = state().nodes[0].id
  measure(start, 74, 109)
  state().selectNode(start)
  const before = state()
  const seen = []
  const unsub = store.subscribe(s => seen.push([s.nodes.length, s.edges.length, s.past.length, s.selectedId]))
  const id = state().insertStep('http', first(start))
  unsub()
  assert.deepEqual(seen, [[3, 2, 1, id]])
  const [source, task, end] = state().nodes
  assert.deepEqual(route(), [[start, 'out', id], [id, 'out', end.id]])
  assert.deepEqual(state().nodes.filter(n => n.selected).map(n => n.id), [id])
  assert.equal(state().selectedNode().type, 'http')
  assert.equal(state().newNodeFocusId, id)
  assert.equal(source.measured, before.nodes[0].measured)
  assert.equal(end.data.type, 'end')
  const mid = n => n.position.x + stepSize(n).width / 2
  assert.equal(mid(source), mid(task))
  assert.equal(mid(end), mid(task))
  assert.ok(task.position.y >= source.position.y + source.measured.height + 64)
  assert.ok(end.position.y >= task.position.y + stepSize(task).height + 64)
  checkSpace()
  roundTrip(before)
  assert.equal(state().newNodeFocusId, null, 'redo does not steal focus')
})

test('an old unattached end is reused, annotations stay fixed, and first=end never creates an extra end', () => {
  const spare = node('e', 'end', 950, -300, { name: '이전 종료' })
  const annotation = node('n', 'note', -700, 600)
  const group = node('g', 'group', 600, 250)
  for (const type of ['input', 'end']) {
    reset([node('s', 'start'), spare, annotation, group])
    assert.equal(state().layoutDirection, undefined)
    measure('e', 64, 92)
    const before = state()
    const id = state().insertStep(type, first())
    assert.equal(state().layoutDirection, 'TB')
    assert.equal(state().nodes.filter(n => n.data.type === 'end').length, 1)
    assert.equal(find('e').data.name, '이전 종료')
    assert.equal(find('e').measured, before.nodes[1].measured)
    assert.equal(find('n'), before.nodes[2])
    assert.equal(find('g'), before.nodes[3])
    assert.deepEqual(route(), type === 'end' ? [['s', 'out', 'e']] : [['s', 'out', id], [id, 'out', 'e']])
    assert.ok(find('e').position.y > find('s').position.y)
    checkSpace()
    roundTrip(before)
  }
  reset([node('s', 'start')])
  const id = state().insertStep('end', first())
  assert.deepEqual(route(), [['s', 'out', id]])
  assert.equal(state().nodes.length, 2)
})

test('first IF and switch leave both labeled routes open, and explicit ports lead to separate lanes', () => {
  for (const type of ['if', 'switch']) {
    reset([node('s', 'start')])
    const id = state().insertStep(type, first())
    const ports = stepPorts(find(id).data)
    assert.deepEqual(ports.map(p => p.id), type === 'if' ? ['true', 'false'] : ['1', '2'])
    assert.ok(ports.every(p => p.label))
    assert.deepEqual(route(), [['s', 'out', id]])
    assert.equal(state().nodes.length, 2)
    const a = state().insertStep('http', after(id, ports[0].id))
    const b = state().insertStep('http', after(id, ports[1].id))
    assert.deepEqual(route().slice(1), [[id, ports[0].id, a], [id, ports[1].id, b]])
    assert.equal(find(b).data.name, 'API 호출 2')
    assert.ok(find(a).position.x < find(b).position.x)
    assert.equal(state().nodes.length, 4, 'append never invents an end')
    assert.equal(state().past.length, 3)
    checkSpace()
  }
})

test('edge insertion keeps the exact branch, wire identity, edge order and template data', () => {
  const source = node('route', 'switch', 0, 100, { switchPorts: [{ id: 'a' }, { id: 'b', label: '실제' }] })
  const template = node('template', 'http', 22, 44, {
    name: '주문', method: 'POST', baseUrl: '{{ base@env }}', path: '/orders',
    fields: { body: [{ id: 'f', key: 'id', bound: { key: 'id', sourceId: 's' } }] },
  })
  const original = structuredClone(template)
  reset([source, node('d', 'end', 1400, 100), node('x', 'http', 0, 600, { name: '주문' })],
    [edge('a', 'route', 'd', 'a'), edge('b', 'route', 'd', 'b'), edge('last', 'x', 'd')], 'LR')
  state().onEdgesChange([{ type: 'select', id: 'b', selected: true }])
  const before = state()
  const id = state().insertStep(template, split('b'))
  assert.ok(id && id !== template.id)
  assert.deepEqual(template, original)
  assert.deepEqual(find(id).data, { ...original, ...find(id).position, id, name: '주문 2' })
  assert.notEqual(find(id).data.fields, template.fields)
  assert.equal(state().newNodeFocusId, null)
  assert.equal(state().layoutDirection, 'LR')
  assert.equal(find('d'), before.nodes[1])
  assert.equal(state().edges[0], before.edges[0])
  assert.equal(state().edges[2], before.edges[2])
  assert.equal(state().edges[1].id, 'b')
  assert.equal(state().edges.some(e => e.selected), false)
  assert.deepEqual(route(), [['route', 'a', 'd'], ['route', 'b', id], ['x', 'out', 'd'], [id, 'out', 'd']])
  checkSpace()
  roundTrip(before)
})

test('inserting a new branch into a wire requires an explicit valid onward port', () => {
  for (const [type, port] of [['if', 'false'], ['switch', '2']]) {
    reset([node('s', 'start'), node('e', 'end', 0, 180)], [edge('se', 's', 'e')], 'TB')
    const before = state()
    for (const rejected of [undefined, 'out', 'not-a-port']) {
      assert.equal(state().insertStep(type, split('se'), rejected), null)
      assert.equal(state(), before)
    }
    const id = state().insertStep(type, split('se'), port)
    assert.deepEqual(route(), [['s', 'out', id], [id, port, 'e']])
    if (type === 'switch') assert.equal(find(id).data.switchActive, port)
    checkSpace()
    roundTrip(before)
  }
})

test('unavailable targets, stale menus and invalid types cannot change the graph or history', () => {
  reset([node('s', 'start'), node('e', 'end'), node('n', 'note'), node('g', 'group'),
    node('sw', 'switch', 0, 0, { switchPorts: [{ id: 'left' }, { id: 'right' }] })],
    [edge('bad', 'sw', 'e', 'deleted'), edge('dangling', 's', 'unknown'), edge('se', 's', 'e')])
  const before = state()
  for (const [type, target] of [
    ['set', first()], ['set', after('e')], ['set', after('unknown')], ['set', after('n')], ['set', after('g')],
    ['set', after('s', 'true')], ['set', after('sw', 'deleted')], ['set', after('s', 'out', { x: NaN, y: 0 })],
    ['set', split('bad')], ['set', split('dangling')], ['set', split('gone')], ['end', split('se')],
    ['note', after('s')], ['group', after('s')], ['start', after('s')], ['not-a-node', after('s')],
  ]) {
    assert.equal(state().insertStep(type, target), null)
    assert.equal(state(), before)
  }
  reset([node('s', 'start'), node('s2', 'start')])
  assert.equal(state().insertStep('http', first()), null)
  reset([node('s', 'start'), node('e', 'end'), node('e2', 'end')])
  assert.equal(state().insertStep('http', first()), null)
})

test('a measured tight chain moves only as far as necessary, in both orientations', () => {
  for (const mode of ['TB', 'LR']) {
    const vertical = mode === 'TB'
    const make = (id, pos) => node(id, 'set', vertical ? 300 : pos, vertical ? pos : 300)
    reset([make('a', 0), make('b', 250), make('c', 490), make('far', 2000), node('side', 'note', -800, -400)],
      [edge('ab', 'a', 'b'), edge('bc', 'b', 'c'), edge('cf', 'c', 'far')], mode)
    for (const id of ['a', 'b', 'c', 'far']) measure(id, vertical ? 332 : 204, vertical ? 170 : 122)
    const before = state()
    const id = state().insertStep('wait', split('ab'))
    assert.equal(state().layoutDirection, mode)
    const axis = vertical ? 'y' : 'x'
    const length = vertical ? 'height' : 'width'
    assert.equal(find('a'), before.nodes[0])
    assert.equal(find('far'), before.nodes[3])
    assert.equal(find('side'), before.nodes[4])
    assert.equal(find('b').measured, before.nodes[1].measured)
    assert.ok(find('b').position[axis] > 250)
    assert.ok(find('c').position[axis] > 490)
    for (const [a, b] of [['a', id], [id, 'b'], ['b', 'c']]) {
      assert.ok(find(b).position[axis] >= find(a).position[axis] + stepSize(find(a))[length] + 64)
      assert.equal(find(b).data[axis], find(b).position[axis])
    }
    checkSpace()
    roundTrip(before)
  }
})

test('a blocked chain, a shared join and a manual drop preserve unrelated coordinates', () => {
  for (const shared of [false, true]) {
    reset([node('a', 'set'), node('b', 'http', 0, 180), node('side', 'http', 600, 0), node('fixed', 'note', 0, 420)],
      [edge('ab', 'a', 'b'), ...(shared ? [edge('side', 'side', 'b')] : [])], 'TB')
    const before = state()
    assert.ok(state().insertStep('wait', split('ab')))
    before.nodes.forEach(n => assert.equal(find(n.id), n))
    const position = { x: 815.5, y: -348 }
    const id = state().insertStep('assert', after('b', 'out', position))
    assert.deepEqual(find(id).position, position)
    const moved = state().insertStep('set', after('b', 'out', position))
    assert.notDeepEqual(find(moved).position, position)
    checkSpace()
  }
})

test('recover an isolated task with the same id, measured bounds, settings and bindings', () => {
  const orphan = node('keep', 'http', 800, 600, { name: '기존 요청', path: '{{ id@a }}', executionAgent: 'local' })
  reset([node('s', 'start'), orphan, node('e', 'end', 0, 200), node('n', 'note', -500, 0)], [edge('se', 's', 'e')], 'TB')
  measure('keep', 365, 144)
  const before = state()
  for (const id of ['s', 'e', 'n', 'unknown']) assert.equal(state().insertExistingStep(id, split('se')), false)
  assert.equal(state(), before)
  assert.equal(state().insertExistingStep('keep', split('se')), true)
  assert.deepEqual(route(), [['s', 'out', 'keep'], ['keep', 'out', 'e']])
  assert.deepEqual(find('keep').data, { ...orphan, ...find('keep').position })
  assert.equal(find('keep').measured, before.nodes[1].measured)
  assert.equal(state().selectedId, 'keep')
  assert.equal(state().newNodeFocusId, null)
  assert.equal(state().insertExistingStep('keep', split('se')), false)
  checkSpace()
  roundTrip(before)
  reset([node('s', 'start'), orphan])
  assert.ok(state().insertExistingStep('keep', first()))
  assert.equal(state().nodes.length, 3)
  assert.equal(state().getGraph().edges[0].to, 'keep')
})

test('joining the second IF route moves only the cramped end and undoes with the wire', () => {
  reset()
  const input = state().insertStep('input', first(state().nodes[0].id))
  const onward = state().edges.find(e => e.source === input)
  const branch = state().insertStep('if', split(onward.id), 'false')
  const extra = state().insertStep('input', after(branch, 'true'))
  measure(extra, 332, 154)
  const end = find(onward.target)
  const bottom = find(extra).position.y + stepSize(find(extra)).height
  assert.ok(end.position.y < bottom)
  const before = state()
  state().onConnect(link(extra, end.id))
  const moved = find(end.id)
  assert.equal(moved.position.x, end.position.x)
  assert.ok(moved.position.y >= bottom + 64)
  assert.equal(moved.data.y, moved.position.y)
  assert.deepEqual(route().filter(r => r[2] === end.id), [[branch, 'false', end.id], [extra, 'out', end.id]])
  for (const n of before.nodes) if (n !== end) assert.equal(find(n.id), n)
  checkSpace()
  roundTrip(before)
})

test('horizontal end placement clears all measured parents and avoids a fixed note', () => {
  reset([node('a', 'http', 0, 0), node('b', 'input', 300, 300), node('e', 'end', 0, 300),
    node('n', 'note', 800, 300)], [edge('be', 'b', 'e')], 'LR')
  measure('b', 422, 120)
  const before = state()
  state().onConnect(link('a', 'e'))
  assert.ok(find('e').position.x >= 300 + 422 + 64)
  assert.notEqual(find('e').position.y, 300)
  for (const n of before.nodes) if (n.id !== 'e') assert.equal(find(n.id), n)
  checkSpace()
  roundTrip(before)
})

test('new links preserve a clear end, regular tasks, and parallel wires from the same parent', () => {
  reset([node('if', 'if'), node('e', 'end', 500, 0), node('far', 'end', 0, 190),
    node('task', 'input', -400, 0)], [edge('ie', 'if', 'e', 'true')], 'TB')
  const nodes = state().nodes
  for (const target of ['e', 'far', 'task']) {
    state().onConnect(link('if', target, 'false'))
    assert.equal(state().nodes, nodes)
  }
  assert.equal(state().edges.length, 4)
})

test('validation protects real ports, acyclic execution, and distinct parallel routes', () => {
  reset([node('s', 'start'), node('if', 'if'), node('sw', 'switch'), node('a', 'set'), node('b', 'http'),
    node('e', 'end'), node('n', 'note'), node('g', 'group')], [edge('route', 'if', 'a', 'true'), edge('ab', 'a', 'b')])
  const before = state()
  for (const invalid of [
    link('unknown', 'b'), link('s', 'gone'), link('a', 'a'), link('a', 's'), link('e', 'a'),
    link('n', 'a'), link('b', 'g'), link('if', 'b'), link('sw', 'b', '3'), link('a', 'e', 'true'),
    link('if', 'a', 'true'), link('b', 'if'), link('a', 'b', null), { ...link('a', 'e'), targetHandle: 'unknown' },
  ]) {
    assert.equal(canLink(before.nodes, before.edges, invalid), false)
    state().onConnect(invalid)
    assert.equal(state(), before)
  }
  state().onConnect(link('if', 'a', 'false'))
  state().onConnect(link('if', 'b', 'true'))
  state().onConnect(link('sw', 'b', '2'))
  state().onConnect(link('s', 'a', null))
  assert.deepEqual(route().slice(2), [['if', 'false', 'a'], ['if', 'true', 'b'], ['sw', '2', 'b'], ['s', 'out', 'a']])
  assert.equal(state().past.length, 4)
})

test('batch link choices match individual validation for branches, legacy wires and stale ids', () => {
  reset([node('s', 'start'), node('if', 'if'), node('sw', 'switch', 0, 0, { switchPorts: [{ id: 'a' }, { id: 'b' }] }),
    node('x', 'http'), node('y', 'set'), node('z', 'set'), node('end', 'end'), node('note', 'note'), node('g', 'group')],
    [edge('t', 'if', 'x', 'true'), edge('a', 'sw', 'x', 'a'), edge('up', 'z', 'missing'), edge('back', 'missing', 'if')])
  const nodes = [...state().nodes, ...['note', 'http', 'set'].map(type => ({ id: 'dup', data: { type } })),
    { id: '', data: { type: 'set' } }, { id: 'old', data: { type: 'unknown' } }]
  const edges = [...state().edges, { id: 'legacy', source: 'x', target: 'end' },
    { id: 'same', source: 'y', target: 'z' }, { id: 'same', source: 'z', target: 'y' }]
  assert.deepEqual(linkTargets(nodes, edges, 'if', 'true'), new Set(['sw', 'end']))
  assert.deepEqual(linkTargets(nodes, edges, 'if', 'false'), new Set(['sw', 'x', 'end']))
  assert.deepEqual(linkTargets(nodes, edges, 'if', 'true', 'back'), new Set(['sw', 'y', 'z', 'end']))
  assert.ok(!linkTargets(nodes, edges, 'x', null).has('end'))
  assert.ok(linkTargets(nodes, edges, 'x', undefined, 'legacy').has('end'))
  assert.ok(linkTargets(nodes, edges, 'sw', 'b').has('x'))
  for (const [source, handle] of [
    ['s'], ['if', 'true'], ['if', 'false'], ['if'], ['sw', 'a'], ['sw', 'b'], ['sw', 'deleted'],
    ['x', null], ['y'], ['z'], ['end'], ['note'], ['g'], ['missing'], ['dup'], ['old'], [''],
  ]) {
    for (const ignore of [undefined, 'legacy', 'back', 't', 'a', 'same', 'stale', '']) {
      const expected = nodes.filter(n => canLink(nodes, edges, link(source, n.id, handle), ignore))
      assert.deepEqual(linkTargets(nodes, edges, source, handle, ignore), new Set(expected.map(n => n.id)),
        JSON.stringify({ source, handle, ignore }))
    }
  }
})

test('batch link choices scan a chain a constant number of times as it grows', () => {
  // Count reads instead of relying on wall-clock timings.
  function scan(size) {
    let reads = 0
    const nodes = Array.from({ length: size }, (_, i) => ({
      get id() { reads++; return String(i) }, data: { type: 'set' },
    }))
    const edges = Array.from({ length: size - 1 }, (_, i) => ({
      id: 'e' + i, get source() { reads++; return String(i) }, target: String(i + 1),
    }))
    const targets = linkTargets(nodes, edges, String(size / 2))
    assert.equal(targets.size, size / 2 - 2)
    assert.ok(targets.has(String(size - 1)))
    return reads
  }
  assert.ok(scan(1024) <= 5 * scan(256))
})

test('reconnect cannot silently delete the original on duplicate, cycle, stale id or no-op', () => {
  reset([node('if', 'if'), node('a', 'http'), node('b', 'set'), node('c', 'set')],
    [edge('t', 'if', 'a', 'true'), edge('f', 'if', 'a', 'false'), edge('ab', 'a', 'b')])
  state().removeEdge('f')
  state().undo()
  state().markSaved(2)
  const before = state()
  state().updateEdge('f', link('if', 'a', 'true'))
  state().updateEdge('f', link('if', 'a', 'false'))
  state().updateEdge('t', link('b', 'a'))
  state().updateEdge('gone', link('c', 'a'))
  state().updateEdge('ab', link('if', 'c', 'missing'))
  assert.equal(state(), before, 'including redo, saved flag and references')
  assert.ok(canLink(before.nodes, before.edges, link('b', 'a'), 'ab'), 'exclude only the wire being moved')
  state().updateEdge('ab', link('b', 'a'))
  assert.equal(state().edges[2].id, 'ab')
  assert.deepEqual(route()[2], ['b', 'out', 'a'])
  assert.equal(state().future.length, 0)
  roundTrip(before)
})

test('ordinary deletion disconnects all incident wires and selected edges in one undo', () => {
  reset([node('s', 'start'), node('a', 'http'), node('b', 'set'), node('e', 'end')],
    [edge('sa', 's', 'a'), edge('ab', 'a', 'b'), edge('be', 'b', 'e'), edge('sb', 's', 'b')])
  state().selectNode('a')
  const before = state()
  state().removeElements(['a'], ['sa', 'be'])
  assert.deepEqual(route(), [['s', 'out', 'b']])
  assert.equal(state().selectedId, null)
  assert.equal(find('a'), undefined)
  roundTrip(before)
  const deleted = state()
  state().removeElements(['a'], ['be'])
  state().deleteNode('gone')
  state().removeEdge('gone')
  assert.equal(state(), deleted)
  state().undo()
  state().deleteNode('a')
  assert.deepEqual(route(), [['b', 'out', 'e'], ['s', 'out', 'b']])
})

test('explicit bypass retains the incoming route, order and id, and respects parallel ports', () => {
  reset([node('if', 'if'), node('a', 'http'), node('b', 'set')],
    [edge('t', 'if', 'b', 'true'), edge('f', 'if', 'a', 'false'), edge('ab', 'a', 'b')])
  state().selectNode('a')
  const before = state()
  assert.ok(canBypass(before.nodes, before.edges, 'a'))
  assert.equal(state().bypassNode('a'), true)
  assert.deepEqual(state().getGraph().edges, [edge('t', 'if', 'b', 'true'), edge('f', 'if', 'b', 'false')])
  assert.equal(state().edges[0], before.edges[0])
  assert.equal(state().selectedId, null)
  roundTrip(before)
})

function checkBypassBlocked(id) {
  const before = state()
  assert.equal(canBypass(before.nodes, before.edges, id), false)
  assert.equal(before.bypassNode(id), false)
  assert.equal(state(), before, 'rejection preserves selection, dirty flag, undo and redo')
}

test('a late dependency cancels bypass, while ordinary deletion and undo still work', () => {
  reset([node('s', 'start'), node('order', 'set', 0, 0, { vars: [{ id: 'v', key: 'id', value: '17' }] }),
    node('send', 'http')], [edge('in', 's', 'order'), edge('out', 'order', 'send')])
  state().selectNode('order')
  assert.ok(canBypass(state().nodes, state().edges, 'order'))
  state().updateNodeData('send', { path: '/orders/{{ id@order }}' })
  state().updateNodeData('order', { name: '주문' })
  state().undo()
  state().markSaved(2)
  const before = state()
  assert.ok(before.past.length && before.future.length)
  checkBypassBlocked('order')
  state().deleteNode('order')
  assert.deepEqual(route(), [])
  assert.equal(find('order'), undefined)
  roundTrip(before)
})

test('bypass protects explicit request and output references anywhere, including callback URLs and page results', () => {
  const bound = { sourceId: 'step-1', key: 'order id', scope: 'req' }
  for (const [type, data] of [
    ['http', { baseUrlBound: bound }],
    ['http', { fields: { params: [{ key: 'value', bound }] } }],
    ['http', { headersRaw: true, rawHeaders: 'X-Order: {{ 주문[0].id@req:step-1 }}' }],
    ['http', { method: 'POST', bodyType: 'raw', rawBody: '{{ id@step-10 }} {{id@step-1}}' }],
    ['set', { vars: [{ key: 'copy', bound: { ...bound, scope: null } }] }],
    ['assert', { condition: '{{ httpStatus@step-1 }} == 200' }],
    ['form', { formAction: 'https://example.test/{{ token@step-1 }}' }],
    ['input', { waitMsg: '받은 값 {{ 주문.번호@step-1 }}' }],
    ['tcp', { tcpValues: { id: '{{ id@step-1 }}' } }],
    ['transform', { config: { item: '{{ id@step-1 }}' } }],
    ['start', { workScreen: { title: '결과', fields: [], results: [{ node: 'step-1', key: 'id', label: '주문' }] } }],
  ]) {
    reset([node('s', 'start', 0, 0, type === 'start' ? data : {}), node('step-1', 'http'), node('mid', 'set'),
      type === 'start' ? node('last', 'end') : node('last', type, 0, 0, data)],
    [edge('in', 's', 'step-1'), edge('out', 'step-1', 'mid'), edge('last', 'mid', 'last')])
    checkBypassBlocked('step-1')
  }
  reset([node('send', 'http', 0, 0, { path: '?returnUrl={{ url@callback }}' }), node('callback', 'wait'), node('e', 'end')],
    [edge('in', 'send', 'callback'), edge('out', 'callback', 'e')])
  checkBypassBlocked('callback')
})

test('bare tokens protect known outputs of a sole immediate predecessor', () => {
  for (const [type, data, path] of [
    ['set', { vars: [{ key: 'order', value: '{"id":17}' }] }, 'order.id'],
    ['input', { waitFields: [{ key: 'items' }] }, 'items[0]'],
    ['tcp', { outputs: [{ key: '주문번호' }] }, '주문번호'],
    ['http', {}, 'httpStatus'],
    ['http', { respType: 'text' }, 'body'],
    ['wait', {}, 'url'],
  ]) {
    reset([node('s', 'start'), node('producer', type, 0, 0, data), node('use', 'http', 0, 0, { path: '/{{ ' + path + ' }}' })],
      [edge('in', 's', 'producer'), edge('out', 'producer', 'use')])
    checkBypassBlocked('producer')
  }
})

test('literal field names and values, disabled drafts, annotations and other sources allow a clean bypass', () => {
  const token = '{{ id@order }}'
  reset([node('s', 'start', 0, 0, { workScreen: { title: token, fields: [], results: [{ node: 'send', key: 'order' }] } }),
    node('order', 'set', 0, 0, { vars: [{ key: 'id', value: token }] }),
    node('send', 'http', 0, 0, { name: token, path: '/order/{{ id@order-2 }}/{{ id@input }}/{{ identity }}/{{bad key@order}}',
      method: 'GET', rawBody: token, fields: { params: [{ key: token, value: 'contact@order' },
        { key: 'order', value: token, bound: { sourceId: 'other', key: 'id' } }] } }),
    node('memo', 'note', 0, 0, { noteText: token }), node('calc', 'transform', 0, 0, { config: { key: 'id', sourceId: 'order' } })],
  [edge('in', 's', 'order'), edge('out', 'order', 'send')])
  const before = state()
  assert.ok(canBypass(before.nodes, before.edges, 'order'))
  assert.ok(before.bypassNode('order'))
  assert.deepEqual(route(), [['s', 'out', 'send']])
  roundTrip(before)
})

test('bypass refuses ambiguity, condition loss, invalid ports, missing endpoints and duplicates', () => {
  const nodes = [node('s', 'start'), node('a', 'http'), node('b', 'set'), node('c', 'set')]
  const enter = edge('sa', 's', 'a'), exit = edge('ab', 'a', 'b')
  for (const edges of [
    [enter], [exit], [enter, exit, edge('more', 'c', 'a')], [enter, exit, edge('more', 'a', 'c')],
    [enter, exit, edge('existing', 's', 'b')], [edge('ba', 'b', 'a'), exit],
    [edge('bad', 's', 'a', 'missing'), exit], [enter, edge('bad', 'a', 'missing')],
  ]) {
    reset(nodes, edges)
    const before = state()
    assert.equal(canBypass(before.nodes, before.edges, 'a'), false)
    assert.equal(state().bypassNode('a'), false)
    assert.equal(state(), before)
  }
  for (const [type, port] of [['if', 'true'], ['switch', '1'], ['note', 'out'], ['group', 'out']]) {
    reset([node('s', 'start'), node('a', type), node('b', 'end')], [enter, edge('ab', 'a', 'b', port)])
    assert.equal(state().bypassNode('a'), false)
    assert.equal(state().past.length, 0)
  }
})

test('read-only guards cover model changes, history, direct RF mutations, templates and styling', () => {
  reset([node('s', 'start'), node('a', 'http'), node('b', 'set'), node('free', 'set')],
    [edge('sa', 's', 'a'), edge('ab', 'a', 'b')])
  state().updateNodeData('b', { name: 'saved' })
  state().updateNodeData('a', { name: 'unsaved' })
  state().undo()
  state().selectAll()
  state().markSaved(2)
  state().setReadOnly(true)
  const s = state()
  assert.ok(s.past.length && s.future.length)
  s.importGraph({ nodes: [], edges: [] })
  assert.equal(s.insertStep('set', split('ab')), null)
  assert.equal(s.insertExistingStep('free', split('sa')), false)
  assert.equal(s.bypassNode('a'), false)
  assert.equal(s.addNode('http', { x: 0, y: 0 }), '')
  assert.equal(s.addNodeFromTemplate(node('t', 'http'), { x: 0, y: 0 }), '')
  s.onConnect(link('b', 'free'))
  s.updateEdge('ab', link('s', 'b'))
  s.onNodesChange([{ type: 'remove', id: 'a' }, { type: 'position', id: 's', position: { x: 5, y: 8 }, dragging: true }])
  s.onEdgesChange([{ type: 'remove', id: 'ab' }])
  s.removeElements(['a'], ['ab'])
  s.removeEdge('ab')
  s.deleteNode('a')
  s.deleteSelection()
  s.toggleNodeCollapse('b')
  s.setAllCollapsed(true)
  s.setSelectionCollapsed(true)
  s.updateNodeData('b', { name: 'changed' })
  s.nudgeSelection(22, 22)
  s.alignNodes('centerX')
  s.distributeNodes('y')
  s.autoLayout()
  s.setName('changed')
  s.addPaletteGroup({ id: 'g', items: [] })
  s.removePaletteGroup('g')
  s.removePaletteItem('g', 'item')
  s.undo()
  s.redo()
  assert.equal(state(), s)
  s.onNodesChange([{ type: 'select', id: 'a', selected: true }, { type: 'remove', id: 'a' }])
  measure('a', 320, 130)
  assert.equal(state().selectedId, 'a')
  assert.equal(find('a').measured.height, 130)
  assert.deepEqual(state().getGraph().nodes.map(n => n.id), ['s', 'a', 'b', 'free'])
  assert.equal(state().dirty, false)
})

test('focus intent is one-shot, tied to fresh HTTP and INPUT nodes, and never persisted or tracked in history', () => {
  reset([node('s', 'start')])
  const pos = { x: 100, y: 200 }
  const id = state().addNode('http', pos)
  assert.equal(state().newNodeFocusId, id)
  measure(id, 332, 112)
  assert.equal(state().newNodeFocusId, id)
  const { past, nodes } = state()
  state().clearNewNodeFocus('another-id')
  assert.equal(state().newNodeFocusId, id)
  state().clearNewNodeFocus(id)
  assert.equal(state().newNodeFocusId, null)
  assert.equal(state().past, past)
  assert.equal(state().nodes, nodes)
  assert.equal(Object.hasOwn(state().getGraph(), 'newNodeFocusId'), false)
  const second = state().insertStep('http', after(id))
  assert.equal(state().newNodeFocusId, second)
  state().selectNode(id)
  assert.equal(state().newNodeFocusId, null)
  state().addNodeFromTemplate(node('t', 'http'), pos)
  assert.equal(state().newNodeFocusId, null)
  state().addNode('http', pos)
  state().undo()
  assert.equal(state().newNodeFocusId, null)
  state().redo()
  assert.equal(state().newNodeFocusId, null)
  state().addNode('http', pos)
  reset()
  assert.equal(state().newNodeFocusId, null)
  reset([node('s', 'start')])
  const entry = state().insertStep('input', first())
  assert.ok(entry)
  assert.equal(state().newNodeFocusId, entry)
  state().undo()
  state().redo()
  assert.equal(state().newNodeFocusId, null)
  const added = state().addNode('input', pos)
  assert.equal(state().newNodeFocusId, added)
  state().addNodeFromTemplate(node('t', 'input'), pos)
  assert.equal(state().newNodeFocusId, null)
})

test('sustained insertions preserve order, unique names, valid paths and non-overlapping cards before measurement', () => {
  reset([node('s', 'start')])
  let previous = state().insertStep('set', first())
  const end = state().nodes.find(n => n.data.type === 'end').id
  for (let i = 0; i < 16; i++) {
    const wire = state().edges.find(e => e.target === end)
    const id = state().insertStep('set', split(wire.id))
    assert.equal(state().edges.find(e => e.id === wire.id).source, previous)
    assert.equal(state().edges.find(e => e.id === wire.id).target, id)
    previous = id
  }
  assert.equal(new Set(state().nodes.map(n => n.data.name)).size, state().nodes.length)
  assert.equal(new Set(state().edges.map(e => e.id)).size, state().edges.length)
  assert.equal(state().edges.length, state().nodes.length - 1)
  checkSpace()
})

test('switch track removal is separate from typing and atomically drops all wires of that track', () => {
  const ports = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  reset([node('sw', 'switch', 0, 0, { switchActive: 'b', switchPorts: ports }), node('x', 'set'), node('y', 'http')],
    [edge('a', 'sw', 'x', 'a'), edge('b1', 'sw', 'x', 'b'), edge('b2', 'sw', 'y', 'b'), edge('legacy', 'sw', 'y', 'unknown')])
  state().updateNodeData('sw', { name: '트랙 이름' })
  const before = state()
  state().updateNodeData('sw', { switchPorts: [ports[0], ports[2]] })
  assert.equal(find('sw').data.switchActive, 'a')
  assert.deepEqual(route(), [['sw', 'a', 'x'], ['sw', 'unknown', 'y']], 'only the removed track loses wires')
  assert.equal(state().insertStep('http', after('sw', 'b')), null)
  roundTrip(before)
  state().updateNodeData('sw', { name: '변경' })
  state().undo()
  assert.equal(find('sw').data.name, '트랙 이름')
  assert.equal(state().edges.length, 2)
})

test('exclusive selection, focus and clearing selection cannot leave a stale wire selected', () => {
  reset([node('s', 'start'), node('e', 'end')], [edge('se', 's', 'e')])
  for (const action of [() => state().selectNode(null), () => state().selectNode('s'), () => state().focusNode('e'), state().selectAll]) {
    state().onEdgesChange([{ type: 'select', id: 'se', selected: true }])
    assert.equal(state().edges[0].selected, true)
    action()
    assert.equal(state().edges[0].selected, false)
  }
  assert.equal(state().dirty, false)
  assert.equal(state().past.length, 0)
})

test('same-size RF batches validate as a unit and cannot partially delete a wire', () => {
  reset([node('s', 'start'), node('x', 'input'), node('e', 'end')], [edge('se', 's', 'e')])
  const before = state()
  state().onEdgesChange([{ type: 'remove', id: 'gone' }])
  state().onNodesChange([{ type: 'remove', id: 'gone' }])
  state().onEdgesChange([{ type: 'remove', id: 'se' }, { type: 'add', item: { id: 'bad', ...link('e', 'x') } }])
  assert.equal(state(), before)
  state().onEdgesChange([{ type: 'remove', id: 'se' }, { type: 'add', item: { id: 'new', ...link('s', 'x') } }])
  assert.deepEqual(route(), [['s', 'out', 'x']])
  roundTrip(before)
})

test('equivalent remote echoes preserve undo but changed snapshots invalidate both stacks', () => {
  reset([node('s', 'start'), node('e', 'end')], [edge('se', 's', 'e')])
  state().selectNode('s')
  state().updateNodeData('s', { name: '처음' })
  state().updateNodeData('e', { name: '끝' })
  state().undo()
  const before = state()
  assert.equal(before.past.length, 1)
  assert.equal(before.future.length, 1)
  const remote = structuredClone(before.nodes).map(n => ({ ...n, selected: false }))
  state().applyRemoteGraph(remote, structuredClone(before.edges), 'LR')
  assert.equal(state(), before)
  remote[1].data.name = '공동 편집'
  state().applyRemoteGraph(remote, before.edges, 'LR')
  assert.equal(state().past.length, 0)
  assert.equal(state().future.length, 0)
  assert.equal(state().selectedId, 's')
  state().undo()
  state().redo()
  assert.equal(find('e').data.name, '공동 편집')
  state().applyRemoteGraph([remote[1]], [], 'TB')
  assert.equal(state().selectedId, null)
})

test('returning to the saved graph does not create a new version on run', () => {
  reset([node('s', 'start')])
  const id = state().insertStep('input', first())
  state().undo()
  assert.equal(state().dirty, false)
  state().redo()
  assert.equal(state().dirty, true)
  state().updateNodeData(id, {name: '결제 정보'})
  state().markSaved(5)
  state().updateNodeData(id, {name: '다른 이름'})
  state().undo()
  assert.equal(find(id).data.name, '결제 정보', 'a save separates consecutive edits')
  assert.equal(state().dirty, false)
  state().undo()
  assert.equal(state().dirty, true)
  state().redo()
  assert.equal(state().dirty, false)
  assert.equal(state().savedVersion, 5)
  state().setName('이름을 변경한 워크플로')
  state().undo()
  state().redo()
  assert.equal(state().dirty, true, 'a later rename is still an unsaved change')
  reset()
  state().insertStep('input', {kind:'first',source:state().nodes[0].id})
  state().undo()
  assert.equal(state().dirty, true, 'auto-seeded empty workflows are not yet saved')
  assert.equal(state().isUntouchedSeed(), true, 'returning to an empty draft has no user edits to discard')
})

test('자동 시작점만 있는 초안은 이탈 경고를 생략하고 이름·위치·페이지 편집은 보호한다', () => {
  reset()
  assert.equal(state().isUntouchedSeed(), true)
  state().setName('카드 승인')
  assert.equal(state().isUntouchedSeed(), false)
  reset()
  const start = state().nodes[0].id
  state().onNodesChange([{ id: start, type: 'position', position: { x: 250, y: 440 }, dragging: true }])
  assert.equal(state().isUntouchedSeed(), false)
  reset()
  state().updateNodeData(state().nodes[0].id, { workScreen: { title: '결제', fields: [] } })
  assert.equal(state().isUntouchedSeed(), false)
  state().undo()
  assert.equal(state().isUntouchedSeed(), true)
  state().markSaved(2)
  assert.equal(state().isUntouchedSeed(), false)
})

test('undoing or redoing an insertion keeps later name and palette edits, while imports restore both', () => {
  reset([node('s', 'start')])
  const group = { id: 'g', title: 'API', items: [{ id: 'one' }, { id: 'two' }] }
  const id = state().insertStep('set', first())
  state().undo()
  state().setName('새 이름')
  state().addPaletteGroup(group)
  state().redo()
  assert.equal(state().selectedId, id)
  assert.equal(state().flowName, '새 이름')
  assert.deepEqual(state().palette, [group])
  state().removePaletteItem('g', 'one')
  state().undo()
  assert.deepEqual(state().palette[0].items, [{ id: 'two' }])
  state().removePaletteGroup('g')
  state().redo()
  assert.deepEqual(state().palette, [])
  const before = state()
  state().importGraph({ name: '다른 이름', palette: [group], nodes: [node('x', 'start')], edges: [] })
  roundTrip(before)
})

test('only splitting a wire activates the chosen route on an existing or template switch', () => {
  const sw = node('sw', 'switch', 420, 0, {
    switchActive: 'live', switchPorts: [{ id: 'live' }, { id: 'test' }, { id: 'other' }],
  })
  const original = structuredClone(sw)
  for (const existing of [true, false]) {
    reset([node('s', 'start'), node('a', 'http'), ...(existing ? [sw] : [])], [edge('sa', 's', 'a')])
    const before = state()
    const insert = port => existing ? state().insertExistingStep('sw', split('sa'), port)
      : state().insertStep(sw, split('sa'), port)
    assert.ok(!insert('missing'))
    assert.equal(state(), before)
    assert.ok(insert('test'))
    const id = state().selectedId
    assert.equal(find(id).data.switchActive, 'test')
    assert.deepEqual(find(id).data.switchPorts, original.switchPorts)
    assert.deepEqual(route(), [['s', 'out', id], [id, 'test', 'a']])
    assert.deepEqual(sw, original)
    roundTrip(before)
  }
  reset([node('s', 'start'), sw])
  assert.ok(state().insertExistingStep('sw', after('s')))
  assert.equal(find('sw').data.switchActive, 'live')
})

test('import gives colliding wire IDs distinct stable identities without renaming saved unique wires', () => {
  const nodes = [node('s', 'start'), node('if', 'if'), node('a', 'set'), node('e', 'end')]
  const edges = [edge(undefined, 's', 'if'), edge('join', 'if', 'a', 'true'), edge('join', 'if', 'a', 'false'),
    edge('join-2', 'a', 'e'), edge('e-s-out-if', 'if', 'e', 'false'), edge(null, 's', 'if')]
  const original = structuredClone(edges)
  reset(nodes, edges)
  const ids = state().edges.map(e => e.id)
  assert.equal(new Set(ids).size, edges.length)
  assert.equal(ids[1], 'join')
  assert.equal(ids[3], 'join-2')
  assert.equal(ids[4], 'e-s-out-if')
  reset()
  state().importGraph({ nodes, edges })
  assert.deepEqual(state().edges.map(e => e.id), ids)
  assert.deepEqual(edges, original)
  const saved = state().getGraph()
  assert.deepEqual(saved.edges, edges.map((e, i) => ({ ...e, id: ids[i] })))
  reset(saved.nodes, saved.edges)
  const before = state()
  state().removeEdge(ids[2])
  assert.deepEqual(state().getGraph().edges, saved.edges.filter((_, i) => i !== 2))
  roundTrip(before)
})

const { asTextEdit } = load(path.join(__dirname, '../src/lib/textHistory.ts'))

test('text in a field has no canvas entry, including while the canvas has a redo', () => {
  reset([node('a', 'http', 5, 6, { name: '결제' })])
  const move = (x, dragging) => state().onNodesChange([{ type: 'position', position: { x, y: 6 }, id: 'a', dragging }])
  move(15, true)
  move(45, false)
  asTextEdit(() => state().updateNodeData('a', { name: '승인' }))
  assert.equal(state().past.length, 1)
  state().undo()
  assert.equal(find('a').position.x, 5)
  assert.equal(find('a').data.name, '승인')
  assert.equal(state().dirty, true)
  asTextEdit(() => state().updateNodeData('a', { name: '결제' }), true)
  assert.equal(state().dirty, false)
  asTextEdit(() => state().updateNodeData('a', { path: '/new' }))
  assert.equal(state().future.length, 1)
  state().redo()
  assert.equal(find('a').position.x, 45)
  assert.equal(find('a').data.name, '결제')
  assert.equal(find('a').data.path, '/new')
})

test('undo on a canvas leaves the latest text of surviving rows and restores deleted nodes with their edits', () => {
  const a = { id: 'original', key: 'a' }, b = { id: 'added', key: 'b' }
  reset([node('a', 'input', 10, 10, { waitFields: [a] })])
  state().updateNodeData('a', { waitFields: [b, a] })
  const fields = [{ ...b, label: '신규' }, { ...a, label: '유지' }]
  asTextEdit(() => state().updateNodeData('a', { waitFields: fields }))
  state().undo()
  assert.deepEqual(find('a').data.waitFields, [fields[1]])
  state().redo()
  assert.deepEqual(find('a').data.waitFields, fields)
  state().deleteNode('a')
  state().undo()
  assert.deepEqual(find('a').data.waitFields, fields)
})

test('undoing node insertion removes the step and redo retains the edited label', () => {
  reset([node('s', 'start')])
  const id = state().insertStep('input', first())
  asTextEdit(() => state().updateNodeData(id, { name: '카드 정보' }))
  state().undo()
  assert.equal(find(id), undefined)
  state().redo()
  assert.equal(find(id).data.name, '카드 정보')
  state().markSaved(2)
  asTextEdit(() => state().setName('임시 이름'))
  assert.equal(state().dirty, true)
  asTextEdit(() => state().setName('example'), true)
  assert.equal(state().dirty, false)
})

test('undo a switch track operation without changing the new labels of other tracks', () => {
  const ports = ['a', 'b', 'c'].map(id => ({ id, label: id }))
  reset([node('sw', 'switch', 0, 0, { switchPorts: ports, switchActive: 'a' })])
  state().updateNodeData('sw', { switchPorts: [ports[0], ports[2]] })
  asTextEdit(() => state().updateNodeData('sw', { switchPorts: [ports[0], { ...ports[2], label: '결제 취소' }] }))
  state().undo()
  assert.deepEqual(find('sw').data.switchPorts.map(p => p.label), ['a', 'b', '결제 취소'])
  state().redo()
  assert.deepEqual(find('sw').data.switchPorts.map(p => p.label), ['a', '결제 취소'])
})

test('imports are separate even if a node ID and type are reused', () => {
  reset([node('a', 'input', 0, 0, {name:'old'})])
  state().importGraph({ nodes:[node('a','input',1,2,{name:'imported'})], edges:[] })
  asTextEdit(() => state().updateNodeData('a', {name:'edited import'}))
  state().undo()
  assert.equal(find('a').data.name,'old')
  state().redo()
  assert.equal(find('a').data.name,'edited import')
})

test('old card sizes get a non-mutating arrange option, ignoring notes, groups and movement', () => {
  const { hasStepOverlap } = load(path.join(__dirname, '../src/canvas/arrangeSteps.ts'))
  reset([node('s','start',80,160), node('a','set',340,160), node('b','http',600,160), node('e','end',860,160),
    node('note','note',0,0), node('group','group',0,0)], [edge('sa','s','a'), edge('ab','a','b'), edge('be','b','e')])
  const original = state().getGraph()
  assert.equal(hasStepOverlap(state().nodes), true)
  assert.equal(hasStepOverlap(state().nodes.map(n => ({...n, dragging:true}))), false)
  assert.deepEqual(state().getGraph(), original)
  state().autoLayout()
  assert.equal(hasStepOverlap(state().nodes), false)
  state().undo()
  assert.deepEqual(state().getGraph(), original)
  assert.equal(hasStepOverlap(state().nodes), true)
})

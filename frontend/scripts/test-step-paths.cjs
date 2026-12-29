const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

// Exercise the same TypeScript modules the canvas uses, including the legacy graph adapter.
const modules = new Map()
function load(file) {
  if (modules.has(file)) return modules.get(file)
  const exports = {}
  modules.set(file, exports)
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  new Function('exports', 'require', outputText)(exports, name =>
    name.startsWith('.') ? load(path.resolve(path.dirname(file), name + '.ts')) : require(name))
  return exports
}
const canvas = name => load(path.resolve(__dirname, '../src/canvas/' + name + '.ts'))
const { toRF, fromRF } = canvas('graphAdapter')
const { defaultPlaces, firstStepSource, insertionPorts, allowedAt } = canvas('stepTargets')
const { arrangeSteps, stepSize, stepBounds } = canvas('arrangeSteps')

test('fit uses measured, offset cards and gives quick-start actions room before the first connection', () => {
  const a = { position: {x: 80, y: 30}, data: {type: 'start'}, measured: {width: 60, height: 85} }
  const b = { position: {x: -55, y: -40}, data: {type: 'http'}, measured: {width: 410, height: 170} }
  assert.deepEqual(stepBounds([a], a), {x: 80, y: 30, width: 60, height: 185})
  assert.deepEqual(stepBounds([a,b]), {x: -55, y: -40, width: 410, height: 170})
  assert.deepEqual(stepBounds([]), {x: 0, y: 0, width: 0, height: 0})
})

const node = (id, type, extra) => ({ id, type, ...extra })
const edge = (from, to, fromPort) => ({ from, to, fromPort })
const start = node('s', 'start')
const end = node('e', 'end')
const notes = [node('memo', 'note', { x: -900, y: -900 }), node('area', 'group', { x: -2000, y: -2000 })]
const targets = ({ nodes, edges }) => defaultPlaces(nodes, edges).map(option => option.target)
const wireIds = graph => targets(graph).map(t => t.edgeId)

test('빈 흐름은 시작 한 개와 선택적인 끝 한 개만 첫 단계로 본다', () => {
  for (const nodes of [[start], [end, ...notes, start]]) {
    const graph = toRF({ nodes, edges: [] })
    assert.equal(firstStepSource(graph.nodes, graph.edges).id, 's')
    assert.deepEqual(targets(graph), [{ kind: 'first', source: 's' }])
  }
  for (const nodes of [[end], [start, node('s2', 'start')], [start, node('draft', 'http'), end]]) {
    const graph = toRF({ nodes, edges: [] })
    assert.equal(firstStepSource(graph.nodes, graph.edges), undefined)
    assert.deepEqual(targets(graph), [])
  }
})

test('저장 순서와 좌표에 관계없이 단일 경로의 끝 직전에 넣고, 선택한 노드나 선을 우선한다', () => {
  const graph = toRF({
    nodes: [end, node('b', 'http', { x: -600 }), ...notes, node('a', 'input', { y: 600 }), start],
    edges: [edge('a', 'b'), edge('b', 'e'), edge('s', 'a')],
  })
  assert.deepEqual(wireIds(graph), ['e-b-out-e'])
  graph.edges[2].selected = true
  assert.deepEqual(wireIds(graph), ['e-s-out-a'])
  graph.edges[2].selected = false
  graph.nodes.find(n => n.id === 'a').selected = true
  assert.deepEqual(wireIds(graph), ['e-a-out-b'])
  graph.nodes.find(n => n.id === 'b').selected = true
  assert.deepEqual(targets(graph), [])
  const tail = toRF({ nodes: [start, node('last', 'wait')], edges: [edge('s', 'last')] })
  assert.deepEqual(targets(tail), [{ kind: 'after', source: 'last', handle: 'out' }])
})

test('IF의 두 갈래가 같은 끝에 합류해도 선과 갈래를 구분한다', () => {
  const graph = toRF({
    nodes: [start, node('check', 'if', { name: '승인 여부' }), end],
    edges: [edge('s', 'check'), edge('check', 'e', 'false'), edge('check', 'e', 'true')],
  })
  const choices = defaultPlaces(graph.nodes, graph.edges)
  assert.deepEqual(choices.map(c => c.target.edgeId), ['e-check-true-e', 'e-check-false-e'])
  assert.match(choices[0].title, /승인 여부.*참.*끝/)
  assert.match(choices[1].title, /승인 여부.*거짓.*끝/)
  graph.nodes.find(n => n.id === 'e').selected = true
  assert.deepEqual(wireIds(graph).sort(), ['e-check-false-e', 'e-check-true-e'])
  assert.deepEqual(insertionPorts('if').map(p => p.id), ['true', 'false'])
  assert.equal(allowedAt('end', choices[0].target), false)
  assert.equal(allowedAt('input', choices[0].target), true)
})

test('사용자 지정 스위치의 빈 경로와 같은 경로의 여러 연결을 모두 고를 수 있다', () => {
  const ports = [{ id: 'qa', label: '시험' }, { id: 'live', label: '실제' }, { id: 'spare' }]
  const sw = node('sw', 'switch', { switchPorts: ports, switchActive: 'live' })
  const graph = toRF({
    nodes: [start, sw, end, node('a', 'set'), node('b', 'tcp')],
    edges: [edge('s', 'sw'), edge('sw', 'e', 'live'), edge('sw', 'a', 'qa'), edge('sw', 'b', 'qa')],
  })
  const options = defaultPlaces(graph.nodes, graph.edges)
  assert.deepEqual(wireIds(graph).slice(0, 3), ['e-sw-qa-a', 'e-sw-qa-b', 'e-sw-live-e'])
  assert.match(options[0].title, /시험/)
  assert.match(options[1].title, /시험/)
  assert.match(options[2].title, /실제/)
  assert.deepEqual(options[3].target, { kind: 'after', source: 'sw', handle: 'spare' })
  assert.equal(allowedAt('end', options[3].target), true)
  assert.deepEqual(insertionPorts(sw).map(p => p.id), ['qa', 'live', 'spare'])
  assert.deepEqual(insertionPorts('switch').map(p => p.id), ['1', '2'])
})

test('끊어진 단계나 순환을 자동으로 연결하지 않고 명시한 선에는 삽입할 수 있다', () => {
  const nodes = [start, node('a', 'set'), node('b', 'http')]
  for (const edges of [
    [edge('s', 'a')], [edge('s', 'missing')], [edge('s', 'a'), edge('a', 'b'), edge('b', 'a')],
  ]) assert.deepEqual(targets(toRF({ nodes, edges })), [])
  const graph = toRF({ nodes: [...nodes, end], edges: [edge('s', 'a'), edge('a', 'e')] })
  assert.deepEqual(targets(graph), [])
  graph.edges[1].selected = true
  assert.deepEqual(wireIds(graph), ['e-a-out-e'])
  for (const annotation of notes) {
    const invalid = toRF({
      nodes: [start, annotation, node('draft', 'input')],
      edges: [edge('s', annotation.id), edge(annotation.id, 'draft')],
    })
    assert.deepEqual(targets(invalid), [])
  }
})

test('끝이 둘이면 자동으로 경로를 고르지 않고 명시적인 선택을 따른다', () => {
  const second = node('e2', 'end')
  for (const edges of [[], [edge('s', 'e')]]) {
    const graph = toRF({ nodes: [start, end, second, ...notes], edges })
    assert.deepEqual(targets(graph), [])
    graph.nodes[0].selected = true
    assert.equal(targets(graph).length, 1)
  }
  const fork = toRF({ nodes: [start, end, second], edges: [edge('s', 'e'), edge('s', 'e2')] })
  assert.deepEqual(wireIds(fork), ['e-s-out-e', 'e-s-out-e2'])
})

test('이전 전체 접기 설정이 있어도 IF와 경로별 스위치의 펼친 높이를 확보한다', () => {
  const tracks = Array.from({ length: 8 }, (_, i) => ({ id: String(i + 1) }))
  const height = (type, collapsed, switchPorts) => stepSize({ data: { type, collapsed, switchPorts } }).height
  assert.equal(height('if', true), height('if', false))
  assert.equal(height('switch', true, tracks), height('switch', false, tracks))
  assert.equal(height('switch', true, []), height('switch', false))
  assert.ok(height('switch', true, tracks) >= tracks.length * 26 + 60)
  assert.ok(height('http', true) < height('http', false))
})

function checkSpacing(nodes) {
  for (const [i, a] of nodes.entries()) {
    assert.ok(Number.isFinite(a.position.x) && Number.isFinite(a.position.y))
    const size = stepSize(a)
    for (const b of nodes.slice(i + 1)) {
      const other = stepSize(b)
      assert.ok(a.position.x + size.width <= b.position.x || b.position.x + other.width <= a.position.x ||
        a.position.y + size.height <= b.position.y || b.position.y + other.height <= a.position.y,
      a.id + ' overlaps ' + b.id)
    }
  }
}

test('가로·세로와 구버전 기본 방향에서 카드 실측값과 가장 긴 합류 경로를 반영한다', () => {
  const graph = toRF({
    nodes: [end, node('long', 'http'), node('gate', 'if'), ...notes, node('short', 'set'),
      node('branch', 'switch'), node('join', 'assert'), start],
    edges: [edge('s', 'gate'), edge('gate', 'branch', 'true'), edge('gate', 'short', 'false'),
      edge('branch', 'long', '1'), edge('branch', 'long', '2'), edge('long', 'join'),
      edge('short', 'join'), edge('join', 'e')],
  })
  for (const [id, width, height] of [['branch', 548, 488], ['short', 394, 165], ['long', 612, 104], ['s', 66, 92]]) {
    graph.nodes.find(n => n.id === id).measured = { width, height }
  }
  const before = structuredClone(graph)
  for (const mode of ['TB', 'LR', undefined]) {
    const main = mode === 'TB' ? 'y' : 'x'
    const length = mode === 'TB' ? 'height' : 'width'
    const placed = arrangeSteps(graph.nodes, graph.edges, mode)
    checkSpacing(placed)
    const byId = id => placed.find(n => n.id === id)
    for (const { source, target } of graph.edges) {
      const a = byId(source)
      assert.ok(a.position[main] + stepSize(a)[length] < byId(target).position[main])
    }
    for (const n of notes) assert.equal(byId(n.id), graph.nodes.find(item => item.id === n.id))
    assert.deepEqual(graph, before)
    const repeated = arrangeSteps(placed, graph.edges, mode)
    assert.ok(repeated.every((n, i) => n === placed[i]), 'second layout should not create an undo entry')
    const saved = fromRF(placed, graph.edges, '테스트')
    assert.deepEqual(saved.nodes.map(n => n.id), graph.nodes.map(n => n.id))
    assert.deepEqual(saved.edges, fromRF(graph.nodes, graph.edges, '테스트').edges)
  }
  assert.deepEqual(arrangeSteps(graph.nodes, graph.edges), arrangeSteps(graph.nodes, graph.edges, 'LR'))
})

test('순환 그래프와 고립된 단계를 함께 정렬해도 모든 카드를 보존한다', () => {
  const cycle = [node('a', 'if'), node('b', 'http'), node('c', 'input')]
  const loop = [edge('a', 'b', 'true'), edge('b', 'c'), edge('c', 'a')]
  for (const graph of [
    toRF({ nodes: cycle, edges: loop }),
    toRF({ nodes: [start, ...cycle, end, node('loose', 'set')], edges: [...loop, edge('s', 'a'), edge('a', 'e', 'false')] }),
  ]) {
    for (const mode of ['TB', 'LR']) {
      const arranged = arrangeSteps(graph.nodes, graph.edges, mode)
      assert.deepEqual(arranged.map(n => n.id), graph.nodes.map(n => n.id))
      checkSpacing(arranged)
    }
  }
})

test('고정 메모가 여러 줄을 가릴 때도 한 번에 빈 곳을 찾고 직선 경로를 보존한다', () => {
  const graph = toRF({
    nodes: [start, node('request', 'http'), end],
    edges: [edge('s', 'request'), edge('request', 'e')],
  })
  const obstacles = toRF({ nodes: [
    node('n1', 'note', { x: 66.5, y: 66.5 }), node('n2', 'note', { x: 340, y: 66 }),
    node('n3', 'note', { x: 66, y: 350 }), node('n4', 'note', { x: 340, y: 350 }),
  ], edges: [] }).nodes
  obstacles[0].measured = { width: 250, height: 250 }
  for (const mode of ['TB', 'LR']) {
    const original = arrangeSteps(graph.nodes, graph.edges, mode)
    const placed = arrangeSteps([...graph.nodes, ...obstacles], graph.edges, mode)
    checkSpacing(placed)
    const shifts = original.map(({ position }, i) => [placed[i].position.x - position.x, placed[i].position.y - position.y])
    assert.notDeepEqual(shifts[0], [0, 0])
    for (const shift of shifts) assert.deepEqual(shift, shifts[0])
    for (const n of obstacles) assert.ok(placed.includes(n))
    const repeated = arrangeSteps(placed, graph.edges, mode)
    assert.ok(repeated.every((n, i) => n === placed[i]))
  }
})

test('여러 갈래가 섞인 구형 저장본에서 같은 좌표의 카드와 긴 경로를 정렬한다', () => {
  const ports = Array.from({ length: 12 }, (_, i) => ({ id: String(i + 1) }))
  const nodes = [start, node('switch', 'switch', { collapsed: true, switchPorts: ports }), end]
  const edges = [edge('s', 'switch')]
  for (const { id } of ports) {
    let prev = 'switch'
    for (let i = 0; i < Number(id); i++) {
      const key = id + '-' + i
      nodes.push(node(key, i % 2 ? 'http' : 'set', { x: 0, y: 0, collapsed: i % 3 === 0 }))
      edges.push(edge(prev, key, i ? 'out' : id))
      prev = key
    }
    edges.push(edge(prev, 'e'))
  }
  const graph = toRF({ nodes: nodes.reverse(), edges: edges.reverse() })
  for (const mode of ['TB', undefined]) {
    const placed = arrangeSteps(graph.nodes, graph.edges, mode)
    checkSpacing(placed)
    const axis = mode === 'TB' ? 'y' : 'x'
    const byId = new Map(placed.map(n => [n.id, n.position[axis]]))
    for (const { source, target } of graph.edges) assert.ok(byId.get(source) < byId.get(target))
  }
})

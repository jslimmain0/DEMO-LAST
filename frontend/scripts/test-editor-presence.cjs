const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const source = fs.readFileSync(require.resolve('../src/lib/presence.ts'), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
})

function setup() {
  const sockets = [], timers = new Map(), messages = [], peers = []
  let id = 0, now = 0
  class Socket {
    static OPEN = 1
    constructor(url) { this.url = url; this.readyState = 1; sockets.push(this) }
    close(code = 1006) { this.readyState = 3; this.onclose({ code }) }
    hello(id) { this.onmessage({ data: JSON.stringify({ t:'hello', id, peers:[] }) }) }
    send() {}
  }
  const imports = {
    './appBase': { appBase: () => '/base' },
    '../components/toast': { toast: message => messages.push(message) },
    '../store/presenceStore': { usePresenceStore: { getState: () => ({ reset() {}, hello: id => peers.push(id) }) } },
  }
  const window = { setTimeout(fn, ms) { timers.set(++id, { fn, ms }); return id } }
  const clear = key => timers.delete(key)
  const tick = ms => {
    assert.equal(timers.size, 1)
    const [key, item] = [...timers.entries()][0]
    assert.equal(item.ms, ms)
    now += ms
    clear(key)
    item.fn()
  }
  const out = {}
  new Function('exports','require','WebSocket','window','clearTimeout','location','Date',outputText)(
    out, name => imports[name], Socket, window, clear, {protocol:'https:', host:'local.test'}, {now:()=>now})
  return {session:out.presence, sockets, timers, tick, messages, peers}
}

test('PC 서버 중계기는 브라우저의 인증 값을 받지 않고 오래된 연결은 새 워크플로에 관여하지 않는다', () => {
  const {session, sockets, timers, peers} = setup()
  session.connect('payment', '결제', () => { throw new Error('PC 앱이 세션을 관리한다') }, true)
  assert.equal(sockets[0].url, 'wss://local.test/base/remote/ws/presence?flowId=payment&name=' + encodeURIComponent('결제'))
  session.connect('cancel', '취소')
  sockets[1].hello('new')
  sockets[0].hello('old')
  sockets[0].close()
  assert.deepEqual(peers,['new'])
  assert.equal(timers.size,0)
  session.close()
  assert.equal(timers.size,0)
})

test('응답 없는 연결은 종료되고 실패가 계속되면 네 번만 재연결한다', () => {
  const {session, sockets, timers, tick, messages} = setup()
  session.connect('payment','demo')
  tick(15000)
  for (const delay of [2000,4000,8000,16000]) {
    tick(delay)
    const current = sockets.at(-1)
    current.hello('temporary')
    current.close()
  }
  assert.equal(sockets.length,5)
  assert.equal(messages.length,1)
  assert.equal(timers.size,0)
})

test('권한 거부와 편집 종료 시 접속을 반복하지 않는다', () => {
  const {session, sockets, timers, messages} = setup()
  session.connect('payment','demo')
  sockets[0].close(1008)
  assert.equal(timers.size,0)
  assert.equal(messages.length,1)
  session.connect('cancel','demo')
  sockets[1].close()
  assert.equal(timers.size,1)
  session.close()
  assert.equal(timers.size,0)
})

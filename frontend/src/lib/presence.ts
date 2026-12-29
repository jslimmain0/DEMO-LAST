import { appBase } from './appBase'
import { toast } from '../components/toast'
import { usePresenceStore, type Peer } from '../store/presenceStore'

/** dev 모드 닉네임 — 브라우저별 1회 생성해 localStorage 에 유지. */
export function devNickname(): string {
  let n = localStorage.getItem('fl:nick')
  if (!n) {
    n = '게스트-' + Math.random().toString(36).slice(2, 6)
    localStorage.setItem('fl:nick', n)
  }
  return n
}

const RETRY_DELAYS = [2000, 4000, 8000, 16000]
const HELLO_TIMEOUT = 15_000
const CURSOR_MS = 50 // 커서 전송 쓰로틀(트레일링 — 마지막 위치는 반드시 전송)

/**
 * presence WebSocket 세션(에디터당 1개 — 모듈 싱글턴).
 * 일시적인 장애만 최대 네 번 재접속한다. 편집 상태는 presenceStore 로만 반영 —
 * editorStore(dirty/undo/selected)는 절대 건드리지 않는다.
 */
class PresenceSession {
  private ws: WebSocket | null = null
  private flowId: string | null = null
  private name = ''
  private tokenFn: (() => string | null) | null = null
  private remote = false
  private retry: number | undefined
  private failures = 0
  private handshake: number | undefined
  private lastSent = 0
  private pending: { x: number | null; y: number | null } | null = null
  private cursorTimer: number | undefined
  private editing: string | null = null   // 현재 편집중 노드 — 재접속 시 재announce
  private graphHandler: ((m: Record<string, unknown>) => void) | null = null // 공동 편집 수신

  connect(flowId: string, name: string, tokenFn?: () => string | null, remote = false) {
    this.close()
    this.flowId = flowId
    this.name = name
    this.tokenFn = tokenFn ?? null
    this.remote = remote
    this.open()
  }

  private open() {
    if (!this.flowId) return
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    const remote = this.remote ? '/remote' : ''
    let url = `${proto}://${location.host}${appBase()}${remote}/ws/presence?flowId=${this.flowId}&name=${encodeURIComponent(this.name)}`
    const token = this.remote ? null : this.tokenFn?.()
    if (token) url += `&token=${encodeURIComponent(token)}`
    const ws = new WebSocket(url)
    this.ws = ws
    let connectedAt: number | undefined
    this.handshake = window.setTimeout(() => {
      if (this.ws === ws) ws.close()
    }, HELLO_TIMEOUT)
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return
      try {
        const msg = JSON.parse(ev.data as string)
        if (msg.t === 'hello') {
          clearTimeout(this.handshake)
          this.handshake = undefined
          connectedAt ??= Date.now()
          if (this.editing) this.send({ t: 'editing', nodeId: this.editing })
        }
        this.dispatch(msg)
      } catch { /* 프레임 파싱 실패 무시 */ }
    }
    ws.onclose = (event) => {
      // 이전 워크플로의 늦은 콜백은 새 세션에 영향을 주지 않는다.
      if (this.ws !== ws) return
      clearTimeout(this.handshake)
      this.handshake = undefined
      usePresenceStore.getState().reset()
      this.ws = null
      // 연결 직후 끊기는 경우에도 반복 횟수를 제한한다.
      if (connectedAt !== undefined && Date.now() - connectedAt > 30_000) this.failures = 0
      if (event.code === 1008 || this.failures >= RETRY_DELAYS.length) {
        toast('공동 편집 연결이 끊겼습니다. 다시 연결하려면 워크플로를 다시 여세요.', 'error')
        return
      }
      this.retry = window.setTimeout(() => this.open(), RETRY_DELAYS[this.failures++])
    }
  }

  private dispatch(m: { t: string } & Record<string, unknown>) {
    const st = usePresenceStore.getState()
    switch (m.t) {
      case 'hello': st.hello(m.id as string, m.peers as Peer[]); break
      case 'join': st.join(m.peer as Peer); break
      case 'leave': st.leave(m.id as string); break
      case 'cursor': st.cursor(m.id as string, m.x as number | null, m.y as number | null); break
      case 'editing': st.editing(m.id as string, m.nodeId as string | null); break
      case 'saved': toast(`${m.name} 님이 이 워크플로를 저장했습니다`); break
      case 'graph': this.graphHandler?.(m); break // 공동 편집 — 원격 그래프 스냅샷을 collab 브리지로
    }
  }

  private send(o: object) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(o))
  }

  /** 50ms 트레일링 쓰로틀 — 조용해지면 마지막 좌표가 반드시 나간다. */
  sendCursor(x: number, y: number) {
    this.pending = { x, y }
    const now = Date.now()
    if (now - this.lastSent >= CURSOR_MS) this.flushCursor()
    else if (this.cursorTimer === undefined) {
      this.cursorTimer = window.setTimeout(() => this.flushCursor(), CURSOR_MS - (now - this.lastSent))
    }
  }

  hideCursor() {
    this.pending = { x: null, y: null }
    this.flushCursor()
  }

  private flushCursor() {
    if (this.cursorTimer !== undefined) { clearTimeout(this.cursorTimer); this.cursorTimer = undefined }
    if (!this.pending) return
    this.lastSent = Date.now()
    this.send({ t: 'cursor', ...this.pending })
    this.pending = null
  }

  sendEditing(nodeId: string | null) { this.editing = nodeId; this.send({ t: 'editing', nodeId }) }
  sendSaved() { this.send({ t: 'saved' }) }

  /** 공동 편집 — 그래프 스냅샷 송신 + 원격 수신 핸들러 등록(collab 브리지가 사용). */
  sendGraph(payload: { nodes: unknown[]; edges: unknown[]; layoutDirection?: 'TB' | 'LR' }) { this.send({ t: 'graph', ...payload }) }
  onGraph(fn: ((m: Record<string, unknown>) => void) | null) { this.graphHandler = fn }

  close() {
    clearTimeout(this.handshake)
    this.handshake = undefined
    this.failures = 0
    if (this.retry !== undefined) { clearTimeout(this.retry); this.retry = undefined }
    if (this.cursorTimer !== undefined) { clearTimeout(this.cursorTimer); this.cursorTimer = undefined }
    const ws = this.ws
    this.ws = null // onclose 의 재접속·reset 분기 차단
    ws?.close()
    usePresenceStore.getState().reset()
    this.flowId = null
    this.pending = null
    this.editing = null
  }
}

export const presence = new PresenceSession()

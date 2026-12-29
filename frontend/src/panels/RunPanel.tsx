import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ExecutionDetail, TcpTransferStep } from '../api/types'
import { StatusBadge } from '../components/StatusBadge'
import { MethodTag } from '../components/MethodTag'
import { LogBlock, methodOf, outputText } from '../components/NodeExecutionLog'
import { TcpTransferSteps } from '../components/TcpTransferSteps'
import { duration } from '../lib/format'
import { AgentBadge } from '../components/AgentSettings'
import { AppIcon } from '../components/AppIcon'
import { toast } from '../components/toast'

function storedTcpSteps(value: unknown): TcpTransferStep[] {
  try {
    const output = typeof value === 'string' ? JSON.parse(value) : value
    const steps = output?._tcpTransport?.steps
    return Array.isArray(steps) ? steps : []
  } catch { return [] }
}

/** wait(콜백 대기) 진행 상태 — Editor 실행 루프가 채운다. */
export interface WaitStatus {
  nodeId: string
  nodeName?: string
  receiveUrl?: string | null
  deadline: number // epoch ms — 카운트다운 표시용
}

export function RunPanel({
  execution,
  summary,
  running,
  waitStatus = null,
  onStop,
  onClose,
  onRetry,
  onNodeSelect,
  requestError,
  errorPhase,
  height = 260,
}: {
  execution: ExecutionDetail | null
  summary?: ReactNode
  running: boolean
  waitStatus?: WaitStatus | null
  onStop?: () => void
  onClose: () => void
  onRetry?: () => void
  onNodeSelect?: (nodeId: string) => void
  requestError?: string
  errorPhase?: 'preparing' | 'tracking'
  height?: number
}) {
  const [openId, setOpenId] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | 'ok' | 'fail' | 'skip'>('all')
  const matchFilter = (s: string) => filter === 'all'
    || (filter === 'ok' && s === 'SUCCEEDED') || (filter === 'fail' && s === 'FAILED') || (filter === 'skip' && s === 'SKIPPED')
  const visibleNodes = (execution?.nodes ?? []).filter((nd) => matchFilter(nd.status))

  useEffect(() => { setFilter('all'); setOpenId(null) }, [execution?.id])

  // 실패 시 첫 실패 노드를 자동으로 펼쳐 실패 지점을 바로 보여준다(긴 그래프에서 손으로 찾을 필요 없이)
  useEffect(() => {
    if (execution?.status === 'FAILED') {
      const failed = execution.nodes.find((n) => n.status === 'FAILED')
      if (failed) setOpenId(failed.id)
    }
    // 실행 id/상태가 바뀔 때만 — nodes 변경마다 재실행 불필요
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [execution?.id, execution?.status])

  // 실행 로그 전체를 텍스트로 내보내기(다운로드) — 오류 리포트·회귀 비교용
  const exportLog = () => {
    if (!execution) return
    const lines = [`# 실행 ${execution.id} · ${execution.status}${execution.error ? ` · ${execution.error}` : ''}`]
    for (const nd of execution.nodes) {
      lines.push(`\n## [${nd.status}] ${nd.nodeName || nd.nodeId}${nd.executionAgent && !['set', 'if', 'assert', 'switch'].includes(nd.nodeType ?? '') ? ` · ${nd.executionAgent === 'local' ? '내 PC' : '서버'} 에이전트` : ''}${nd.httpStatus != null ? ` · HTTP ${nd.httpStatus}` : ''}${nd.durationMs != null ? ` · ${nd.durationMs}ms` : ''}`)
      if (nd.requestText) lines.push(`요청:\n${nd.requestText}`)
      if (nd.responseText) lines.push(`응답:\n${nd.responseText}`)
      const output = outputText(nd)
      if (output != null) lines.push(`출력:\n${output}`)
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `run-${execution.id.slice(0, 8)}.txt`; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <section
      aria-label="실행 로그"
      style={{
        height,
        flexShrink: 0,
        background: 'var(--fl-surface)',
        color: 'var(--fl-text)',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <header className="fl-run-panel-header">
        <strong style={{ fontSize: 13, color: 'var(--fl-text)' }}>실행 결과</strong>
        {execution && <StatusBadge status={execution.status} />}
        {!running && onRetry && <button onClick={onRetry} className="fl-run-panel-action"><AppIcon name="play" size={13} /> 다시 실행</button>}
        <button onClick={onClose} aria-label="로그 닫기" className="fl-run-panel-close">×</button>
        <div className="fl-run-panel-tools">
        {running && onStop && (
          <button onClick={onStop} title="실행 중단" style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 10px', border: '1px solid var(--fl-fail)', borderRadius: 'var(--fl-radius-pill)', background: 'transparent', color: 'var(--fl-fail)', cursor: 'pointer', fontSize: 12, fontWeight: 700 }}>
            ⏹ 중단
          </button>
        )}
        {execution && execution.nodes.length > 0 && (
          <div className="fl-run-panel-filters" role="group" aria-label="실행 결과 필터">
            {([['all', '전체'], ['ok', '성공'], ['fail', '실패'], ['skip', '건너뜀']] as const).map(([k, lbl]) => (
              <button key={k} onClick={() => setFilter(k)} aria-pressed={filter === k} style={{ padding: '3px 8px', fontSize: 12, border: '1px solid var(--fl-border)', borderRadius: 6, cursor: 'pointer', background: filter === k ? 'var(--fl-action-primary-bg)' : 'transparent', color: filter === k ? 'var(--fl-action-primary-ink)' : 'var(--fl-text-muted)' }}>{lbl}</button>
            ))}
            <button onClick={exportLog} title="실행 로그 전체 내보내기(.txt)" style={{ padding: '3px 8px', fontSize: 12, border: '1px solid var(--fl-border)', borderRadius: 6, cursor: 'pointer', background: 'transparent', color: 'var(--fl-text-muted)' }}>⬇ 내보내기</button>
          </div>
        )}
        </div>
      </header>

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        {summary && execution?.status === 'SUCCEEDED' && !running && !requestError && filter === 'all' &&
          <div className="fl-run-values" aria-live="polite">{summary}</div>}
        {requestError && <div role="alert" className="fl-run-panel-error"><strong>{errorPhase === 'preparing' ? '실행을 준비하지 못했습니다.' : '실행 상태를 확인해야 합니다.'}</strong><span>{requestError}</span>{errorPhase === 'tracking' && <span>요청이 처리됐을 수 있습니다. 실행 이력에서 상태를 확인하세요.</span>}</div>}
        {execution?.error && <div role="alert" className="fl-run-panel-error"><strong>실행 실패</strong><span>{execution.error}</span><span>실패한 노드의 요청·응답을 확인하고 노드 설정에서 수정하세요.</span></div>}
        {(running || execution?.pendingAgent) && (
          waitStatus ? (
            <WaitBanner key={`${execution?.id}:${waitStatus.nodeId}:${waitStatus.receiveUrl}`} status={waitStatus} />
          ) : (
            <div role="status" aria-live="polite" style={{ padding: 16, color: 'var(--fl-text-muted)', fontSize: 13 }}>
              {execution?.pendingAgent
                ? execution.pendingAgent.status === 'UNKNOWN'
                  ? `결과 확인 필요 — ${execution.pendingAgent.nodeName || execution.pendingAgent.nodeId}. 요청이 처리됐을 수 있어 자동으로 재실행하지 않습니다. ${execution.pendingAgent.error ?? ''}`
                  : `${execution.pendingAgent.agent === 'local' ? '내 PC' : '서버'} 에이전트 ${execution.pendingAgent.status === 'PENDING' ? '연결·작업 대기' : '작업 처리 중'} — ${execution.pendingAgent.nodeName || execution.pendingAgent.nodeId}`
                : execution?.pendingInput
                ? `입력 대기 중 · ${execution.pendingInput.nodeName || execution.pendingInput.nodeId}`
                : execution?.pendingForm
                ? '팝업을 열고 폼을 제출하는 중…'
                : execution?.pendingClient
                  ? `브라우저(클라이언트)에서 직접 호출 중… — ${execution.pendingClient.method} ${execution.pendingClient.url}`
                  : !execution ? '실행 준비 중… 환경 확인과 현재 변경 저장을 마치면 시작합니다.' : '실행 중… (완료되면 결과가 표시됩니다)'}
              {execution?.pendingAgent?.status === 'UNKNOWN' && execution.pendingAgent.diagnostics && (
                <div style={{ display: 'grid', gap: 10, marginTop: 12, color: 'var(--fl-text)', minWidth: 0 }}>
                  <span style={{ fontSize: 12, color: 'var(--fl-text-muted)' }}>이미 받은 응답은 보존했습니다. 아래 내용만으로 전체 처리가 완료됐다고 판단할 수 없습니다.</span>
                  <TcpTransferSteps steps={execution.pendingAgent.diagnostics._tcpTransport.steps} />
                  <LogBlock title="이미 받은 응답" text={JSON.stringify(execution.pendingAgent.diagnostics.responseFields, null, 2)} />
                </div>
              )}
            </div>
          )
        )}
        {!running && !execution && !requestError && (
          <div style={{ padding: 16, color: 'var(--fl-text-muted)', fontSize: 13 }}>아직 실행하지 않았습니다. ▶ 실행을 눌러보세요.</div>
        )}
        {execution && execution.nodes.length > 0 && visibleNodes.length === 0 && (
          <div style={{ padding: 16, color: 'var(--fl-text-muted)', fontSize: 13 }}>이 필터에 해당하는 노드가 없습니다. <button className="fl-run-panel-action" onClick={() => setFilter('all')}>전체 결과 보기</button></div>
        )}
        {execution && visibleNodes.map((nd) => {
          const open = openId === nd.id
          return (
            <div key={nd.id} style={{ borderBottom: '1px solid var(--fl-border)' }}>
              <div className="fl-run-node-row"><button
                onClick={() => setOpenId(open ? null : nd.id)}
                aria-expanded={open}
                className="fl-run-node-summary"
              >
                <span style={{ width: 18, color: 'var(--fl-text-muted)', fontFamily: 'var(--fl-font-mono)', fontVariantNumeric: 'tabular-nums', fontSize: 11 }}>{nd.seq}</span>
                <StatusBadge status={nd.status} />
                {nd.nodeType === 'http' && nd.httpStatus != null && methodOf(nd.requestText) && <MethodTag method={methodOf(nd.requestText)!} />}
                <span className="fl-run-node-name" style={{ fontSize: 13, fontWeight: 500 }}>{nd.nodeName || nd.nodeId}</span>
                {nd.executionAgent && !['set', 'if', 'assert', 'switch'].includes(nd.nodeType ?? '') && <AgentBadge agent={nd.executionAgent} />}
                <span className="fl-run-node-metrics" style={{ marginLeft: 'auto', display: 'flex', gap: 12, color: 'var(--fl-text-muted)', fontSize: 12, fontFamily: 'var(--fl-font-mono)', fontVariantNumeric: 'tabular-nums' }}>
                  {nd.httpStatus != null && <span>{nd.httpStatus}</span>}
                  {nd.durationMs != null && <span>{duration(nd.durationMs)}</span>}
                  <span aria-hidden><AppIcon name={open ? 'chevronDown' : 'chevronRight'} size={13} style={{ color: 'var(--fl-text-muted)', verticalAlign: '-2px' }} /></span>
                </span>
              </button>{onNodeSelect && <button className="fl-run-panel-action fl-run-node-edit" onClick={() => onNodeSelect(nd.nodeId)} aria-label={`${nd.nodeName || nd.nodeId} 노드 설정 열기`}>노드 설정</button>}</div>
              {open && (
                <div style={{ padding: '4px 14px 14px 42px', display: 'grid', gap: 10 }}>
                  <TcpTransferSteps steps={storedTcpSteps(nd.output ?? nd.outputJson)} />
                  <LogBlock title="요청" text={nd.requestText} />
                  <LogBlock title="응답" text={nd.responseText} />
                  <LogBlock title="출력" text={outputText(nd)} />
                </div>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** 콜백 대기 배너 — 기한 표시 + 수신 URL 복사 + 테스트 콜백. */
function WaitBanner({ status }: { status: WaitStatus }) {
  const [now, setNow] = useState(() => Date.now())
  const [testBody, setTestBody] = useState('{ "resultCode": "0000", "tid": "TEST-1" }')
  const [testState, setTestState] = useState<'idle' | 'sending' | 'ok' | 'err'>('idle')
  const [testError, setTestError] = useState<string | null>(null)
  const active = useRef(true)
  const request = useRef<AbortController | null>(null)
  useEffect(() => {
    active.current = true
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => { active.current = false; clearInterval(t); request.current?.abort() }
  }, [])
  const remain = Math.max(0, Math.ceil((status.deadline - now) / 1000))

  // 테스트 콜백 — 외부 시스템 없이 수신 URL 로 샘플 콜백을 직접 쏴 대기 노드를 진행시킨다.
  // 수신 URL 에서 경로(/relay/…)만 뽑아 동일 오리진으로 POST(vite 프록시·단일 jar 양쪽 동작).
  const sendTest = async () => {
    if (!status.receiveUrl || request.current || testState === 'ok' || Date.now() >= status.deadline) return
    const controller = new AbortController()
    request.current = controller
    let path = status.receiveUrl
    try { path = new URL(status.receiveUrl).pathname + (new URL(status.receiveUrl).search || '') } catch { /* 상대경로면 그대로 */ }
    setTestState('sending'); setTestError(null)
    try {
      const isJson = testBody.trim().startsWith('{') || testBody.trim().startsWith('[')
      const res = await fetch(/^https?:\/\//.test(status.receiveUrl) ? status.receiveUrl : path, {
        method: 'POST',
        headers: { 'Content-Type': isJson ? 'application/json' : 'application/x-www-form-urlencoded' },
        body: testBody,
        signal: controller.signal,
      })
      if (!active.current) return
      if (!res.ok) throw new Error(`테스트 콜백을 받지 못했습니다 (HTTP ${res.status}). 수신 URL과 대기 상태를 확인하세요.`)
      setTestState('ok')
    } catch (error) {
      if (!active.current) return
      setTestState('err')
      setTestError(error instanceof Error && error.message.startsWith('테스트 콜백') ? error.message : '테스트 콜백의 전송 결과를 확인하지 못했습니다. 실행 상태를 확인한 뒤 다시 보내세요.')
    } finally { if (request.current === controller) request.current = null }
  }
  const copyUrl = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable')
      await navigator.clipboard.writeText(status.receiveUrl ?? '')
      if (active.current) toast('콜백 수신 URL을 복사했습니다.', 'ok')
    } catch { if (active.current) toast('복사하지 못했습니다. 수신 URL을 직접 선택해서 복사하세요.', 'error') }
  }

  return (
    <div style={{ padding: '14px 16px', display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, fontSize: 13, color: 'var(--fl-waiting)', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
        <span className="fl-wait-dot" aria-hidden />
        {status.nodeName || status.nodeId} — {remain > 0 ? `대기 중 (${remain}초 남음)` : '대기 기한 종료 · 실행 상태 확인 중'}
      </div>
      {status.receiveUrl && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: 'var(--fl-text-muted)' }}>콜백 수신 URL</span>
            <input
              readOnly
              aria-label="콜백 수신 URL"
              value={status.receiveUrl}
              onFocus={(e) => e.currentTarget.select()}
              style={{ flex: 1, minWidth: 0, padding: '5px 8px', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', background: 'var(--fl-surface-2)', color: 'var(--fl-text)', fontFamily: 'var(--fl-font-mono)', fontSize: 12 }}
            />
            <button
              onClick={() => void copyUrl()}
              title="수신 URL 복사"
              aria-label="콜백 수신 URL 복사"
              style={{ flexShrink: 0, width: 28, height: 28, border: '1px solid var(--fl-border)', borderRadius: 6, background: 'var(--fl-surface)', color: 'var(--fl-primary)', cursor: 'pointer' }}
            >⧉</button>
          </div>
          {/* 테스트 콜백 — 외부 게이트웨이 없이 이 대기를 진행시켜 흐름을 검증 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span title="JSON 또는 a=1&b=2 형식. 콜백 본문의 키가 이 노드 출력이 됩니다." style={{ fontSize: 12, color: 'var(--fl-text-muted)', flexShrink: 0 }}>테스트 콜백:</span>
            <input
              aria-label="테스트 콜백 본문"
              disabled={testState === 'sending'}
              value={testBody}
              onChange={(e) => { setTestBody(e.target.value); if (testState !== 'sending') { setTestState('idle'); setTestError(null) } }}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void sendTest() } }}
              placeholder='{ "resultCode": "0000" } 또는 a=1&b=2'
              style={{ flex: 1, minWidth: 0, padding: '5px 8px', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', background: 'var(--fl-surface)', color: 'var(--fl-text)', fontFamily: 'var(--fl-font-mono)', fontSize: 12 }}
            />
            <button
              onClick={sendTest}
              disabled={testState === 'sending' || testState === 'ok' || remain === 0}
              title="이 대기 노드에 샘플 콜백을 보내 진행시킵니다(외부 시스템 불필요)."
              style={{ flexShrink: 0, padding: '5px 10px', border: '1px solid var(--fl-primary)', borderRadius: 6, background: testState === 'ok' ? 'var(--fl-ok)' : 'transparent', color: testState === 'ok' ? '#fff' : 'var(--fl-primary)', cursor: 'pointer', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}
            >{testState === 'sending' ? '보내는 중…' : testState === 'ok' ? '✓ 전달 완료' : testState === 'err' ? '다시 보내기' : '보내기'}</button>
          </div>
          {testError && <div role="alert" style={{ fontSize: 12, lineHeight: 1.6, color: 'var(--fl-fail)', overflowWrap: 'anywhere' }}>{testError}</div>}
        </>
      )}
    </div>
  )
}




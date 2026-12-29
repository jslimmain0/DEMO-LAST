import { useEffect, useState, type ReactNode } from 'react'
import type { ExecutionDetail, PendingInputRequest } from '../api/types'
import { AppIcon } from '../components/AppIcon'
import { NodeInputForm } from '../components/NodeInputForm'
import { completedInputs, type inputSteps } from './inputSteps'
import './input-pages.css'

export function StepHeading({ number, total, title, message, aside }: {
  number: number
  total?: number
  title: string
  message?: string | null
  aside?: ReactNode
}) {
  return <>
    <div className="ip-heading">
      <span className="ip-position">{number}단계{total && total > 1 ? ' / ' + total : ''}</span>
      {total && total > 1 && <span className="ip-progress" aria-hidden>
        <i style={{ width: Math.min(100, 100 * number / total) + '%' }}/>
      </span>}
      {aside}
    </div>
    <h1>{title}</h1>
    {message && <p className="wk-muted ip-message">{message}</p>}
  </>
}

function Deadline({ until, expire }: { until: number; expire: (deadline: number) => void }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const id = window.setInterval(() => {
      const time = Date.now()
      setNow(time)
      if (time >= until) { window.clearInterval(id); expire(until) }
    }, 1000)
    return () => window.clearInterval(id)
  }, [until, expire])
  const left = Math.max(0, Math.ceil((until - now) / 1000))
  const digits = (s: number) => String(s).padStart(2, '0')
  return <span role="timer" className="ip-deadline" data-urgent={left <= 30} aria-label="남은 입력 시간">
    <AppIcon name="clock" size={14}/>{left ? digits(Math.floor(left / 60)) + ':' + digits(left % 60) : '시간 종료'}
  </span>
}

interface Props {
  input: PendingInputRequest
  execution: ExecutionDetail
  pages: ReturnType<typeof inputSteps>
  startFields: boolean
  busy?: boolean
  onConfirm: (values: Record<string, unknown>) => void
  onCancel: () => void
}

/** 제작실과 이전 공유 링크가 동일한 서버 요청을 표시한다. 완료/건너뜀 상태는 실행 기록에서만 가져온다. */
export function InputStage({ input, execution, pages, startFields, busy, onConfirm, onCancel }: Props) {
  const count = completedInputs(execution, pages.steps).length
  const number = count + 1 + Number(startFields)
  const total = pages.branching ? undefined : pages.steps.length + Number(startFields)
  const [fallback] = useState(() => Date.now() + 300_000)
  const deadline = Date.parse(execution.waitDeadline ?? '')
  const until = Number.isFinite(deadline) ? deadline : fallback
  const [expired, setExpired] = useState<number>()
  const last = pages.steps.at(-1)?.node.id === input.nodeId
  return <article className="wk-card ip-stage" aria-label="현재 입력 단계">
    <StepHeading number={number} total={total && total >= number ? total : undefined}
      title={input.nodeName || '사용자 입력'} message={input.message === '값을 입력하세요' ? undefined : input.message}
      aside={<Deadline key={until} until={until} expire={setExpired}/>}/>
    <NodeInputForm key={input.nodeId} input={input} disabled={busy || expired === until || Date.now() >= until} autoFocus
      onConfirm={values => { if (Date.now() < until) onConfirm(values) }}
      onCancel={onCancel} submit={last ? '확인' : '다음'}/>
  </article>
}

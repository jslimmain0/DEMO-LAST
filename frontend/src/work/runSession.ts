import type { ExecutionDetail, LastExecution } from '../api/types'

/** 같은 탭에서 실제로 입력을 기다렸던 실행만 표시한다. 다른 사람의 대기나 일반 콜백은 포함하지 않는다. */
export type PausedInput = { id: string; until: number }
export const pausedInputKey = (account: string, flowId: string) => ['input-in-progress', account, flowId] as const
export function pausedInput(detail: ExecutionDetail, now = Date.now()): PausedInput | null {
  if (!detail.pendingInput || detail.status !== 'WAITING') return null
  const deadline = Date.parse(detail.waitDeadline ?? '')
  return { id: detail.id, until: Number.isFinite(deadline) ? deadline : now + 300000 }
}
export function continueInput(saved: PausedInput | undefined, latest: LastExecution | undefined, now = Date.now()) {
  if (!saved || saved.until <= now) return
  if (latest?.id === saved.id && !['RUNNING','WAITING','PENDING'].includes(latest.status)) return
  return saved.id
}

/** Only a run just started from this tab may drive browser side effects automatically.
 * A bookmarked URL or a restored tab must show the existing manual result controls. */
export function browserStartKey(account: string, flowId: string, id: string) {
  return ['browser-start', account, flowId, id] as const
}
export function claimBrowserStart(
  client: Pick<import('@tanstack/react-query').QueryClient, 'getQueryData' | 'removeQueries'>,
  account: string, flowId: string, id: string, now = Date.now(),
) {
  const key = browserStartKey(account, flowId, id)
  const stamp = client.getQueryData<number>(key)
  if (stamp === undefined) return false
  client.removeQueries({queryKey:key, exact:true})
  return stamp <= now && now - stamp < 60_000
}

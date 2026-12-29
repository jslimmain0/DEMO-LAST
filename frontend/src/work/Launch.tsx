import { schemeIssue, usesApp } from './appScheme'
import { inputIssue } from '../lib/choiceFields'
import { addressPrompt, missingRequiredHttpAddress } from '../lib/httpAddress'
import { reachableNodes } from '../lib/reachable'
import { useCatalogNavigation } from '../lib/useCatalogNavigation'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate } from 'react-router-dom'
import type { FlowDetail, FlowSummary, RunRequest, WorkScreen } from '../api/types'
import { useWorkspace } from '../app/WorkspaceContext'
import { ExecutionPlanDialog } from '../components/ExecutionPlanDialog'
import { RunEnvironmentPrompt } from '../components/RunEnvironmentPrompt'
import { Modal } from '../components/Modal'
import { useEnvironment } from '../lib/environments'
import { needsEnvironment } from '../lib/runEnvironment'
import { useAgentEnvironmentBindings } from '../lib/useAgentEnvironmentBindings'
import { apiErrorMessage } from '../lib/apiError'
import { at, screenOf } from './model'
import { initialPage } from './pageDraft'
import { inputSteps, submitFirst, type FirstAnswer } from './inputSteps'
import { RunFieldsDialog } from './RunFieldsDialog'
import { browserStartKey } from './runSession'
import { runDefaults } from './taskValues'

type Selection = { first?: FirstAnswer; identity: string; source: ReturnType<typeof useEnvironment>; name: string | null }
type Launch = Selection & (
  | { stage: 'loading'; id: string }
  | { stage: 'fields'; flow: FlowDetail; screen: WorkScreen; input: Record<string, unknown> }
  | { stage: 'prepare' | 'choose' | 'plan' | 'running'; flow: FlowDetail; input: Record<string, unknown> }
)
type LaunchProblem = {
  text: string
  unknown?: boolean
  address?: { identity: string; flowId: string; nodeId: string }
}

export function useLaunch(
  onStarted?: (flowId: string, executionId: string, browserStep: boolean) => void,
  openInput?: (flowId: string, executionId?: string) => void,
) {
  const { current, scopeKey, remoteKey, api, resourceIdentity, connected } = useWorkspace()
  const env = useEnvironment()
  const bindings = useAgentEnvironmentBindings()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const catalog = useCatalogNavigation('flows')
  const location = useLocation()
  const identity = JSON.stringify([scopeKey, location.key, remoteKey, resourceIdentity])
  const [request, setRequest] = useState<Launch>()
  const [problem, setProblem] = useState<LaunchProblem>()
  const address = problem?.address
  const live = useRef<Launch | undefined>(undefined)
  const opener = useRef<HTMLElement | null>(null)
  const transition = (next?: Launch) => {
    live.current = next
    setRequest(next)
  }
  const pending = request?.stage === 'loading' ? request.id : request?.flow.id ?? ''
  const valid = request && request.identity === identity && request.source === env &&
    request.name === env.activeEnvName() && current.myRole !== 'VIEWER'
  useLayoutEffect(() => () => { live.current = undefined }, [location.key, scopeKey])
  useLayoutEffect(() => {
    if (address && (address.identity !== identity || current.myRole === 'VIEWER')) setProblem(undefined)
    if (!request) { live.current = undefined; return }
    if (!live.current) { setRequest(undefined); return }
    // 로그인 후에는 열린 선택 목록만 유지한다. 준비 중인 실행은 새 계정에 넘기지 않는다.
    if (request.stage === 'choose' && current.myRole !== 'VIEWER' &&
        (request.identity === identity || current.origin === 'local')) {
      if (request.identity !== identity) transition({ ...request, identity })
    } else if (request.stage === 'running' && request.identity !== identity) {
      transition()
      setProblem({text:'실행 요청 후 서버 연결이 변경되었습니다.', unknown:true})
    } else if (!valid && request.stage !== 'running') {
      transition()
      setProblem({text:'연결 또는 실행 환경이 변경되었습니다. 다시 실행하세요.'})
    }
  }, [request, identity, valid, current.origin, current.myRole, address])

  useEffect(() => {
    if (request || problem) return
    if (opener.current?.isConnected) opener.current.focus({ preventScroll: true })
    opener.current = null
  }, [request, problem])

  useEffect(() => {
    if (request?.stage !== 'loading' && request?.stage !== 'prepare') return
    const timer = window.setTimeout(() => {
      if (live.current !== request) return
      transition()
      setProblem({text:'실행 준비 시간이 지났습니다. 연결과 환경을 확인하고 다시 시도하세요.'})
    }, 15_000)
    return () => clearTimeout(timer)
  }, [request])

  const check = request?.stage === 'prepare' && valid ? request : undefined
  const offline = check?.source.origin === 'server' && connected === false
  const waiting = !offline && !check?.name && !bindings.ready && !bindings.error
  const removed = check?.name && check.source.getLoadStatus() === 'ready' && !Object.hasOwn(check.source.getEnvStore().envs, check.name)
  const choose = removed || offline || (check && !check.name && !waiting && needsEnvironment(check.flow.graph, current, bindings.bindings))
  useEffect(() => {
    if (!check || live.current !== check || waiting) return
    if (choose) {
      transition({ ...check, stage: 'choose' })
      return
    }
    let cancelled = false
    void check.source.prepareForRun(check.name).then(() => {
      if (!cancelled && live.current === check) transition({ ...check, stage: 'plan' })
    }).catch(error => {
      if (cancelled || live.current !== check) return
      transition()
      setProblem({text:apiErrorMessage(error)})
    })
    return () => { cancelled = true }
  }, [check, waiting, choose])

  const start = async (task: Pick<FlowSummary, 'id' | 'currentVersion'>, provided?:FlowDetail, input:Record<string,unknown> = {}, first?: FirstAnswer) => {
    if (live.current != null) return
    opener.current = globalThis.document?.activeElement as HTMLElement | null
    const loading = { stage: 'loading' as const, id: task.id, identity, source: env, name: env.activeEnvName() }
    const stillLoading = () => live.current === loading
    transition(loading)
    setProblem(undefined)
    try {
      const flow = provided ?? await api.flowsApi.get(task.id)
      if (!stillLoading()) return
      if ((flow.workspaceId ?? 'public') !== current.id || flow.myRole === 'VIEWER') throw new Error('현재 공간에서 실행할 수 없습니다.')
      if (!provided && flow.currentVersion !== task.currentVersion) {
        void qc.invalidateQueries({queryKey:['flows',current.id]})
        throw new Error('워크플로가 변경됐습니다. 최신 버전을 확인하고 다시 실행하세요.')
      }
      const missing = missingRequiredHttpAddress(flow.graph)
      if (missing) {
        transition()
        const label = typeof missing.name === 'string' && missing.name.trim() || 'API 호출'
        const action = addressPrompt(missing)
        setProblem({
          text: '‘' + label + '’ 단계 · ' + action,
          address: { identity, flowId: flow.id, nodeId: missing.id },
        })
        return
      }
      const nodes = reachableNodes(flow.graph)
      const problem = nodes.map(schemeIssue).find(Boolean)
      if (problem) throw new Error(problem)
      const issue = inputIssue(nodes)
      if (issue) throw new Error(issue.message)
      if (!provided) {
        if (!nodes.some(n => !['start','end','note','group'].includes(n.type))) {
          throw new Error('시작 노드에 실행할 노드를 연결하세요.')
        }
        const screen = initialPage(flow.graph, flow.name)
        // 첫 질문이 정해져 있으면 입력을 받기 전에 실행 기록이나 대기 시간을 만들지 않는다.
        if (openInput && !screen.fields.length && inputSteps(flow.graph).direct) {
          transition()
          openInput(flow.id)
          return
        }
        if (screen.fields.length) {
          const saved = await api.runInputApi.get(flow.id)
          if (!stillLoading()) return
          const defaults = runDefaults(screen.fields, saved.vars ?? {})
          if (defaults.needsInput) {
            transition({ ...loading, stage: 'fields', flow, screen, input: defaults.values })
            return
          }
          input = defaults.values
        }
      } else screenOf(flow.graph)
      transition({ ...loading, stage: 'prepare', flow, input, first })
    } catch (error) {
      if (!stillLoading()) return
      transition()
      setProblem({text:apiErrorMessage(error)})
    }
  }
  const plan = request?.stage === 'plan' && valid ? request : undefined
  const submit = async (agentDependencies:RunRequest['agentDependencies'],agentEnvironments:Record<string,string>) => {
    if (!plan || live.current !== plan) return
    const { flow, input } = plan
    if (plan.source !== env || plan.name !== env.activeEnvName()) {
      transition()
      setProblem({text:'실행 환경이 변경되었습니다. 확인 후 다시 실행하세요.'})
      return
    }
    const running = { ...plan, stage: 'running' as const }
    transition(running)
    const origin=env.activeEnvSource() ?? current.origin
    try {
      const started = await api.runsApi.run(flow.id,{
        input, versionNo:flow.currentVersion, agentDependencies, agentEnvironments,
        resourceWorkspaceId:'public', resourceIdentity, envName:plan.name, envSource:origin,
        ...(origin === 'local' ? {env:env.activeEnvVars()} : {}),
      })
      if (live.current !== running) return
      const result = plan.first && started.flowId === flow.id
        ? await submitFirst(started, plan.first, () => live.current === running && plan.name === plan.source.activeEnvName(), api.runsApi)
        : started
      if (live.current !== running) return
      qc.setQueryData(['work-record',current.id,result.id], result)
      qc.setQueryData(['work-flow',flow.id],flow)
      qc.setQueryData(['work-origin',result.id], {origin:current.origin, name:plan.name, source:origin})
      void qc.invalidateQueries({queryKey:['executions']})
      const browserStep = reachableNodes(flow.graph).some(n => n.type === 'form' || n.formAction || n.reqMode === 'client')
      if ((openInput || onStarted) && browserStep) {
        qc.setQueryData(browserStartKey(remoteKey, flow.id, result.id), Date.now())
      }
      if (openInput && (inputSteps(flow.graph).steps.length || reachableNodes(flow.graph).some(usesApp))) openInput(flow.id, result.id)
      else if (onStarted) onStarted(flow.id, result.id, browserStep)
      else navigate(at('/result/'+result.id,current), {state:{from:'task'}})
    } catch (error) {
      if (live.current === running) setProblem({text:apiErrorMessage(error),unknown:true})
    } finally { if (live.current === running) transition() }
  }
  const choice = request?.stage === 'choose' ? request : undefined
  const cancel = () => { if (live.current === choice) transition() }
  const fields = request?.stage === 'fields' && valid ? request : undefined
  const views = <>
    {fields && <RunFieldsDialog screen={fields.screen} initial={fields.input}
      onClose={() => { if (live.current === fields) transition() }}
      onRun={input => { if (live.current === fields) transition({ ...fields, stage: 'prepare', input }) }}/>}
    {choice && <RunEnvironmentPrompt onClose={cancel} onChoose={(source, name) => {
      if (live.current !== choice || !name) return
      transition({ ...choice, stage: 'prepare', identity, source, name })
    }}/>}
    {/* 실행 계획은 닫기 직후 같은 이벤트에서 실행을 요청한다. 취소한 경우 렌더링 시 잠금을 해제한다. */}
    {plan && <ExecutionPlanDialog graph={plan.flow.graph} quick onClose={() => { if (live.current === plan) setRequest(undefined) }} onRun={(deps,mapping)=>void submit(deps,mapping)} />}
    {problem && <Modal ariaLabel="실행 안내" onClose={()=>setProblem(undefined)} card={{padding:26}}>
      <h2 className="wk-sub">{problem.unknown?'실행 기록을 먼저 확인하세요':'실행 준비를 마치지 못했습니다'}</h2>
      <p role="alert">{problem.text}</p>
      {problem.unknown && <p>중복 실행을 피하려면 먼저 실행 기록에서 접수 여부를 확인하세요.</p>}
      <div className="wk-actions"><button type="button" className="wk-btn" onClick={()=>setProblem(undefined)}>닫기</button>
        {address && <button type="button" className="wk-btn primary" onClick={() => {
          const link = catalog.detail(address.flowId)
          navigate(link.to, { state: { ...link.state, missingHttpAddress: address.nodeId } })
        }}>요청 URL 입력</button>}
        {problem.unknown && <button className="wk-btn primary" onClick={()=>navigate(at('/activity',current))}>실행 기록</button>}</div>
    </Modal>}
  </>
  return {start, views, pending}
}

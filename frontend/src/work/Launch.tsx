import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate } from 'react-router-dom'
import type { FlowDetail, FlowSummary, RunRequest } from '../api/types'
import { useWorkspace } from '../app/WorkspaceContext'
import { ExecutionPlanDialog } from '../components/ExecutionPlanDialog'
import { Modal } from '../components/Modal'
import { useEnvironment } from '../lib/environments'
import { apiErrorMessage } from '../lib/apiError'
import { at, keysFor, screenOf } from './model'

export function useLaunch() {
  const { current, scopeKey, remoteKey, api, resourceIdentity } = useWorkspace()
  const env = useEnvironment()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()
  const [plan, setPlan] = useState<{ flow: FlowDetail; input: Record<string,unknown>; env:string | null; source:typeof env }>()
  const [pending,setPending] = useState('')
  const [problem,setProblem] = useState<{text:string;unknown?:boolean}>()
  const serial = useRef(0)
  const active = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const stop = () => {
    ++serial.current
    active.current = false
    clearTimeout(timer.current)
    setPending('')
    setPlan(undefined)
  }
  useEffect(() => () => { ++serial.current; clearTimeout(timer.current); active.current=false }, [location.key, scopeKey, remoteKey])
  const open = (id:string) => navigate(at('/task/' + id, current))
  const start = async (task: Pick<FlowSummary, 'id' | 'currentVersion'>, provided?:FlowDetail, input:Record<string,unknown> = {}) => {
    if (active.current) return
    active.current = true
    const turn = ++serial.current
    setPending(task.id)
    setProblem(undefined)
    timer.current = window.setTimeout(() => {
      if (turn !== serial.current) return
      stop()
      setProblem({text:'실행 준비 시간이 지났습니다. 연결과 환경을 확인하고 다시 시도하세요.'})
    }, 15_000)
    try {
      const flow = provided ?? await api.flowsApi.get(task.id)
      if (turn !== serial.current) return
      if ((flow.workspaceId ?? 'public') !== current.id || flow.myRole === 'VIEWER') throw new Error('현재 공간에서 실행할 수 없습니다.')
      const screen = screenOf(flow.graph)
      if (!provided && (screen?.fields.length || keysFor(flow.graph.nodes,'input').length || flow.currentVersion !== task.currentVersion)) {
        stop(); open(task.id); return
      }
      await env.prepareForRun()
      if (turn !== serial.current) return
      if (keysFor(flow.graph.nodes,'env').length && !env.activeEnvName() && !flow.graph.nodes.some(n=>n.agentEnvironment)) {
        throw new Error('상단에서 실행 환경을 선택하세요.')
      }
      clearTimeout(timer.current)
      setPlan({ flow, input, env:env.activeEnvName(), source:env })
    } catch (error) {
      if (turn !== serial.current) return
      stop()
      setProblem({text:apiErrorMessage(error)})
    }
  }
  const submit = async (agentDependencies:RunRequest['agentDependencies'],agentEnvironments:Record<string,string>) => {
    if (!plan || active.current) return
    const { flow, input } = plan
    if (plan.source !== env || plan.env !== env.activeEnvName()) {
      setProblem({text:'실행 환경이 변경되었습니다. 확인 후 다시 실행하세요.'})
      return
    }
    active.current=true
    const turn = ++serial.current
    setPending(flow.id)
    const origin=env.activeEnvSource() ?? current.origin
    try {
      const result = await api.runsApi.run(flow.id,{
        input, versionNo:flow.currentVersion, agentDependencies, agentEnvironments,
        resourceWorkspaceId:'public', resourceIdentity, envName:plan.env, envSource:origin,
        ...(origin === 'local' ? {env:env.activeEnvVars()} : {}),
      })
      if (turn !== serial.current) return
      qc.setQueryData(['work-record',current.id,result.id], result)
      qc.setQueryData(['work-flow',flow.id],flow)
      qc.setQueryData(['work-origin',result.id], {origin:current.origin, name:plan.env, source:origin})
      void qc.invalidateQueries({queryKey:['executions']})
      navigate(at('/result/'+result.id,current), {state:{from:'home'}})
    } catch (error) {
      if (turn === serial.current) setProblem({text:apiErrorMessage(error),unknown:true})
    } finally { if (turn === serial.current) stop() }
  }
  const views = <>
    {plan && <ExecutionPlanDialog graph={plan.flow.graph} quick onClose={stop} onRun={(deps,mapping)=>void submit(deps,mapping)} />}
    {problem && <Modal ariaLabel="실행 안내" onClose={()=>setProblem(undefined)} card={{padding:26}}>
      <h2 className="wk-sub">{problem.unknown?'실행 기록을 먼저 확인하세요':'실행 준비를 마치지 못했습니다'}</h2>
      <p role="alert">{problem.text}</p>
      {problem.unknown && <p>중복 실행을 피하려면 먼저 실행 기록에서 접수 여부를 확인하세요.</p>}
      <div className="wk-actions"><button type="button" className="wk-btn" onClick={()=>setProblem(undefined)}>닫기</button>
        {problem.unknown && <button className="wk-btn primary" onClick={()=>navigate(at('/activity',current))}>실행 기록</button>}</div>
    </Modal>}
  </>
  return {start, views, pending, open}
}

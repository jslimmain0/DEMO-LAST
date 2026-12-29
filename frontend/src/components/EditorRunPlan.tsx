import { useEffect, useState, type ComponentProps } from 'react'
import { useWorkspace } from '../app/WorkspaceContext'
import { useEnvironment } from '../lib/environments'
import { needsEnvironment } from '../lib/runEnvironment'
import { useAgentEnvironmentBindings } from '../lib/useAgentEnvironmentBindings'
import { useEditorStore } from '../store/editorStore'
import { ExecutionPlanDialog } from './ExecutionPlanDialog'
import { Modal } from './Modal'
import { RunEnvironmentPrompt } from './RunEnvironmentPrompt'

type Props = Pick<ComponentProps<typeof ExecutionPlanDialog>, 'onClose' | 'onRun'>

export function EditorRunPlan({ onClose, onRun }: Props) {
  const { current, connected } = useWorkspace()
  const store = useEnvironment()
  const bindings = useAgentEnvironmentBindings()
  const [stage, setStage] = useState<'check' | 'select' | 'plan' | 'expired'>(() => {
    const { active, envs } = store.getEnvStore()
    if (store.origin === 'server' && !connected) return 'select'
    if (active && store.getLoadStatus() === 'ready' && !Object.hasOwn(envs, active)) return 'select'
    return active ? 'plan' : 'check'
  })
  // 명시적인 노드/목적지 설정은 상속보다 우선한다. 로그인이나 환경 생성만으로는 실행하지 않는다.
  useEffect(() => {
    if (stage !== 'check') return
    const timer = window.setTimeout(() => setStage('expired'), 15_000)
    const cancel = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', cancel)
    return () => { window.clearTimeout(timer); window.removeEventListener('keydown', cancel) }
  }, [stage, onClose])
  useEffect(() => {
    if (stage !== 'check' || (!bindings.error && !bindings.ready)) return
    const graph = useEditorStore.getState().getGraph()
    setStage(needsEnvironment(graph, current, bindings.bindings) ? 'select' : 'plan')
  }, [stage, current, bindings.bindings, bindings.ready, bindings.error])
  if (stage === 'expired') return <Modal ariaLabel="실행 준비 시간 초과" onClose={onClose} card={{ padding: 20 }}>
    <p role="alert">연결 확인이 오래 걸려 실행 준비를 중단했습니다.</p>
    <button type="button" className="wk-btn" onClick={onClose}>닫기</button>
  </Modal>
  if (stage === 'select') return <RunEnvironmentPrompt onClose={onClose} onChoose={() => setStage('plan')}/>
  if (stage === 'check') return <div role="status" className="wk-check">실행 준비 중… <button type="button" onClick={onClose}>취소</button></div>
  return <ExecutionPlanDialog quick onClose={onClose} onRun={onRun}/>
}

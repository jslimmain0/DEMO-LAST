import { Link } from 'react-router-dom'
import type { FlowGraph } from '../api/types'
import { AppIcon } from '../components/AppIcon'
import { EnvSwitcher } from '../components/EnvSwitcher'
import { useEnvStore } from '../lib/environments'
import { reachableNodes } from '../lib/reachable'
import { keysFor } from './model'

// 제작실에서 실행할 때도 같은 편집기를 쓴다. 입력 화면에는 환경과 편집 전환만 남긴다.
export function RunHeader({ back, name, graph, busy, onBack, onEdit }: {
  back: { to: string; state: unknown }
  name: string
  graph: FlowGraph
  busy: boolean
  onEdit: () => void
  onBack?: () => void
}) {
  const { active } = useEnvStore()
  const hasEnv = !!active || !!keysFor(reachableNodes(graph), 'env').length
  return <header className="ip-run-bar">
    {onBack ? <button type="button" onClick={onBack} className="ip-show-editor" aria-label="워크플로로 돌아가기">
      <AppIcon name="arrowLeft" size={17}/><span>워크플로</span>
    </button> : <Link to={back.to} state={back.state} aria-label="제작실로 돌아가기">
      <AppIcon name="arrowLeft" size={17}/><span>제작실</span>
    </Link>}
    <strong>{name}</strong>
    {hasEnv && <EnvSwitcher compact disabled={busy}/>}
    <button type="button" className="ip-show-editor" aria-label="페이지 편집" title="페이지 편집" onClick={onEdit}>
      <AppIcon name="pencil" size={15}/><span>페이지 편집</span>
    </button>
  </header>
}

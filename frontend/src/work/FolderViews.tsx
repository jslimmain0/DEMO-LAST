import { Link } from 'react-router-dom'
import { AppIcon } from '../components/AppIcon'
import './folder-views.css'

/** 두 목록이 공유하는 폴더 안에서만 전환한다. 워크플로와 Mock 수는 하위 폴더 포함이다. */
export function FolderViews({ active, otherHref, flowCount, mockCount }: {
  active: 'flows' | 'mocks'; otherHref: string; flowCount?: number; mockCount?: number
}) {
  const flows = <><AppIcon name="flow" size={15}/>워크플로{flowCount != null && <b>{flowCount}</b>}</>
  const mocks = <><AppIcon name="server" size={15}/>Mock{mockCount != null && <b>{mockCount}</b>}</>
  return <nav className="fl-folder-views" aria-label="이 폴더에서 보기">
    {active === 'flows' ? <span aria-current="page" title="하위 폴더의 워크플로 포함">{flows}</span>
      : <Link to={otherHref} aria-label="워크플로 보기" title="이 폴더의 워크플로 보기 · 하위 폴더 포함">{flows}</Link>}
    {active === 'mocks' ? <span aria-current="page" title="하위 폴더의 Mock 포함">{mocks}</span>
      : <Link to={otherHref} aria-label="Mock 보기" title="이 폴더의 Mock 보기 · 하위 폴더 포함">{mocks}</Link>}
  </nav>
}

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { useWorkspace } from '../app/WorkspaceContext'
import { useAuth } from '../auth/AuthContext'
import { AppIcon } from './AppIcon'
import { apiErrorMessage } from '../lib/apiError'
import { useCatalogNavigation } from '../lib/useCatalogNavigation'
import { useMockFolders, type MockFolderPickerState } from '../work/useMockFolders'
import { explorerGroups } from '../work/mockExplorer'
import './mock-navigator.css'

export function MockNavigator({picker, onFolder}: {picker?: MockFolderPickerState; onFolder?: (key: string) => void}) {
  const scope = useWorkspace()
  const { agentApi } = scope
  const { desktop } = useAuth()
  const { id } = useParams()
  const navigate = useNavigate()
  const catalog = useCatalogNavigation('mocks')
  const [search, setSearch] = useState('')
  const localId = scope.workspaces.find(w => w.origin === 'local')?.id ?? 'local'
  const local = useMemo(() => agentApi('local', localId), [agentApi, localId])
  const remote = useMemo(() => agentApi('server', 'public'), [agentApi])
  const pc = useQuery({ queryKey: ['mock-fleet', 'local', localId], queryFn: local.mocksApi.fleet, enabled: !!desktop, refetchInterval: id ? 5000 : false, retry: false })
  const server = useQuery({ queryKey: ['mock-fleet', 'server', scope.remoteKey], queryFn: remote.mocksApi.fleet, enabled: scope.connected, refetchInterval: id ? 5000 : false, retry: false })
  const params = new URLSearchParams(catalog.search)
  // The list already supplies the folder index. Only the detail route needs its own observer.
  const detail = useMockFolders(picker ? [] : [
    ...((desktop && pc.data) ? pc.data.workspaces.map(w => ({...w, id:'local:'+w.id})) : []),
    ...((scope.connected && server.data) ? server.data.workspaces.map(w => ({...w, id:'server:'+w.id})) : []),
  ], params.get('mockFolder') ?? '')
  const folders = picker ?? detail
  const openFolder = (key: string) => {
    if (onFolder) { onFolder(key); return }
    params.delete('serverSpace')
    params.set('mockFolder', key)
    catalog.update({ page: 1, search: '', kind: 'all', filter: 'all' }, params.toString(), false)
  }
  return <div className="fl-mock-explorer" aria-label="Mock 탐색">
    <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="폴더, Mock 찾기" aria-label="Mock 탐색 검색" />
    {([['local', '내 PC', pc], ['server', '서버', server]] as const).map(([origin, label, query]) => {
      if (origin === 'local' && !desktop) return null
      const {groups, count, names} = explorerGroups(origin, query.data?.servers ?? [], folders, search)
      return <section key={origin} className="fl-mock-explorer-group" aria-label={label+' Mock 탐색'}>
        <div className="fl-mock-explorer-heading"><AppIcon name={origin === 'local' ? 'monitor' : 'server'} size={13} /><strong>{label}</strong><span>{count}</span></div>
        {origin === 'server' && !scope.connected ? <p>서버 연결이 필요합니다.</p>
          : query.isError ? <p role="alert">{apiErrorMessage(query.error)} <button onClick={() => void query.refetch()}>다시 확인</button></p>
          : query.isPending ? <p>목록을 불러오는 중…</p>
          : !count ? <p>{search ? '일치하는 Mock이 없습니다.' : '아직 Mock이 없습니다.'}</p>
          : <div className="fl-mock-explorer-items">{groups.map(group => <div key={group.key} className="fl-mock-branch">
            {group.folder ? <button type="button" className="fl-mock-branch-title" title={group.name}
              aria-current={!id && group.folder === folders.value ? 'location' : undefined}
              onClick={() => openFolder(group.folder)}>
              <AppIcon name="folder" size={13}/><span>{group.name}</span><small>{group.items.length}</small>
            </button> : groups.length > 1 && <div className="fl-mock-branch-label">{group.name}</div>}
            {group.items.map(s => <button type="button" key={s.id} className="fl-mock-branch-item"
              aria-current={scope.current.origin === origin && id === s.id ? 'page' : undefined}
              title={s.name+' · '+s.slug} onClick={() => {
                const link = catalog.detail(s.id, { origin, id: s.workspaceId })
                navigate(link.to, { state: link.state })
              }}>
              <AppIcon name={s.kind === 'TCP' ? 'link' : 'globe'} size={13} />
              <span>{s.name}{(names.get(s.name) ?? 0) > 1 && <small>{s.slug}</small>}</span>
              <i data-enabled={s.enabled} aria-label={s.enabled ? '켜짐' : '꺼짐'} />
            </button>)}
          </div>)}</div>}
      </section>
    })}
  </div>
}

import type { MockFleetServer } from '../api/types'
import { byName, compareNames } from '../lib/catalog'
import { matches } from './model'
import type { MockFolderPickerState } from './useMockFolders'
import type { WorkspaceOrigin } from '../app/WorkspaceContext'

interface Branch {
  key: string
  folder: string
  name: string
  items: MockFleetServer[]
}

/** Fleet IDs are native in the API, but folder IDs in the catalog are scoped by agent and workspace. */
export function explorerGroups(origin: WorkspaceOrigin, servers: MockFleetServer[], picker: MockFolderPickerState, search: string) {
  const spaces = new Map(picker.groups.filter(g => g.ws.id.startsWith(origin + ':')).map(g => [g.ws.id, g]))
  const branches = new Map<string, Branch>()
  const names = new Map<string, number>()
  const query = search.trim()
  let count = 0
  for (const mock of servers) {
    const ws = origin + ':' + mock.workspaceId
    const space = spaces.get(ws)
    if (!mock.readable || !space) continue
    const key = ws + ':' + (mock.folderId ?? '')
    const path = mock.folderId ? space.paths.get(mock.folderId)?.label : undefined
    const label = path || (mock.folderId ? '폴더 확인 중' : '미분류')
    const name = spaces.size > 1 ? space.ws.name + ' · ' + label : label
    if (query && !matches([name, mock.name, mock.slug].join(' '), query)) continue
    let branch = branches.get(key)
    if (!branch) {
      branch = { key, folder: path ? key : '', name, items: [] }
      branches.set(key, branch)
    }
    branch.items.push(mock)
    names.set(mock.name, (names.get(mock.name) ?? 0) + 1)
    count++
  }
  const groups = [...branches.values()].sort((a,b) => compareNames(a.name,b.name))
  groups.forEach(group => group.items.sort(byName))
  return { groups, names, count }
}

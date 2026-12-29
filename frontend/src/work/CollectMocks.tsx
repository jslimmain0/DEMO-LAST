import type { MockFleetServer } from '../api/types'
import type { MockFolderPickerState } from './useMockFolders'
import { CollectFolderItems } from './CollectFolderItems'

export function CollectMocks({ group, target, items, busy, onMove, onClose }: {
  group: MockFolderPickerState['groups'][number]
  target: string
  items: MockFleetServer[]
  busy: boolean
  onMove: (ids: string[]) => void
  onClose: () => void
}) {
  const location = (m: MockFleetServer) => m.folderId ? group.paths.get(m.folderId)?.label ?? '폴더 확인 필요' : '미분류'
  return <CollectFolderItems type="Mock" destination={group.ws.name + ' · ' + group.paths.get(target)?.label}
    items={items.map(m => ({ id: m.id, name: m.name, detail: location(m) + ' · ' + m.slug, kind: m.kind }))}
    busy={busy} onMove={onMove} onClose={onClose}/>
}

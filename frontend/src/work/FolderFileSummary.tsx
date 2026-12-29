import type { FolderFile } from './folderFile'

export function FolderFileSummary({ data }: { data: FolderFile }) {
  const tcp = data.mocks.filter(m => m.kind === 'TCP' || m.spec?.tcp).length
  const active = data.mocks.filter(m => m.kind !== 'TCP' && !m.spec?.tcp && m.enabled !== false).length
  return <div className="wk-import">
    <b>{data.folders[0].name}</b>
    <span>폴더 {data.folders.length}개 · 워크플로 {data.flows.length}개 · Mock {data.mocks.length}개</span>
    {!!active && <span>가져오면 HTTP Mock {active}개가 켜집니다.</span>}
    {!!tcp && <span>TCP Mock은 포트를 확인한 뒤 직접 켜세요.</span>}
  </div>
}

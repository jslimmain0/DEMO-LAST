import type { WorkspaceApi } from '../api/client'

export type FolderFile = Parameters<WorkspaceApi['workspacesApi']['receive']>[0]
export type Receipt = Awaited<ReturnType<WorkspaceApi['workspacesApi']['receive']>>

export async function readJsonFile(file: File) {
  if (file.size > 16 * 1024 * 1024) throw new Error('16MB 이하의 JSON 파일을 선택하세요.')
  return (await file.text()).replace(/^\uFEFF/, '')
}

// A folder export uses the workspace format but always has a single, named root.
// Refuse a whole workspace here, since its unfiled resources would be lost.
export function parseFolderFile(text: string): FolderFile | undefined {
  let data
  try { data = JSON.parse(text.replace(/^\uFEFF/, '')) }
  catch { throw new Error('JSON 형식을 읽지 못했습니다. 내보낸 파일을 확인하세요.') }
  if (data?.kind !== 'flowlink-workspace') return
  if (!data.rootRef) throw new Error('워크스페이스 전체 파일입니다. 공간 설정에서 가져오세요.')
  if (data.version !== 1) throw new Error('지원하지 않는 폴더 파일 버전입니다.')
  const { folders, flows, mocks, rootRef } = data
  if (!Array.isArray(folders) || folders[0]?.ref !== rootRef || !Array.isArray(flows) || !Array.isArray(mocks)) {
    throw new Error('폴더, 워크플로, Mock 목록을 확인하세요.')
  }
  const refs = new Set<string>()
  for (const item of folders) {
    if (typeof item?.ref !== 'string' || !item.ref.trim() || refs.has(item.ref) ||
        typeof item.name !== 'string' || !item.name.trim() ||
        (refs.size ? !refs.has(item.parentRef) : item.parentRef != null)) {
      throw new Error('폴더 이름이나 상위 폴더 연결이 올바르지 않습니다.')
    }
    refs.add(item.ref)
  }
  if (flows.some(f => !refs.has(f?.folderRef) || !Array.isArray(f.graph?.nodes) || !Array.isArray(f.graph?.edges)))
    throw new Error('워크플로의 폴더나 노드 연결이 올바르지 않습니다.')
  if (mocks.some(m => !refs.has(m?.folderRef) || !['HTTP', 'TCP', 'CUSTOM'].includes(m.kind) ||
      typeof m.slug !== 'string' || !/^[a-z0-9-]{3,40}$/.test(m.slug)))
    throw new Error('Mock의 폴더, 유형 또는 주소를 확인하세요.')
  return data
}

export function downloadFolder(data: FolderFile) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'FlowLink-' + data.folders[0].name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 96) + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

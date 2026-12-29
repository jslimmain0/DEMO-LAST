import { useQuery } from '@tanstack/react-query'
import { useWorkspace, type WorkspaceOrigin } from '../app/WorkspaceContext'
import { foldersById } from './model'

export function targetFolderQuery({agentApi, remoteKey}: ReturnType<typeof useWorkspace>, origin: WorkspaceOrigin, id?: string) {
  return {
    queryKey: ['folders', 'delivery', origin, id, origin === 'server' ? remoteKey : 'pc'],
    queryFn: () => agentApi(origin, id).foldersApi.list(id),
    enabled: !!id, staleTime: 30_000, retry: false,
  }
}

export function useTargetFolders(origin: WorkspaceOrigin, id?: string) {
  return useQuery({ ...targetFolderQuery(useWorkspace(), origin, id), select: foldersById })
}

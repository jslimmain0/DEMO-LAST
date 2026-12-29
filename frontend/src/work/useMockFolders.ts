import { useCallback } from 'react'
import { useQueries } from '@tanstack/react-query'
import { useWorkspace } from '../app/WorkspaceContext'
import type { MockFleetWorkspace, MockFleetServer, FolderSummary } from '../api/types'
import { mockLocation } from '../lib/mockCatalog'
import { targetFolderQuery } from './targetFolders'
import { foldersById } from './model'

const index = (folders: FolderSummary[]) => ({ folders, paths: foldersById(folders) })

export function useMockFolders(spaces: MockFleetWorkspace[], value: string) {
  const scope = useWorkspace()
  const readable = spaces.filter(ws => ws.myRole != null)
  const queries = useQueries({ queries: readable.map(ws => {
    const { origin, id } = mockLocation(ws.id)
    return { ...targetFolderQuery(scope, origin, id), select: index }
  }) })
  const groups = readable.map((ws, i) => ({
    ws, query: queries[i], ...(queries[i].data ?? index([])),
  }))
  const group = groups.find(g => value.startsWith(g.ws.id + ':'))
  const current = group?.folders.find(f => group.ws.id + ':' + f.id === value)
  const paths = group?.query.data?.paths
  const workspace = group?.ws.id
  const match = useCallback((s: MockFleetServer) => {
    if (!value) return true
    if (!s.readable) return false
    if (value === 'none') return !s.folderId
    return !!current && s.workspaceId === workspace && !!s.folderId &&
      !!paths?.get(s.folderId)?.ids.has(current.id)
  }, [value, current, paths, workspace])
  return { value, match, groups, group, current }
}

export type MockFolderPickerState = ReturnType<typeof useMockFolders>

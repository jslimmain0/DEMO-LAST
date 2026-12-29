import { useCallback, useState } from 'react'
import type { WorkScreen } from '../api/types'
import { useEditorStore } from '../store/editorStore'
import { initialPage, preparePage } from './pageDraft'

export type PageSelection = { id: string; run?: string; source?: string }
type Draft = { flowId: string; startId: string; base: string; screen: WorkScreen }

/** 페이지 탭을 보는 것만으로 그래프가 바뀌지 않는다. 편집 중인 초안은 탭을 바꿔도 유지한다. */
export function usePageDesigner(flowId: string, startOnPage: boolean, startFocused = false) {
  const [mode, setMode] = useState({ flowId, open: startOnPage, visited: startOnPage, focused: startFocused, selection: undefined as PageSelection | undefined })
  const [pending, setPending] = useState<Draft>()
  const [error, setError] = useState('')
  const start = useEditorStore(s => s.flowId === flowId ? s.nodes.find(n => n.data.type === 'start') : undefined)
  if (mode.flowId !== flowId) {
    setMode({ flowId, open: startOnPage, visited: startOnPage, focused: startFocused, selection: undefined })
    setPending(undefined)
    setError('')
  }
  const draft = pending?.flowId === flowId ? pending : undefined
  const select = useCallback((open: boolean, selection?: PageSelection, focused?: boolean) => setMode(prev => ({
    flowId, open, focused: open && (focused ?? prev.focused), visited: prev.visited || open, selection: selection ?? prev.selection,
  })), [flowId])
  const change = (screen: WorkScreen) => {
    if (!start) return
    setError('')
    setPending({ flowId, startId: draft?.startId ?? start.id, base: draft?.base ?? JSON.stringify(start.data.workScreen ?? null), screen })
  }
  const discard = () => { setPending(undefined); setError('') }

  // 저장·명시적 실행 때만 워크플로의 시작 노드에 넣어 기존 버전 관리와 실행 경로를 공유한다.
  const apply = (purpose: 'save' | 'run' = 'save', generated = false) => {
    const state = useEditorStore.getState()
    if (state.flowId !== flowId || state.readOnly) return false
    if (!draft && !mode.open) return true
    try {
      const graph = state.getGraph()
      const current = graph.nodes.find(n => n.type === 'start')
      if (!current) throw new Error('워크플로에 시작 노드가 필요합니다.')
      // 자동으로 제안한 입력만 채워 실행해도 아직 만들지 않은 페이지까지 저장되면 안 된다.
      if ((purpose === 'run' || generated) && !draft && current.workScreen == null) return true
      const base = JSON.stringify(current.workScreen ?? null)
      if (draft && (current.id !== draft.startId || base !== draft.base)) {
        throw new Error('편집 중 원본 페이지가 바뀌었습니다. 변경 내용을 확인한 뒤 초안을 취소하고 다시 편집하세요.')
      }
      const screen = preparePage(graph, draft?.screen ?? initialPage(graph, state.flowName))
      if (JSON.stringify(screen) !== base) state.updateNodeData(current.id, { workScreen: screen })
      discard()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : '페이지 설정을 확인하세요.')
      select(true, undefined, false)
      return false
    }
  }
  const screen = draft?.screen ?? start?.data.workScreen as WorkScreen | undefined
  const runScreen = () => {
    const state = useEditorStore.getState()
    if (state.flowId !== flowId || state.readOnly) return
    try {
      const graph = state.getGraph()
      return draft ? preparePage(graph, draft.screen) : initialPage(graph, state.flowName)
    } catch (e) {
      setError(e instanceof Error ? e.message : '입력 설정을 확인하세요.')
      select(true)
    }
  }
  return { runScreen, results: Array.isArray(screen?.results) ? screen.results : [], focused: mode.focused, selection: mode.selection, fields: Array.isArray(screen?.fields) ? screen.fields.filter(Boolean) : [], open: mode.open, visited: mode.visited, attached: !!start?.data.workScreen, draft: draft?.screen,
    dirty: !!draft, error, select, change, discard, apply }
}

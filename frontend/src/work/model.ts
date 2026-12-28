import type { FlowGraph, FlowSummary, FolderSummary, WorkScreen, ExecutionStatus, GraphNode } from '../api/types'
import type { WorkspaceRef } from '../app/WorkspaceContext'

export const statusNames: Record<ExecutionStatus, string> = {
  SUCCEEDED:'성공', FAILED:'실패', RUNNING:'실행 중', WAITING:'대기 중', CANCELLED:'취소', PENDING:'준비 중',
}
export const openStatus = (s?: ExecutionStatus) => s === 'RUNNING' || s === 'PENDING' || s === 'WAITING'
export const validId = (q: string) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(q)
export const spaceName = (w: WorkspaceRef) => w.origin === 'local' ? '내 PC' : (w.name || '서버')
export const at = (route:string, ws:WorkspaceRef) => route + (route.includes('?') ? '&' : '?') + 'space=' + encodeURIComponent(ws.origin + ':' + ws.id)
export const titleOf = (flow: FlowSummary) => flow.screenTitle || flow.name
export function foldersById(folders: FolderSummary[]) {
  const index = new Map(folders.map(f => [f.id,f]))
  return new Map(folders.map(f => {
    const ids = new Set<string>()
    const names: string[] = []
    let node: FolderSummary | undefined = f
    while (node && !ids.has(node.id)) {
      ids.add(node.id)
      names.unshift(node.name)
      node = index.get(node.parentId || '')
    }
    return [f.id,{label:names.join(' / '),ids}]
  }))
}
const compact = (s:string) => s.normalize('NFC').toLowerCase().replace(/\s+/gu,'')
export function matches(s:string, search:string) {
  const q = compact(search)
  const plain = compact(s)
  if (plain.includes(q)) return true
  if (!/[ㄱ-ㅎ]/.test(q)) return false
  return plain.replace(/[가-힣]/g, k => 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'[Math.floor((k.charCodeAt(0)-44032)/588)]).includes(q)
}
export function keyOK(key:string) {
  return typeof key === 'string' && /^[\p{Letter}\p{Number}_.-]{1,100}$/u.test(key) &&
    !['__proto__','constructor','prototype'].includes(key)
}
export function screenOf(graph:FlowGraph): WorkScreen | undefined {
  const screen = graph.nodes.find(n => n.type === 'start')?.workScreen
  if (!screen) return
  const keys = new Set<string>()
  const text = (s:unknown):s is string => typeof s === 'string' && !!s.trim()
  if (!text(screen.title) || screen.title.length > 120 || !Array.isArray(screen.fields) || screen.fields.length > 80 ||
    (screen.submit != null && typeof screen.submit !== 'string') || (screen.description != null && typeof screen.description !== 'string') ||
    screen.fields.some(f => {
      if (!f || !text(f.label) || !keyOK(f.key) || keys.has(f.key) || !['text','select','number','date'].includes(f.kind)) return true
      keys.add(f.key)
      return f.kind === 'select' && (!Array.isArray(f.options) || !f.options.length || !f.options.every(text))
    }) || (screen.results != null && (!Array.isArray(screen.results) ||
       screen.results.some(x => !x || !text(x.label) || !text(x.node) || !keyOK(x.key))))) {
    throw new Error('실행 화면의 제목과 입력 이름, 중복 키 또는 선택 목록을 확인하세요.')
  }
  return screen
}
export function keysFor(nodes:GraphNode[], source:'env'|'input') {
  const keys = new Set<string>()
  const content = JSON.stringify(nodes.filter(n => !['start','note','group'].includes(n.type)))
  for (const match of content.matchAll(/\{\{\s*([^@{}\s]+)\s*@(env|input)\s*\}\}/g)) {
    if (match[2] === source && keyOK(match[1])) keys.add(match[1])
  }
  return Array.from(keys)
}
export function parseWorkflow(text:string): FlowGraph {
  let root
  try { root = JSON.parse(text.replace(/^\uFEFF/,'')) } catch { throw new Error('JSON 형식을 읽지 못했습니다. 내보낸 JSON 파일을 선택하세요.') }
  if (root?.kind === 'flowlink-workspace') throw new Error('워크스페이스 파일입니다. 공간 설정의 가져오기를 사용하세요.')
  const graph:FlowGraph = root?.graph ?? root
  if (!Array.isArray(graph?.nodes) || !Array.isArray(graph?.edges) || !graph.nodes.every(n=>n && typeof n.id === 'string' && typeof n.type === 'string') ||
     !graph.edges.every(e=>e && typeof e.from === 'string' && typeof e.to === 'string')) throw new Error('워크플로 파일에 노드와 연결 정보가 필요합니다.')
  const supported = new Set(['start','end','set','http','if','assert','switch','form','wait','input','transform','tcp','note','group'])
  if (graph.nodes.some(n=>!supported.has(n.type))) throw new Error('지원하지 않는 노드 종류가 포함된 파일입니다.')
  const ids = new Set(graph.nodes.map(n=>n.id))
  if (ids.size !== graph.nodes.length || graph.nodes.some(n=>!n.id.trim()) || graph.edges.some(e=>!ids.has(e.from)||!ids.has(e.to))) {
    throw new Error('노드 ID가 중복되었거나 연결 대상이 없습니다.')
  }
  if (!graph.nodes.some(n=>n.type==='start') || !graph.nodes.some(n=>n.type==='end')) throw new Error('시작과 끝 노드가 있는 워크플로를 선택하세요.')
  const name = [graph.name,root.name].find(s=>typeof s==='string' && s.trim()) || '가져온 워크플로'
  screenOf(graph)
  return {name, nodes:graph.nodes, edges:graph.edges, layoutDirection:graph.layoutDirection==='TB'?'TB':'LR', resourceWorkspaceId:'public', palette:Array.isArray(graph.palette)?graph.palette:undefined}
}
export function favorites(key:string): string[] {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '[]')
    return Array.isArray(data) ? data.filter(x => typeof x === 'string') : []
  } catch { return [] }
}

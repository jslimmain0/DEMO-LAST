import type { FlowGraph, FlowSummary, FolderSummary, WorkScreen, ExecutionStatus, GraphNode, NodeField, Binding } from '../api/types'
import { choiceList, isChoice } from '../lib/choiceFields'
import { byName, compareNames } from '../lib/catalog'
import type { WorkspaceRef } from '../app/WorkspaceContext'

export const statusNames: Record<ExecutionStatus, string> = {
  SUCCEEDED:'실행 완료', FAILED:'실행 실패', RUNNING:'실행 중', WAITING:'대기 중', CANCELLED:'취소', PENDING:'준비 중',
}
export const openStatus = (s?: ExecutionStatus) => s === 'RUNNING' || s === 'PENDING' || s === 'WAITING'
export const validId = (q: string) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(q)
export const spaceName = (w: WorkspaceRef) => w.origin === 'local' ? '내 PC' : (w.name || '서버')
export const at = (route:string, ws:WorkspaceRef) => route + (route.includes('?') ? '&' : '?') + 'space=' + encodeURIComponent(ws.origin + ':' + ws.id)
export const titleOf = (flow: FlowSummary) => flow.screenTitle || flow.name
export const byTaskTitle = (a: FlowSummary, b: FlowSummary) => compareNames(titleOf(a),titleOf(b)) || byName(a,b)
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
    return [f.id,{label:names.join(' / '),ids}] as const
  }).sort((a,b) => compareNames(a[1].label,b[1].label)))
}
/** Mock 목록은 하위 폴더도 함께 보여 주므로 카드의 바로가기에도 같은 범위를 쓴다. */
export function folderMockCounts(folders: FolderSummary[], paths = foldersById(folders)) {
  const counts = new Map<string, number>()
  for (const folder of folders) {
    if (!folder.mockCount) continue
    for (const id of paths.get(folder.id)?.ids ?? []) {
      counts.set(id, (counts.get(id) ?? 0) + folder.mockCount)
    }
  }
  return counts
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
      if (!f || !text(f.label) || !keyOK(f.key) || keys.has(f.key) || (!isChoice(f.kind) && !['text','textarea','number','date'].includes(f.kind)) ||
          (f.required != null && typeof f.required !== 'boolean')) return true
      keys.add(f.key)
      return isChoice(f.kind) && !!choiceList(f.kind, f.options).problem
    }) || (screen.results != null && (!Array.isArray(screen.results) ||
       screen.results.some(x => !x || !text(x.label) || !text(x.node) || !resultKeyOK(x.key))))) {
    throw new Error('실행 화면의 제목과 입력 이름, 중복 키 또는 선택 목록을 확인하세요.')
  }
  return screen
}
/** 노드의 표시 이름, 설명, 메모, 응답 선언은 실행 전 입력으로 해석하지 않는다. */
export function keysFor(nodes: GraphNode[], source: 'env' | 'input') {
  const keys = new Set<string>()
  const read = (value?: string | null, binding?: Binding | null) => {
    if (binding) {
      if (binding.sourceId === source && !binding.scope && keyOK(binding.key)) keys.add(binding.key)
      return
    }
    if (typeof value !== 'string') return
    for (const match of value.matchAll(/\{\{\s*([^@{}\s]+)@(env|input)\s*\}\}/g)) {
      if (match[2] === source && keyOK(match[1])) keys.add(match[1])
    }
  }
  const rows = (fields?: NodeField[]) => fields?.forEach(f => {
    if (f.key?.trim()) read(f.value, f.bound)
  })
  for (const n of nodes) {
    switch (n.type) {
      case 'http':
        if (!n.agentMock || n.reqMode === 'client') read(n.baseUrl, n.baseUrlBound)
        read(n.path)
        if (n.paramsRaw) read(n.rawParams)
        else rows(n.fields?.params)
        if (n.headersRaw) read(n.rawHeaders)
        else rows(n.fields?.headers)
        if (!['GET', 'HEAD'].includes((n.method ?? 'GET').toUpperCase())) {
          if (n.jsonRaw || n.bodyType === 'raw' || n.bodyType === 'xml') read(n.rawBody)
          else rows(n.fields?.body)
        }
        break
      case 'tcp':
        if (!n.agentMock) {
          read(n.tcpHost)
          if (source === 'env' && n.tcpPortEnvKey && keyOK(n.tcpPortEnvKey)) keys.add(n.tcpPortEnvKey)
        }
        for (const v of Object.values(n.tcpValues ?? {})) read(v)
        break
      case 'set': rows(n.vars); break
      case 'if': case 'assert': read(n.condition); break
      case 'transform':
        rows(n.fields?.body)
        for (const v of Object.values(n.config ?? {})) read(v)
        break
      case 'form': case 'wait': case 'input':
        if (n.type === 'form' || n.formAction) {
          read(n.formAction)
          if (n.jsonRaw) read(n.rawBody)
          else rows(n.fields?.body)
        } else if (n.type === 'input' || n.waitFields?.length) read(n.waitMsg)
        break
    }
  }
  return [...keys]
}

export function resultKeyOK(path: string) {
  if (typeof path !== 'string' || path.split(/[.[\]]/).some(k => ['__proto__', 'prototype', 'constructor'].includes(k))) return false
  if (keyOK(path)) return true
  return path.length <= 256 && /^(?:[\w가-힣-]+|\[\d+\])(?:\.[\w가-힣-]+|\[\d+\])*$/.test(path)
}

/** PC의 선택 출력은 경로 자체가 키가 될 수 있다. 서버 응답은 같은 경로를 중첩 객체에서 찾는다. */
export function resultValue(data: unknown, path: string): unknown {
  if (!resultKeyOK(path)) return
  let value = Array.isArray(data) && !path.startsWith('[') ? data[0] : data
  if (value && typeof value === 'object' && Object.hasOwn(value, path)) return (value as Record<string, unknown>)[path]
  for (const part of path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, part)) return
    if (Array.isArray(value) && !/^\d+$/.test(part)) return
    value = (value as Record<string, unknown>)[part]
  }
  return value
}

export function resultKeys(node: GraphNode | undefined) {
  if (!node) return []
  const keys = [
    ...(node.outputs ?? []).filter(o => o.type !== 'secret').map(o => o.key),
    ...(node.vars ?? []).filter(v => !v.secret).map(v => v.key),
    ...(node.waitFields ?? []).map(f => f.key),
  ]
  return [...new Set(keys.filter(resultKeyOK))]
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

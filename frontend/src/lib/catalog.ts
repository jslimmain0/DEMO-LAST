import type { FlowSummary, FolderSummary, MockFleetServer } from '../api/types'

/** PC와 서버 모두 한글 이름과 번호를 함께 비교한다. 같은 이름은 실행·수정 시각에 따라 움직이지 않는다. */
export const compareNames = new Intl.Collator('ko', { numeric: true }).compare
type NamedItem = { name: string; id: string }
export function byName(a: NamedItem, b: NamedItem) {
  return compareNames(a.name, b.name) || a.id.localeCompare(b.id)
}

const compact = (s:string) => s.normalize('NFC').toLowerCase().replace(/\s+/gu,'')
export function matches(s:string, search:string) {
  const q = compact(search)
  const plain = compact(s)
  if (plain.includes(q)) return true
  if (!/[ㄱ-ㅎ]/.test(q)) return false
  return plain.replace(/[가-힣]/g, k => 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'[Math.floor((k.charCodeAt(0)-44032)/588)]).includes(q)
}

/** 여러 검색어는 순서와 대소문자에 관계없이 모두 일치해야 한다. */
export function matchesCatalog(query: string, values: Array<string | number | null | undefined>): boolean {
  const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase()
  const text = normalize(values.filter(v => v != null).join(' '))
  return query.normalize('NFC').trim().split(/\s+/).filter(Boolean)
    .every(part => text.includes(normalize(part)) || matches(values.join(' '), part))
}

export function catalogPage(total: number, requested: number, size: number) {
  const pageSize = Math.max(1, Math.floor(size))
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.max(1, Math.min(pages, Math.floor(requested)))
  const start = (page - 1) * pageSize
  return { page, pages, start, end: Math.min(total, start + pageSize) }
}

/** 시작 화면에 여러 필드가 있어도 입력은 한 번이다. 경로를 알 수 없을 때는 단계 수를 추측하지 않는다. */
export function inputSummary(flow: Pick<FlowSummary, 'inputCount' | 'inputStepCount' | 'inputStepRange'>) {
  const initial = flow.inputCount ? 1 : 0
  const range = flow.inputStepRange
  if (!range && flow.inputStepCount !== 0) return initial || flow.inputStepCount ? '입력 포함' : ''
  const low = initial + (range?.min ?? 0)
  const high = initial + (range?.max ?? 0)
  if (!high) return ''
  if (!low) return high === 1 ? '조건부 입력' : '입력 최대 ' + high + '단계'
  return '입력 ' + (low === high ? low : low + '~' + high) + '단계'
}

/** 홈에서는 폴더 안의 워크플로도 바로 연다. 폴더 검색은 자손까지 포함하고, 같은 이름의 형제 트리를 ID로 구분한다. */
export function workflowResults(flows: FlowSummary[], folders: FolderSummary[],
  paths: ReadonlyMap<string, { ids: Set<string>; label: string }>, selection: string, search: string) {
  const current = selection === 'all' || selection === 'none' ? null : selection
  const q = search.trim()
  const inside = (id?: string | null) => selection === 'all' || (current
    ? id === current || (!!id && paths.get(id)?.ids.has(current))
    : !id)
  if (!q) return {
    visible: selection === 'all' ? flows : flows.filter(f => inside(f.folderId)),
    scopeFolders: selection === 'none' ? [] : folders.filter(f => (f.parentId ?? null) === current),
  }
  return {
    visible: flows.filter(f => inside(f.folderId) && matchesCatalog(q,
      [f.name, f.description, f.screenTitle, f.nodeText, f.folderId && paths.get(f.folderId)?.label])),
    scopeFolders: selection === 'none' ? [] : folders.filter(f => f.id !== current && inside(f.id) &&
      matchesCatalog(q, [paths.get(f.id)?.label ?? f.name])),
  }
}

export type MockSort = 'name' | 'recent' | 'state' | 'port'
export function compareMocks(sort: MockSort, state: (s: MockFleetServer) => string) {
  const rank: Record<string, number> = { fail: 0, on: 1, off: 2 }
  return (a: MockFleetServer, b: MockFleetServer) => {
    let primary = 0
    if (sort === 'recent') primary = (Date.parse(b.updatedAt ?? '') || 0) - (Date.parse(a.updatedAt ?? '') || 0)
    if (sort === 'state') primary = rank[state(a)] - rank[state(b)]
    if (sort === 'port') primary = (a.tcpPort ?? 0) - (b.tcpPort ?? 0)
    return primary || byName(a, b)
  }
}

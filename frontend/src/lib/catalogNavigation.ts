export type CatalogSection = 'flows' | 'mocks'
export interface CatalogView {
  search: string
  sort: string
  page: number
  size: number
  filter: string
  kind: string
}
export interface CatalogScope { scopeKey: string; remoteKey: string; current: { origin: string; id: string } }
interface CatalogEntry { identity: string; section: CatalogSection; view: CatalogView }
export interface CatalogLink { to: string; state: { catalog?: CatalogEntry; catalogReturn?: { to: string; catalog: CatalogEntry } } }
const object = (value: unknown): Record<string, unknown> => value != null && typeof value === 'object' ? value as Record<string, unknown> : {}
export const catalogIdentity = (scope: CatalogScope, section: CatalogSection = 'flows') => JSON.stringify([section === 'mocks' ? 'mocks' : scope.scopeKey, scope.remoteKey.replace(/:(true|false)$/, '')])
export const catalogSpace = (scope: CatalogScope) => `${scope.current.origin}:${scope.current.id}`
// 첫 항목은 새 목록을 열거나 복원할 정렬값이 유효하지 않을 때 사용한다.
const sortOptions: Record<CatalogSection, string[]> = {
  flows: ['name', 'recent'],
  mocks: ['name', 'recent', 'state', 'port'],
}
export function catalogDefaults(section: CatalogSection): CatalogView {
  return { search: '', sort: sortOptions[section][0], page: 1, size: 25, filter: 'all', kind: 'all' }
}
function readEntry(value: unknown, section: CatalogSection, identity: string): CatalogEntry | null {
  const entry = object(value), view = object(entry.view)
  if (entry.identity !== identity || entry.section !== section) return null
  const defaults = catalogDefaults(section)
  const sorts = sortOptions[section]
  return { identity, section, view: {
    search: typeof view.search === 'string' ? view.search : '',
    sort: sorts.includes(String(view.sort)) ? String(view.sort) : defaults.sort,
    page: typeof view.page === 'number' && Number.isSafeInteger(view.page) && view.page > 0 ? view.page : 1,
    size: [25, 50, 100].includes(Number(view.size)) ? Number(view.size) : 25,
    filter: ['all', 'on', 'off', 'fail', 'live', 'unmatched', 'fav'].includes(String(view.filter)) ? String(view.filter) : 'all',
    kind: ['all', 'HTTP', 'TCP'].includes(String(view.kind)) ? String(view.kind) : 'all',
  } }
}
export function readCatalogView(state: unknown, section: CatalogSection, identity: string): CatalogView {
  return readEntry(object(state).catalog, section, identity)?.view ?? catalogDefaults(section)
}
export function catalogState(state: unknown, section: CatalogSection, identity: string, view: CatalogView) {
  return { ...object(state), catalog: { identity, section, view } }
}
export function catalogSearch(section: CatalogSection, scope: CatalogScope, search: string, state: unknown) {
  const params = new URLSearchParams(search), entry = object(object(state).catalog)
  if (section === 'mocks' && entry.section === 'mocks' && typeof entry.identity === 'string' && entry.identity !== catalogIdentity(scope, 'mocks')) {
    params.delete('serverSpace')
    params.delete('mockFolder')
  }
  return params.toString()
}
export function catalogListUrl(section: CatalogSection, scope: CatalogScope, search = '') {
  const params = new URLSearchParams(search)
  if (section !== 'mocks' || params.getAll('space').length !== 1 || !/^(local|server):.+$/.test(params.get('space') ?? '')) params.set('space', catalogSpace(scope))
  return `/${section}?${params}`
}
export function catalogDetailLink(section: CatalogSection, id: string, scope: CatalogScope, search: string, view: CatalogView, target = scope.current): CatalogLink {
  const catalog: CatalogEntry = { identity: catalogIdentity(scope, section), section, view }
  return { to: `/${section}/${encodeURIComponent(id)}?space=${encodeURIComponent(`${target.origin}:${target.id}`)}`,
    state: { catalogReturn: { to: catalogListUrl(section, scope, search), catalog } } }
}
export function catalogReturnLink(state: unknown, section: CatalogSection, scope: CatalogScope, folder?: string | null): CatalogLink {
  const saved = object(object(state).catalogReturn)
  const entry = readEntry(saved.catalog, section, catalogIdentity(scope, section))
  if (entry && typeof saved.to === 'string' && saved.to.startsWith(`/${section}?`)) {
    const params = new URLSearchParams(saved.to.slice(saved.to.indexOf('?') + 1))
    const space = params.get('space')
    if (params.getAll('space').length === 1 && (section === 'mocks' ? /^(local|server):.+$/.test(space ?? '') : space === catalogSpace(scope))) {
      return { to: section === 'mocks' ? saved.to : catalogListUrl(section, scope, params.toString()), state: { catalog: entry } }
    }
  }
  const params = new URLSearchParams()
  if (section === 'flows' && folder) params.set('folder', folder)
  return { to: catalogListUrl(section, scope, params.toString()), state: {} }
}

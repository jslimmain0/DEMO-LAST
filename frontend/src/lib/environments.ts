import { useMemo, useSyncExternalStore } from 'react'
import type { WorkspaceApi } from '../api/client'
import { useWorkspace, type WorkspaceOrigin } from '../app/WorkspaceContext'
import { toast } from '../components/toast'

/** 환경 데이터와 지연 저장은 워크스페이스에 묶인다. 공간 사이 자동 이관은 하지 않는다. */
export interface EnvStore {
  active: string | null
  envs: Record<string, Record<string, string>>
}

/** 같은 저장소의 변수·저장 대기는 공유하되 실행할 이름은 작업 공간별로 기억한다. */
function createCatalog(api: WorkspaceApi, key: string, origin?: WorkspaceOrigin) {
  const { environmentsApi } = api
  let envs: EnvStore['envs'] = {}
  let serverSnapshot: EnvStore['envs'] = Object.create(null)
  let saveStatus: 'saved' | 'pending' | 'saving' | 'error' = 'saved'
  let loadStatus: 'loading' | 'ready' | 'error' = 'loading'
  let loaded: Promise<void> | null = null
  let flushTimer: ReturnType<typeof setTimeout> | null = null
  const listeners = new Set<() => void>()
  const views = new Map<string, ReturnType<typeof makeView>>()
  let revision = 0

  function emit(): void { listeners.forEach((l) => l()) }
  const same = (a: Record<string, string>, b: Record<string, string>): boolean => JSON.stringify(a) === JSON.stringify(b)

  // 명시적 새로고침은 저장 전 초안을 버리지 않으며, 뒤늦게 도착한 응답도 편집을 덮지 않는다.
  function ensureEnvLoaded(): Promise<void> {
    if (loaded) return loaded
    loadStatus = 'loading'
    const requestRevision = revision
    loaded = environmentsApi.list().then(list => {
      if (requestRevision === revision) {
        serverSnapshot = Object.assign(Object.create(null), Object.fromEntries(list.map(e => [e.name, e.vars])))
        envs = structuredClone(serverSnapshot)
      }
      loadStatus = 'ready'
      emit()
    }).catch(error => {
      loadStatus = 'error'
      loaded = null
      emit()
      throw error
    })
    emit()
    return loaded
  }

  async function refreshEnvStore(): Promise<void> {
    if (loadStatus === 'loading') return ensureEnvLoaded()
    if (hasUnstoredChanges() || saveStatus !== 'saved') {
      throw new Error('편집한 환경을 저장한 뒤 새로고침하세요.')
    }
    loaded = null
    return ensureEnvLoaded()
  }

  /** 변경분을 서버에 반영(디바운스) — 추가/변경=PUT, 삭제=DELETE. 실패는 토스트 + 스냅샷 유지(다음 편집에서 재시도). */
  function scheduleFlush(): void {
    saveStatus = 'pending'; emit()
    if (flushTimer) clearTimeout(flushTimer)
    flushTimer = setTimeout(() => { flushTimer = null; void flushEnvStore() }, 400)
  }
  let flushing: Promise<void> | null = null
  async function flush(): Promise<void> {
    if (flushing) { await flushing; return }
    if (saveStatus === 'saved' && !hasUnstoredChanges()) return
    saveStatus = 'saving'; emit()
    flushing = (async () => {
      const want = structuredClone(envs)
      const ops: Promise<unknown>[] = []
      for (const [name, vars] of Object.entries(want)) {
        if (!Object.hasOwn(serverSnapshot, name) || !same(serverSnapshot[name], vars)) {
          ops.push(environmentsApi.put(name, vars).then(() => { serverSnapshot[name] = { ...vars } }))
        }
      }
      for (const name of Object.keys(serverSnapshot)) {
        if (!Object.hasOwn(want, name)) ops.push(environmentsApi.remove(name).then(() => { delete serverSnapshot[name] }))
      }
      if (ops.length === 0) { saveStatus = 'saved'; return }
      const results = await Promise.allSettled(ops)
      const failed = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[]
      saveStatus = failed.length ? 'error' : hasUnstoredChanges() ? 'pending' : 'saved'
      if (failed.length) {
        const msg = (failed[0].reason as { response?: { data?: { message?: string } } })?.response?.data?.message
        toast(`환경 저장 실패(${failed.length}건) — ${msg ?? '서버에 반영되지 않았습니다'}`, 'error')
      }
    })().finally(() => { flushing = null; emit() })
    await flushing
  }

  function hasUnstoredChanges(): boolean {
    return Object.entries(envs).some(([name, vars]) => !Object.hasOwn(serverSnapshot, name) || !same(serverSnapshot[name], vars)) || Object.keys(serverSnapshot).some(name => !Object.hasOwn(envs, name))
  }

  /** 호출 도중 들어온 변경까지 저장 완료를 기다린다. 실패 시 초안을 유지하고 재시도를 기다린다. */
  async function flushEnvStore(): Promise<void> {
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null }
    do {
      await flush()
      if (saveStatus === 'error') return
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null }
    } while (hasUnstoredChanges())
    saveStatus = 'saved'; emit()
  }

  async function renameEnv(from: string, to: string): Promise<void> {
    const name = to.trim()
    if (!name || name === from || !Object.hasOwn(envs, from)) return
    if (Object.hasOwn(envs, name)) { toast('같은 이름의 환경이 이미 있습니다.', 'error'); return }
    await flushEnvStore()
    if (saveStatus !== 'saved') return
    try {
      await environmentsApi.rename(from, name)
      const renamed = (record: EnvStore['envs']) => Object.fromEntries(
        Object.entries(record).map(([k, v]) => [k === from ? name : k, v])
      )
      serverSnapshot = Object.assign(Object.create(null), renamed(serverSnapshot))
      envs = renamed(envs)
      revision++
      for (const view of views.values()) if (view.getEnvStore().active === from) view.remember(name)
      emit()
    } catch (e) {
      toast(`이름 변경 실패 — ${(e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? '서버 오류'}`, 'error')
    }
  }

  function makeView(scope: string) {
    const legacy = `fl:env:active:${key}`
    const storage = scope ? `${legacy}:scope:${scope}` : legacy
    let active: string | null = null
    try {
      const saved = localStorage.getItem(storage)
      if (scope && saved == null && localStorage.getItem(`fl:env:source:${scope}`) === origin) {
        // 기존에 이 출처를 명시했던 공간에서만 이전 선택을 한 번 가져온다.
        active = localStorage.getItem(legacy) || null
        localStorage.setItem(storage, active ?? '')
      } else active = saved || null
    } catch { /* 브라우저 저장소를 못 쓰더라도 메모리 선택은 유지한다. */ }
    let snapshot: EnvStore = { active, envs }
    function getEnvStore(): EnvStore {
      if (snapshot.active !== active || snapshot.envs !== envs) snapshot = { active, envs }
      return snapshot
    }
    function remember(next: string | null) {
      active = next
      try { localStorage.setItem(storage, next ?? '') } catch { /* private mode */ }
    }
    function setActiveEnv(next: string | null) {
      if (next && !Object.hasOwn(envs, next)) return
      remember(next || null)
      emit()
    }
    function setEnvStore(next: EnvStore) {
      if (loadStatus !== 'ready') { toast('환경 목록을 불러온 후 편집하세요.', 'error'); return }
      const changed = next.envs !== envs
      envs = next.envs
      if (active !== next.active) remember(next.active && Object.hasOwn(envs, next.active) ? next.active : null)
      if (changed) { revision++; scheduleFlush() }
      else emit()
    }
    async function prepareForRun(nameOverride?: string | null): Promise<void> {
      try { await ensureEnvLoaded() } catch { throw new Error('환경 변수를 불러오지 못했습니다. 연결을 확인한 후 다시 실행하세요.') }
      await flushEnvStore()
      if (saveStatus !== 'saved') throw new Error('환경 변수 변경을 저장하지 못했습니다. 환경 관리에서 다시 저장한 후 실행하세요.')
      const name = nameOverride === undefined ? active : nameOverride
      if (name && !Object.hasOwn(envs, name)) throw new Error(`${origin === 'server' ? '서버' : '내 PC'}에 ‘${name}’ 환경이 없습니다. 실행 환경을 다시 선택하세요.`)
    }
    function activeEnvVars(): Record<string, string> {
      if (!active || !Object.hasOwn(envs, active)) return {}
      return Object.fromEntries(Object.entries(envs[active]).filter(([k]) => k.trim()))
    }
    return {
      origin, remember, hasUnstoredChanges, prepareForRun, ensureEnvLoaded, refreshEnvStore,
      getLoadStatus: () => loadStatus, getSaveStatus: () => saveStatus, flushEnvStore,
      getEnvStore, setEnvStore, renameEnv, activeEnvVars, activeEnvName: () => active,
      activeEnvSource: () => origin, setActiveEnv,
      subscribe: (cb: () => void) => {
        listeners.add(cb)
        void ensureEnvLoaded().catch(() => {})
        return () => { listeners.delete(cb) }
      },
    }
  }

  return {
    hasUnstoredChanges,
    view(scope: string) {
      let view = views.get(scope)
      if (!view) { view = makeView(scope); views.set(scope, view) }
      return view
    },
  }
}

export function createEnvironment(api: WorkspaceApi, key: string, origin?: WorkspaceOrigin) {
  return createCatalog(api, key, origin).view('')
}

const stores = new Map<string, ReturnType<typeof createCatalog>>()
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('beforeunload', event => {
  if (![...stores.values()].some(store => store.hasUnstoredChanges())) return
  event.preventDefault(); event.returnValue = ''
})
const sources = new Map<string, WorkspaceOrigin>()
const sourceListeners = new Set<() => void>()
export function useEnvironmentSource() {
  const { scopeKey, current, desktop } = useWorkspace()
  const key = `fl:env:source:${scopeKey}`
  const get = () => {
    if (desktop === false) return 'server' as const
    if (!sources.has(key)) {
      let saved: string | null = null
      try { saved = localStorage.getItem(key) } catch { /* private mode */ }
      sources.set(key, saved === 'local' || saved === 'server' ? saved : current.origin)
    }
    return sources.get(key)!
  }
  const origin = useSyncExternalStore(callback => { sourceListeners.add(callback); return () => { sourceListeners.delete(callback) } }, get)
  return { origin, setOrigin: (next: WorkspaceOrigin) => {
    if (desktop === false && next === 'local') return
    sources.set(key, next)
    try { localStorage.setItem(key, next) } catch { /* private mode */ }
    sourceListeners.forEach(callback => callback())
  } }
}
export function useEnvironment(origin?: WorkspaceOrigin) {
  const scope = useWorkspace()
  const { agentApi } = scope
  const selection = useEnvironmentSource()
  const target = origin ?? selection.origin
  const workspaceId = target === 'local' ? (scope.workspaces.find(space => space.origin === 'local')?.id ?? 'local') : 'public'
  const identity = scope.remoteKey.replace(/:(?:true|false)$/, '')
  const key = `${target}:${target === 'server' ? identity : 'pc'}:${workspaceId}`
  const api = useMemo(() => agentApi(target, workspaceId), [agentApi, target, workspaceId])
  let store = stores.get(key)
  if (!store) { store = createCatalog(api, key, target); stores.set(key, store) }
  return store.view(scope.scopeKey)
}
const detached = () => () => {}
const unavailableEnvs: EnvStore['envs'] = {}
function useSourceSubscription(store: ReturnType<typeof createEnvironment>) {
  const scope = useWorkspace()
  const available = store.origin === 'server' ? scope.connected : scope.desktop !== false && (scope.current.origin === 'local' || scope.workspaces.some(w => w.origin === 'local'))
  return available ? store.subscribe : detached
}
export function useEnvStore(origin?: WorkspaceOrigin): EnvStore {
  const store = useEnvironment(origin)
  const subscribe = useSourceSubscription(store)
  const snapshot = useSyncExternalStore(subscribe, store.getEnvStore)
  // 연결이 끊긴 동안에는 화면·자동완성에 서버 값을 제공하지 않는다. 미저장 초안은 계정별로 유지한다.
  return useMemo(() => subscribe === detached ? { active: snapshot.active, envs: unavailableEnvs } : snapshot, [snapshot, subscribe])
}

export function useEnvironmentSaveStatus(origin?: WorkspaceOrigin) { const store = useEnvironment(origin); return useSyncExternalStore(useSourceSubscription(store), store.getSaveStatus) }

export function useEnvironmentLoadStatus(origin?: WorkspaceOrigin) { const store = useEnvironment(origin); return useSyncExternalStore(useSourceSubscription(store), store.getLoadStatus) }

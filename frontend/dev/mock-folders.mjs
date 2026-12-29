import { createHash, randomUUID } from 'node:crypto'

// In-memory counterpart to FolderDelivery for dev:mock. It never starts a listener.
export function mockFolderDelivery(state, ws, method, folderId, finish, body) {
  const {flows, folders, mocks, origin, versions, version, fail, executions, triggers} = state
  const here = items => items.filter(i => i.workspaceId === ws)
  const invalid = () => fail(400, '폴더 구성과 대상 공간을 확인하세요.')
  const stamp = new Date().toISOString()
  const pack = () => {
    const root = here(folders).find(f => f.id === folderId) ?? invalid()
    const tree = [root], ids = new Set([folderId])
    for (const f of tree) {
      for (const c of here(folders)) if (c.parentId === f.id && !ids.has(c.id)) {
        tree.push(c)
        ids.add(c.id)
      }
    }
    const entries = items => here(items).filter(i => ids.has(i.folderId)).map(i => ({
      name:i.name, folderRef:i.folderId, sourceId:i.id, sourceVersion:i.currentVersion,
      ...(i.graph ? {graph:i.graph, description:i.description} : {kind:i.kind, enabled:i.enabled, slug:i.slug, spec:i.spec}),
    }))
    const data = {kind:'flowlink-workspace', version:1, rootRef:folderId, name:root.name, origin, space:ws,
      folders:tree.map(f => ({ref:f.id, name:f.name, parentRef:f === root ? undefined : f.parentId})),
      flows:entries(flows), mocks:entries(mocks), sourceParent:root.parentId,
    }
    return {data:structuredClone(data), revision:createHash('sha256').update(JSON.stringify(data)).digest('hex')}
  }
  if (method === 'GET' && folderId && !finish) return pack()
  if (method === 'POST' && folderId && finish === 'finish') {
    const {data,revision} = pack()
    const move = new Set(data.flows.map(f=>f.sourceId))
    const slugs = new Set(data.mocks.map(m=>m.slug))
    if (body.confirm !== true || body.revision !== revision ||
        triggers.some(t=>t.enabled && move.has(t.flowId)) ||
        executions.some(e=>move.has(e.flowId) && ['WAITING','PENDING','RUNNING'].includes(e.status)) ||
        here(flows).some(f=>!move.has(f.id) && f.graph.nodes.some(n=>slugs.has(n.agentMock)))) {
      fail(409,'원본이 바뀌었거나 사용 중이어서 유지했습니다.')
    }
    for (const [list,refs] of [[flows,data.flows],[mocks,data.mocks],[folders,data.folders]]) {
      const ids = new Set(refs.map(f=>f.sourceId ?? f.ref))
      for (let i=list.length-1; i>=0; i--) if (list[i].workspaceId===ws && ids.has(list[i].id)) {
        versions.delete(list[i].id)
        list.splice(i,1)
      }
    }
    return {removed:true}
  }
  if (method !== 'POST' || folderId) invalid()
  const data = structuredClone(body.data)
  if (!data?.rootRef || data.kind !== 'flowlink-workspace' || ![data.flows,data.mocks,data.folders].every(Array.isArray) ||
      data.folders[0]?.ref !== data.rootRef || (body.parentId && !here(folders).some(f=>f.id===body.parentId))) invalid()
  const ids = new Map(), addresses = new Map(), warnings = []
  const used = new Set(here(mocks).map(m=>m.slug))
  const incoming = data.folders.map((f,i)=>{
    if (!f?.ref || ids.has(f.ref) || (i ? !ids.has(f.parentRef) : f.parentRef != null)) invalid()
    const id = randomUUID()
    ids.set(f.ref,id)
    return {id, name:f.name, workspaceId:ws, parentId:i ? ids.get(f.parentRef) : body.parentId ?? null, createdAt:stamp}
  })
  const item = entry => {
    if (!ids.has(entry?.folderRef)) invalid()
    return {id:randomUUID(), name:entry.name, folderId:ids.get(entry.folderRef), workspaceId:ws,
      createdAt:stamp, updatedAt:stamp, currentVersion:1, myRole:'OWNER'}
  }
  const servers = data.mocks.map(m=>{
    if (!/^[a-z0-9-]{3,40}$/.test(m?.slug ?? '') || addresses.has(m.slug) || !['HTTP','TCP','CUSTOM'].includes(m.kind)) invalid()
    let slug = m.slug, n = 1
    while (used.has(slug)) {
      const postfix = '-' + (++n)
      slug = m.slug.slice(0,40-postfix.length) + postfix
    }
    used.add(slug)
    addresses.set(m.slug,slug)
    if (slug!==m.slug) warnings.push('Mock 주소 변경 · '+m.slug+' → '+slug)
    const tcp = m.kind==='TCP' || !!m.spec?.tcp
    if (tcp) warnings.push('TCP Mock은 포트를 확인한 뒤 켜세요.')
    return {...item(m), slug, kind:m.kind, spec:m.spec ?? {routes:[]}, enabled:!tcp && m.enabled!==false}
  })
  const workflows = data.flows.map(f=>{
    if (!Array.isArray(f?.graph?.nodes) || !Array.isArray(f.graph.edges)) invalid()
    for (const n of f.graph.nodes) {
      if (!n?.type) invalid()
      if (!n.agentMock || (n.executionAgent ?? data.origin)!==data.origin || (n.agentWorkspaceId ?? data.space)!==data.space) continue
      if (!addresses.has(n.agentMock)) { warnings.push('폴더 밖의 Mock 연결을 확인하세요.'); continue }
      n.agentMock = addresses.get(n.agentMock)
      n.executionAgent = origin
      delete n.agentWorkspaceId
    }
    return {...item(f), description:f.description, graph:f.graph}
  })
  folders.push(...incoming)
  mocks.push(...servers)
  flows.push(...workflows)
  for (const i of [...servers,...workflows]) versions.set(i.id,[version(i,i.graph ?? i.spec)])
  return {id:ids.get(data.rootRef), folders:incoming.length, flows:workflows.length, mocks:servers.length, warnings}
}

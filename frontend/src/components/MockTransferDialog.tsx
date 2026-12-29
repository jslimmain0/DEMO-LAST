import type { WorkspaceApi } from '../api/client'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { parseFolderFile, readJsonFile, type FolderFile } from '../work/folderFile'
import { reportImport } from '../work/reportImport'
import { FolderFileSummary } from '../work/FolderFileSummary'
import { MockFolderSelect } from '../work/MockFolders'
import { useQuery } from '@tanstack/react-query'
import { useWorkspace } from '../app/WorkspaceContext'
import { mockLocation } from '../lib/mockCatalog'
import type { MockFleetServer, MockServerDetail, MockServerSpec } from '../api/types'
import { AppIcon } from './AppIcon'

import { apiErrorMessage } from '../lib/apiError'
import { isValidSlug, nextSlugCandidate, parseMockBundle, prepareImportedSpec, prepareMockCopy, serializeMockBundle, toMockBundle } from '../lib/mockTransfer'
import type { MockBundle } from '../lib/mockTransfer'
import { Modal } from './Modal'
import { toast } from './toast'
import { ui } from '../design/ui'

/** Mock 한 개 내보내기 — JSON 텍스트 복사/파일 다운로드. */
export function MockExportDialog({ mock, spec, onClose }: { mock: MockServerDetail; spec?: MockServerSpec; onClose: () => void }) {
  const text = serializeMockBundle(toMockBundle({ name: mock.name, slug: mock.slug, kind: mock.kind, spec: spec ?? mock.spec }))
  const [copied, setCopied] = useState(false)
  const copy = () => {
    navigator.clipboard?.writeText(text).then(() => { setCopied(true); toast('클립보드에 복사했습니다.', 'ok') }).catch(() => toast('복사 실패 — 텍스트를 직접 선택하세요.', 'error'))
  }
  const download = () => {
    const blob = new Blob([text], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href = url; a.download = `mock-${mock.slug}.json`; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <Modal onClose={onClose} ariaLabel="Mock 내보내기" width={640}>
      <div style={{ padding: 20, display: 'grid', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
          <h3 style={h3}>Mock 내보내기</h3>
          <span style={{ fontSize: 12, color: 'var(--fl-text-muted)' }}>{mock.name} · {mock.slug}</span>
          <button style={{ ...ui.close, marginLeft: 'auto' }} onClick={onClose} aria-label="닫기" title="닫기"><AppIcon name="close" size={16} /></button>
        </div>
        <textarea readOnly value={text} onFocus={(e) => e.currentTarget.select()} style={area} aria-label="내보내기 JSON" />
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button style={primaryBtn} onClick={copy}>{copied ? '✓ 복사됨' : '⧉ 전체 복사'}</button>
          <button style={miniBtn} onClick={download}>⬇ 파일 다운로드</button>
          <span style={{ fontSize: 12, color: 'var(--fl-text-muted)' }}>{text.length.toLocaleString()}자</span>
        </div>
      </div>
    </Modal>
  )
}

/** Read from the source once. A destination switch must never retarget the source request. */
export function MockCopyDialog({ source, spaces, onClose, onCopied }: {
  source: MockFleetServer
  spaces: { id:string; name:string }[]
  onClose: () => void
  onCopied: (id:string, space:string) => void
}) {
  const { agentApi, remoteKey } = useWorkspace()
  const [destination, setDestination] = useState(source.workspaceId)
  const [folderId, setFolderId] = useState('')
  const target = mockLocation(destination)
  const api = useMemo(() => agentApi(target.origin, target.id), [agentApi, target.origin, target.id])
  const from = mockLocation(source.workspaceId)
  const detail = useQuery({
    queryKey: ['mock-copy', remoteKey, source.workspaceId, source.id],
    queryFn: () => agentApi(from.origin, from.id).mocksApi.get(mockLocation(source.id).id),
    gcTime: 0, retry: false, refetchOnWindowFocus: false,
  })
  if (!detail.data) return <Modal ariaLabel="Mock 복사" onClose={onClose} width={460}>
    <div style={{padding:24}}>
      {detail.isError ? <p role="alert">{apiErrorMessage(detail.error)}</p> : <p role="status">Mock 확인 중…</p>}
      <button type="button" style={miniBtn} onClick={onClose}>닫기</button>
    </div>
  </Modal>
  const destinations = spaces.map(w => ({id:w.id, name:w.id.startsWith('server:') ? '서버 · ' + w.name : w.name}))
  return <MockImportDialog copyFrom={{detail:detail.data, space:source.workspaceId}} api={api} workspaceId={target.id} destination={destination}
    spaces={destinations} selectSpace={id=>{setDestination(id);setFolderId('')}} folderId={folderId}
    selectFolder={setFolderId} onClose={onClose} onImported={id=>onCopied(id,destination)} onFolder={onClose}/>
}

export function MockImportDialog({ copyFrom, api, workspaceId, destination, spaces, selectSpace, folderId, selectFolder, onClose, onImported, onFolder }: {
  copyFrom?: { detail: MockServerDetail; space: string }
  api: WorkspaceApi
  workspaceId: string
  destination: string
  spaces: {id: string; name: string}[]
  selectSpace: (id: string) => void
  folderId: string
  selectFolder: (id: string) => void
  onClose: () => void
  onImported: (id: string) => void
  onFolder: (id: string) => void
}) {
  const { mocksApi } = api
  const inputFile = useRef<HTMLInputElement>(null)
  const [folder, setFolder] = useState<FolderFile>()
  const [reading, setReading] = useState(false)
  const [checkError, setCheckError] = useState(false)
  const [retry, setRetry] = useState(0)
  const locked = useRef(false)
  const allowed = spaces.some(w => w.id === destination)
  const [text, setText] = useState('')
  const [bundle, setBundle] = useState<MockBundle | null>(() => copyFrom ? toMockBundle(copyFrom.detail) : null)
  const copy = copyFrom && bundle ? prepareMockCopy(bundle.spec, copyFrom.space, destination) : undefined
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState(copyFrom?.detail.name ?? '')
  const [customSlug, setCustomSlug] = useState<string>()
  const [suffix, setSuffix] = useState(1)
  const original = bundle?.slug ?? ''
  const slug = customSlug ?? (suffix === 1 ? original : nextSlugCandidate(original, suffix))
  const [slugTaken, setSlugTaken] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)

  const reset = () => {
    setError(null)
    setBundle(null)
    setFolder(undefined)
    setSlugTaken(null)
    setCheckError(false)
  }
  const parse = (value: string) => {
    reset()
    try {
      const data = parseFolderFile(value)
      if (data) { setFolder(data); return }
      const p = parseMockBundle(value)
      if (!p.ok) { setError(p.error); return }
      setBundle(p.bundle)
      setName(p.bundle.name || p.bundle.slug)
      setCustomSlug(undefined)
      setSuffix(1)
    } catch (e) { setError(apiErrorMessage(e)) }
  }
  const read = async (file: File) => {
    setReading(true)
    try {
      const value = await readJsonFile(file)
      setText(value)
      parse(value)
    } catch (e) { setError(apiErrorMessage(e)) }
    finally { setReading(false) }
  }
  const slugFormatOk = isValidSlug(slug)
  useEffect(() => {
    setSlugTaken(null)
    setCheckError(false)
    if (!bundle || !slugFormatOk) return
    let active = true
    const t = setTimeout(() => {
      mocksApi.slugCheck(slug).then((r) => {
        if (!active) return
        if (!r.available && customSlug == null && suffix < 9) setSuffix(suffix + 1)
        else setSlugTaken(!r.available)
      }).catch(() => { if (active) setCheckError(true) })
    }, 300)
    return () => { active = false; clearTimeout(t) }
  }, [slug, slugFormatOk, bundle, mocksApi, retry, suffix, customSlug])

  const doImport = async () => {
    if (locked.current || !allowed || (!folder && (!bundle || !slugFormatOk || slugTaken !== false))) return
    locked.current = true
    setError(null)
    setBusy(true)
    try {
      if (folder) {
        const receipt = await api.workspacesApi.receive(folder, folderId || null)
        reportImport(receipt)
        onFolder(receipt.id)
        onClose()
        return
      }
      if (!bundle) return
      const inactive = !!copyFrom || !!bundle.spec.tcp
      const created = await mocksApi.create({ name: name.trim() || slug, slug, type: bundle.type, workspaceId,
        folderId: folderId || null, ...(inactive ? {enabled:false} : {}) })
      const prepared = copy ?? prepareImportedSpec(bundle.spec, { disableTcp: true })
      try {
        // 이전 서버가 생성 요청의 enabled를 무시하면 정의를 쓰기 전에 꺼 둔다.
        if (inactive && created.enabled !== false) await mocksApi.update(created.id, { enabled: false })
        await mocksApi.updateSpec(created.id, prepared.spec)
      } catch (e) {
        // spec 저장 실패(포트 충돌 등)면 빈 mock 이 남지 않게 정리
        try { await mocksApi.remove(created.id) }
        catch { throw new Error(`${apiErrorMessage(e)} · 생성한 Mock(${slug})을 정리하지 못했습니다. 대상 목록에서 확인하세요.`) }
        throw e
      }
      const message = copyFrom ? 'Mock을 복사했습니다. 확인 후 켜세요.' : `Mock '${name.trim() || slug}'을 가져왔습니다.`
      toast(message + (prepared.warnings.length ? ' ' + prepared.warnings.join(' ') : ''), prepared.warnings.length ? 'info' : 'ok')
      onImported(created.id)
      onClose()
    } catch (e) {
      setError(apiErrorMessage(e, copyFrom ? '복사하지 못했습니다.' : '가져오기에 실패했습니다'))
    } finally {
      locked.current = false
      setBusy(false)
    }
  }

  return (
    <Modal onClose={() => { if (!locked.current) onClose() }} ariaLabel={copyFrom ? 'Mock 복사' : 'Mock 가져오기'} width={570} closeOnBackdrop={false}>
      <div style={{ padding: 24, display: 'grid', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h3 style={h3}>{copyFrom ? 'Mock 복사' : folder ? '폴더 가져오기' : 'Mock 가져오기'}</h3>
          <button style={{ ...ui.close, marginLeft: 'auto' }} disabled={busy} onClick={onClose} aria-label="닫기" title="닫기"><AppIcon name="close" size={16} /></button>
        </div>
        {!bundle && !folder ? <>
          <input hidden type="file" ref={inputFile} accept=".json,application/json" onChange={e=>{
            const file=e.currentTarget.files?.[0]
            e.currentTarget.value=''
            if (file) void read(file)
          }}/>
          <div className="mf-import-file">
            <button style={primaryBtn} disabled={reading} onClick={()=>inputFile.current?.click()}><AppIcon name="upload" size={15}/> JSON 파일 선택</button>
            <span>Mock 한 개 또는 폴더 전체</span>
          </div>
          <textarea value={text} disabled={reading} onChange={e=>{setText(e.target.value); setError(null)}} placeholder="또는 JSON 붙여넣기" style={{...area, height: 120}} aria-label="가져오기 JSON"/>
          {!!text.trim() && <button style={miniBtn} disabled={reading} onClick={()=>parse(text)}>붙여넣은 내용 확인</button>}
        </> : <>
          <div className="mf-import-target">
            <label>저장 위치<select className="mf-select" aria-label={copyFrom?'복사할 워크스페이스':'가져올 워크스페이스'} disabled={busy || spaces.length===1} value={destination} onChange={e=>{setSlugTaken(null); setSuffix(1); selectSpace(e.target.value)}}>
              {spaces.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}
            </select></label>
            <label>{folder?'상위 폴더':'폴더'}<MockFolderSelect label={copyFrom?'복사할 폴더':'가져올 폴더'} workspace={destination} disabled={busy} value={folderId} onChange={selectFolder} rootLabel={folder?'최상위':'미분류'}/></label>
          </div>
          {folder ? <FolderFileSummary data={folder}/> : bundle && <>
            <div style={{ fontSize: 13, color: 'var(--fl-text-muted)' }}>
              {bundle.type} · 라우트 {bundle.spec.routes?.length ?? 0}{bundle.spec.tcp ? ` · TCP :${bundle.spec.tcp.port ?? '?'}(꺼진 상태로 가져옴)` : ''}{bundle.spec.codec ? ' · 코덱 포함' : ''}
            </div>
            {copy?.warnings.map(w => <small key={w} role="status">{w}</small>)}
            <label style={lbl}>이름<input style={input} disabled={busy} value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label style={lbl}>slug
              <span style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', flex: 1 }}>
                <input style={{ ...input, width: '100%', fontFamily: 'var(--fl-font-mono)', paddingRight: 84, borderColor: slugTaken === true ? 'var(--fl-fail)' : undefined }} value={slug} disabled={busy} onChange={(e) => { const next=e.target.value.toLowerCase(); if (next !== slug) { setSlugTaken(null); setCustomSlug(next) } }}
                  onKeyDown={(e) => { if (e.key === 'Enter') void doImport() }} />
                {slugFormatOk && slugTaken !== null && (
                  <span style={{ position: 'absolute', right: 10, fontSize: 11, fontWeight: 700, pointerEvents: 'none', color: slugTaken ? 'var(--fl-fail)' : 'var(--fl-ok)' }}>{slugTaken ? '✕ 사용 중' : '✓ 사용 가능'}</span>
                )}
              </span>
            </label>
            {!slugFormatOk && <span style={{ fontSize: 12, color: 'var(--fl-fail)' }}>slug 는 소문자·숫자·하이픈 3~40자</span>}
            {checkError && <button style={miniBtn} onClick={()=>setRetry(n=>n+1)}>주소 확인 실패 · 다시 확인</button>}
          </>}
          <div className="wk-actions">
            {copyFrom ? <small>직접 입력한 값이 포함됩니다. 복사본은 꺼진 상태로 저장됩니다.</small> :
              <button style={miniBtn} disabled={busy} onClick={()=>{reset();setText('')}}>다시 선택</button>}
            <button style={primaryBtn} disabled={busy || !allowed || (!folder && (!slugFormatOk || slugTaken !== false))} onClick={()=>void doImport()}>
              {busy ? (copyFrom ? '복사 중…' : '가져오는 중…') : copyFrom ? '복사하기' : folder ? '폴더 가져오기' : '가져오기'}
            </button>
          </div>
        </>}
        {error && <span role="alert" style={{ fontSize: 13, color: 'var(--fl-fail)' }}>{error}</span>}
      </div>
    </Modal>
  )
}

/** 편집기 안 — 붙여넣은 번들의 spec 으로 현재 Mock 의 spec 을 덮어쓴다(미저장 편집 상태로 반영, 저장은 사용자가). */
export function MockReplaceSpecDialog({ onClose, onReplace }: { onClose: () => void; onReplace: (spec: MockServerSpec, warnings: string[]) => void }) {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<MockBundle | null>(null)
  const parse = () => {
    const p = parseMockBundle(text)
    if (!p.ok) { setError(p.error); return }
    setError(null); setPending(p.bundle)
  }
  return (
    <Modal onClose={onClose} ariaLabel="Mock 가져오기(덮어쓰기)" width={640} closeOnBackdrop={false}>
      <div style={{ padding: 20, display: 'grid', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
          <h3 style={h3}>가져오기 (현재 Mock 덮어쓰기)</h3>
          <button style={{ ...ui.close, marginLeft: 'auto' }} onClick={onClose} aria-label="닫기" title="닫기"><AppIcon name="close" size={16} /></button>
        </div>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--fl-text-muted)' }}>붙여넣은 번들의 라우트·TCP·코덱으로 이 Mock 의 정의를 <b>교체</b>합니다(이름/slug 는 유지). 저장 전까지는 미저장 편집 상태라 되돌릴 수 있습니다.</p>
        <textarea autoFocus value={text} onChange={(e) => { setText(e.target.value); setPending(null) }} placeholder='{"kind":"flowlink-mock", …}' style={area} aria-label="가져오기 JSON" />
        {error && <span style={{ fontSize: 13, color: 'var(--fl-fail)' }}>{error}</span>}
        {pending ? (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: 10, border: '1px solid var(--fl-fail)', borderRadius: 'var(--fl-radius-sm)' }}>
            <span style={{ fontSize: 13 }}>라우트 {pending.spec.routes?.length ?? 0}{pending.spec.tcp ? ` · TCP :${pending.spec.tcp.port ?? '?'}` : ''}{pending.spec.codec ? ' · 코덱' : ''} — 현재 정의를 교체할까요?</span>
            <button style={{ ...primaryBtn, marginLeft: 'auto', background: 'var(--fl-fail)' }} onClick={() => {
              const prepared = prepareImportedSpec(pending.spec, { disableTcp: true })
              onReplace(prepared.spec, prepared.warnings); onClose()
            }}>교체</button>
            <button style={miniBtn} onClick={() => setPending(null)}>취소</button>
          </div>
        ) : (
          <div><button style={primaryBtn} disabled={!text.trim()} onClick={parse}>검사 →</button></div>
        )}
      </div>
    </Modal>
  )
}

const h3: CSSProperties = { margin: 0, fontFamily: 'var(--fl-font-head)', fontSize: 16 }
const area: CSSProperties = { width: '100%', minHeight: 220, boxSizing: 'border-box', padding: 10, fontFamily: 'var(--fl-font-mono)', fontSize: 12, border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', background: 'var(--fl-surface-2)', color: 'var(--fl-text)', resize: 'vertical' }
const lbl: CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }
const input: CSSProperties = { flex: 1, padding: '7px 10px', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', background: 'var(--fl-surface)', color: 'var(--fl-text)', fontSize: 13 }
const primaryBtn: CSSProperties = { ...ui.primary }
const miniBtn: CSSProperties = { ...ui.mini }

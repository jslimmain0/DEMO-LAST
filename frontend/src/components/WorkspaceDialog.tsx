import { usePermissions } from '../auth/AuthContext'
import { useApi, useWorkspace } from '../app/WorkspaceContext'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import type { CSSProperties } from 'react'
import { useState } from 'react'

import type { WorkspaceImportResult, WorkspaceView } from '../api/client'
import { Modal } from './Modal'
import { toast } from './toast'
import { matchesCatalog } from '../lib/catalog'
import { ui } from '../design/ui'

/**
 * 워크스페이스 관리 다이얼로그 — 현재 워크스페이스의 멤버·롤(OWNER 만 편집).
 * 전역 사용자 관리(가입 승인·전역 롤)는 관리 콘솔(/admin) 단일 진입점 — 여기 있던 열화 복제 탭은 제거.
 */
export function WorkspaceDialog({ current, onClose, onDeleted }: {
  current: WorkspaceView
  onClose: () => void
  onDeleted: () => void
}) {
  const { adminApi } = useApi()

  const me = useQuery({ queryKey: ['admin', 'me'], queryFn: adminApi.me })
  const scope = useWorkspace()
  const { canEdit } = usePermissions()
  const local = scope.current.origin === 'local'
  const hasAccess = scope.workspaces.some(w => w.origin === scope.current.origin && w.id === current.id)
  const unavailable = scope.loading ? '권한 확인 중…'
    : !local && !scope.connected ? '회사 서버에 연결한 뒤 권한을 확인하세요.'
    : (local ? scope.localStatus !== 'ready' : scope.remoteError) ? '공간 정보를 불러오지 못했습니다.'
    : !hasAccess ? '이 공간에 접근할 수 없습니다.' : null
  const canWrite = canEdit && (current.myRole === 'OWNER' || current.myRole === 'EDITOR')
  const canManage = current.kind === 'TEAM' && current.canManage && canWrite
  const access = !canWrite ? '읽기 전용' : canManage ? '팀 관리 · 편집 가능' : '편집 가능'
  const location = local ? '내 PC · 개인 공간' : current.kind === 'PUBLIC' ? '회사 서버 · 공용 공간' : '회사 서버 · 팀 공간'

  return (
    <Modal onClose={onClose} ariaLabel="워크스페이스 관리" width={640} card={{ padding: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '16px 20px 12px', borderBottom: '1px solid var(--fl-border)' }}>
        <strong style={{ fontSize: 16 }}>워크스페이스 관리</strong>
        <span title={current.name} style={{ fontSize: 13, color: 'var(--fl-text-muted)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {current.name}
        </span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 4, alignItems: 'center' }}>
          {me.data?.admin && (
            <Link to="/admin" onClick={onClose} style={{ fontSize: 12, color: 'var(--fl-primary)', textDecoration: 'none', fontWeight: 600, marginLeft: 4 }} title="가입 승인·회원·팀·권한 전체 관리">관리 콘솔 →</Link>
          )}
        </div>
        <button onClick={onClose} aria-label="닫기" style={xBtn}>×</button>
      </div>
      <div style={{ padding: '16px 20px 20px', overflowY: 'auto' }}>
        {unavailable ? <p role="status" style={hint}>{unavailable}</p> : <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', fontSize: 14 }}>
            <strong>{location}</strong>
            <span style={{ color: canWrite ? 'var(--fl-primary)' : 'var(--fl-text-soft)' }}>{access}</span>
          </div>
          <p style={{ ...hint, marginTop: 6 }}>{local ? '개인 작업은 이 PC에 저장됩니다.'
            : current.kind === 'PUBLIC' ? '공용 공간에는 별도의 멤버 설정이 없습니다.'
            : canManage ? '멤버를 추가하고 역할을 변경할 수 있습니다.' : '팀 관리자만 멤버와 역할을 변경할 수 있습니다.'}</p>
          {!canWrite && <p style={hint}>{canEdit ? '이 공간에' : '현재 계정에'} 편집 권한이 없어 가져오기를 할 수 없습니다.</p>}
          {current.kind === 'TEAM' && <MembersTab ws={current} canManage={canManage} onDeleted={onDeleted} />}
          <TransferSection ws={current} canWrite={canWrite} />
        </>}
      </div>
    </Modal>
  )
}

/**
 * 워크스페이스 통째 내보내기/가져오기 — 폴더 트리 + 워크플로(현재 그래프) + Mock(spec)을
 * 한 JSON 텍스트로. 파일 없이 **복사/붙여넣기**로 다른 워크스페이스·인스턴스에 옮긴다.
 */
function TransferSection({ ws, canWrite }: { ws: WorkspaceView; canWrite: boolean }) {
  const { workspacesApi } = useApi()

  const qc = useQueryClient()
  const [mode, setMode] = useState<'none' | 'export' | 'import'>('none')
  const [text, setText] = useState('')
  const [copied, setCopied] = useState(false)
  const [result, setResult] = useState<WorkspaceImportResult | null>(null)

  const doExport = useMutation({
    mutationFn: () => workspacesApi.exportBundle(ws.id),
    onSuccess: (bundle) => { setMode('export'); setResult(null); setCopied(false); setText(JSON.stringify(bundle, null, 2)) },
    onError: (e) => toast(errOf(e) ?? '내보내기에 실패했습니다.', 'error'),
  })
  const doImport = useMutation({
    mutationFn: (raw: string) => {
      let parsed: unknown
      try { parsed = JSON.parse(raw) } catch { throw new Error('JSON 형식이 올바르지 않습니다. 내보낸 내용을 모두 붙여넣으세요.') }
      return workspacesApi.importBundle(ws.id, parsed)
    },
    onSuccess: (r) => {
      setResult(r)
      toast(`가져오기 완료 — 폴더 ${r.folders} · 워크플로 ${r.flows} · Mock ${r.mocks}`, 'ok')
      void qc.invalidateQueries({ queryKey: ['flows'] })
      void qc.invalidateQueries({ queryKey: ['folders'] })
      void qc.invalidateQueries({ queryKey: ['mock-servers'] })
      void qc.invalidateQueries({ queryKey: ['admin', 'workspaces'] })
    },
    onError: (e) => toast(errOf(e) ?? (e instanceof Error ? e.message : '가져오기에 실패했습니다.'), 'error'),
  })
  const errOf = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message

  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000) }
    catch { toast('클립보드 복사 실패 — 텍스트를 직접 선택해 복사하세요.', 'error') }
  }

  return (
    <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--fl-border)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 13 }}>데이터 복사</b>
        <span style={{ fontSize: 12, color: 'var(--fl-text-muted)' }}>폴더 · 워크플로 · Mock</span>
        <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 6 }}>
          <button onClick={() => (mode === 'export' ? setMode('none') : doExport.mutate())} disabled={doExport.isPending}
            style={transferBtn(mode === 'export')}>⬆ 내보내기</button>
          <button onClick={() => { setMode(mode === 'import' ? 'none' : 'import'); setText(''); setResult(null) }}
            disabled={!canWrite} title={canWrite ? undefined : '가져오려면 편집 권한이 필요합니다.'}
            style={transferBtn(mode === 'import')}>⬇ 가져오기</button>
        </span>
      </div>

      {mode === 'export' && (
        <div style={{ marginTop: 10 }}>
          <textarea readOnly value={text} onFocus={(e) => e.currentTarget.select()} spellCheck={false}
            style={transferArea} aria-label="내보내기 JSON" />
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
            <button onClick={() => void copy()} style={{ ...addBtn, background: copied ? 'var(--fl-ok)' : 'var(--fl-primary)' }}>
              {copied ? '✓ 복사됨' : '⧉ 전체 복사'}
            </button>
            <span style={{ fontSize: 12, color: 'var(--fl-text-muted)' }}>
              {text.length.toLocaleString()}자 · 대상 공간의 ‘가져오기’에 붙여넣으세요.
            </span>
          </div>
        </div>
      )}

      {mode === 'import' && canWrite && (
        <div style={{ marginTop: 10 }}>
          <textarea value={text} onChange={(e) => setText(e.target.value)} spellCheck={false}
            placeholder='다른 공간에서 내보낸 JSON을 붙여넣으세요.'
            style={transferArea} aria-label="가져오기 JSON" />
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
            <button onClick={() => doImport.mutate(text)} disabled={!text.trim() || doImport.isPending} style={addBtn}>
              {doImport.isPending ? '가져오는 중…' : `"${ws.name}" 으로 가져오기`}
            </button>
            <span style={{ fontSize: 12, color: 'var(--fl-text-muted)' }}>기존 데이터를 유지하고 복사본을 만듭니다.</span>
          </div>
          {result && (
            <div style={{ marginTop: 8, padding: '9px 12px', borderRadius: 'var(--fl-radius-sm)', background: 'color-mix(in srgb, var(--fl-ok) 9%, transparent)', fontSize: 13 }}>
              ✓ 폴더 {result.folders} · 워크플로 {result.flows} · Mock {result.mocks} 가져옴
              {result.warnings.length > 0 && (
                <ul style={{ margin: '6px 0 0', paddingLeft: 18, color: 'var(--fl-text-muted)', fontSize: 12 }}>
                  {result.warnings.map((w, i) => <li key={i}>{w}</li>)}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

const transferBtn = (on: boolean): CSSProperties => ({
  padding: '6px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer',
  border: '1px solid ' + (on ? 'var(--fl-primary)' : 'var(--fl-border)'),
  borderRadius: 'var(--fl-radius-sm)',
  background: on ? 'color-mix(in srgb, var(--fl-primary) 12%, transparent)' : 'transparent',
  color: on ? 'var(--fl-primary)' : 'var(--fl-text)',
})
const transferArea: CSSProperties = {
  width: '100%', height: 180, resize: 'vertical', padding: 10,
  border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)',
  background: 'var(--fl-bg)', color: 'var(--fl-text)',
  fontFamily: 'var(--fl-font-mono)', fontSize: 12, lineHeight: 1.5, boxSizing: 'border-box',
}

const ROLES = ['OWNER', 'EDITOR', 'VIEWER'] as const
const roleDesc: Record<string, string> = { OWNER: '팀 관리자 · 멤버 관리 및 편집', EDITOR: '편집자', VIEWER: '열람자 · 읽기 전용' }

function MembersTab({ ws, canManage, onDeleted }: { ws: WorkspaceView; canManage: boolean; onDeleted: () => void }) {
  const { workspacesApi } = useApi()

  const qc = useQueryClient()
  const members = useQuery({ queryKey: ['workspaces', ws.id, 'members'], queryFn: () => workspacesApi.members(ws.id) })
  const [name, setName] = useState('')
  const [role, setRole] = useState<string>('EDITOR')
  const [armDelete, setArmDelete] = useState(false) // 삭제 2단계 확인(window.confirm 금지 규약)
  const [moveTo, setMoveTo] = useState('')
  const [memberSearch, setMemberSearch] = useState('')
  const [destinationSearch, setDestinationSearch] = useState('')
  const destinations = useQuery({ queryKey: ['workspaces'], queryFn: workspacesApi.list, enabled: canManage })
  const refresh = () => qc.invalidateQueries({ queryKey: ['workspaces', ws.id, 'members'] })
  const errMsg = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message
  const matchingMembers = (members.data ?? []).filter(m => matchesCatalog(memberSearch, [m.username, m.role, roleDesc[m.role]]))
    .sort((a, b) => a.username.localeCompare(b.username, 'ko'))
  const eligibleDestinations = (destinations.data ?? []).filter(w => w.kind === 'TEAM' && w.id !== ws.id && w.myRole !== 'VIEWER')
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'))

  const put = useMutation({
    mutationFn: (v: { username: string; role: string }) => workspacesApi.putMember(ws.id, v.username, v.role),
    onSuccess: () => { refresh(); setName('') },
    onError: (e) => toast(errMsg(e) ?? '멤버 저장에 실패했습니다.', 'error'),
  })
  const remove = useMutation({
    mutationFn: (username: string) => workspacesApi.removeMember(ws.id, username),
    onSuccess: refresh,
    onError: (e) => toast(errMsg(e) ?? '멤버 삭제에 실패했습니다.', 'error'),
  })
  const removeWs = useMutation({
    mutationFn: () => workspacesApi.remove(ws.id, moveTo || undefined),
    onSuccess: () => { toast(moveTo ? '데이터를 원격 팀으로 이관하고 팀을 삭제했습니다.' : '빈 팀을 삭제했습니다.', 'ok') },
    onError: (e) => toast(errMsg(e) ?? '삭제에 실패했습니다.', 'error'),
  })

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input aria-label="워크스페이스 멤버 검색" placeholder="사용자명·역할 검색" value={memberSearch} onChange={e => setMemberSearch(e.target.value)} style={nameInput} /><span role="status" style={hint}>{matchingMembers.length}/{members.data?.length ?? 0}명</span></div>
      {members.isError && <p role="alert" style={{ ...hint, color: 'var(--fl-fail)' }}>멤버를 불러오지 못했습니다. <button onClick={() => void members.refetch()} style={cancelMini}>다시 불러오기</button></p>}
      <div style={{ maxHeight: 280, overflow: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead style={{ position: 'sticky', top: 0, background: 'var(--fl-surface)' }}>
          <tr style={{ textAlign: 'left', color: 'var(--fl-text-muted)', fontSize: 12 }}>
            <th style={th}>사용자</th><th style={th}>역할</th><th style={{ ...th, width: 60 }} />
          </tr>
        </thead>
        <tbody>
          {matchingMembers.map((m) => (
            <tr key={m.username} style={{ borderTop: '1px solid var(--fl-border)' }}>
              <td style={td}><span style={{ fontFamily: 'var(--fl-font-mono)', overflowWrap: 'anywhere' }}>{m.username}</span></td>
              <td style={td}>
                {canManage ? (
                  <select aria-label={`${m.username} 역할`} value={m.role} onChange={(e) => put.mutate({ username: m.username, role: e.target.value })} style={roleSel}>
                    {ROLES.map((r) => <option key={r} value={r}>{roleDesc[r]}</option>)}
                  </select>
                ) : (
                  <span>{roleDesc[m.role] ?? '역할 미확인'}</span>
                )}
              </td>
              <td style={{ ...td, textAlign: 'right' }}>
                {canManage && <button onClick={() => remove.mutate(m.username)} aria-label={`${m.username} 멤버 제외`} style={miniDanger}>제외</button>}
              </td>
            </tr>
          ))}
          {members.data && matchingMembers.length === 0 && (
            <tr><td colSpan={3} style={{ ...td, color: 'var(--fl-text-muted)' }}>{memberSearch ? '검색에 맞는 멤버가 없습니다.' : '멤버가 없습니다.'}</td></tr>
          )}
        </tbody>
      </table>
      </div>
      {canManage && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) put.mutate({ username: name.trim(), role }) }}
            placeholder="GitHub 사용자명"
            aria-label="추가할 사용자명"
            style={nameInput}
          />
          <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="추가할 멤버 역할" style={roleSel}>
            {ROLES.map((r) => <option key={r} value={r}>{roleDesc[r]}</option>)}
          </select>
          <button onClick={() => name.trim() && put.mutate({ username: name.trim(), role })} disabled={!name.trim() || put.isPending} style={addBtn}>+ 추가</button>
        </div>
      )}
      {canManage && (
        <div style={{ marginTop: 8, paddingTop: 12, borderTop: '1px dashed var(--fl-border)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          {eligibleDestinations.length > 8 && <input value={destinationSearch} onChange={e => setDestinationSearch(e.target.value)} aria-label="이관할 팀 검색" placeholder="이관할 팀 이름·ID 검색" style={{ ...nameInput, flexBasis: '100%' }} />}
          <select aria-label="삭제 시 데이터를 이관할 원격 팀" value={moveTo} onChange={e => { setMoveTo(e.target.value); setArmDelete(false) }} style={roleSel}>
            <option value="">빈 팀 삭제 (이관 없음)</option>
            {eligibleDestinations.filter(w => w.id === moveTo || matchesCatalog(destinationSearch, [w.name, w.id])).map(w => <option key={w.id} value={w.id}>{w.name}으로 이관</option>)}
          </select>
          <span style={{ fontSize: 12, color: 'var(--fl-text-muted)' }}>
            {armDelete ? `"${ws.name}" 팀을 정말 삭제할까요? ${moveTo ? '선택한 원격 팀으로 데이터를 이관합니다.' : '빈 팀만 삭제합니다.'}` : '개인·공용 공간으로 자동 이동하지 않습니다.'}
          </span>
          {armDelete ? (
            <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
              <button onClick={() => setArmDelete(false)} style={cancelMini}>취소</button>
              <button onClick={() => removeWs.mutate(undefined, { onSuccess: onDeleted })} disabled={removeWs.isPending} style={{ ...miniDanger, background: 'var(--fl-action-danger-bg)', color: 'var(--fl-action-danger-ink)' }}>정말 삭제</button>
            </span>
          ) : (
            <button onClick={() => setArmDelete(true)} style={{ ...miniDanger, marginLeft: 'auto' }}>워크스페이스 삭제</button>
          )}
        </div>
      )}
    </div>
  )
}


const xBtn: CSSProperties = { ...ui.close, width: 28, height: 28 }
const hint: CSSProperties = { fontSize: 13, color: 'var(--fl-text-muted)', lineHeight: 1.6, margin: 0 }
const th: CSSProperties = { padding: '4px 8px', fontWeight: 600 }
const td: CSSProperties = { padding: '8px' }
const roleSel: CSSProperties = { maxWidth: '100%', padding: '5px 8px', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', background: 'var(--fl-surface)', color: 'var(--fl-text)', fontSize: 13, cursor: 'pointer' }
const nameInput: CSSProperties = { flex: 1, minWidth: 0, padding: '7px 10px', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', background: 'var(--fl-bg)', color: 'var(--fl-text)', fontSize: 13 }
const addBtn: CSSProperties = { ...ui.primary }
const miniDanger: CSSProperties = { padding: '5px 10px', border: '1px solid color-mix(in srgb, var(--fl-fail) 45%, transparent)', borderRadius: 'var(--fl-radius-sm)', background: 'transparent', color: 'var(--fl-fail)', fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap' }
const cancelMini: CSSProperties = { padding: '5px 10px', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', background: 'transparent', color: 'var(--fl-text-muted)', fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap' }

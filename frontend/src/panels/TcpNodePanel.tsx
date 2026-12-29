import { NodeMockTarget } from '../work/NodeMockTarget'
import { useNodeResources } from '../components/AgentSettings'
// frontend/src/panels/TcpNodePanel.tsx — TCP 노드 속성: 프로토콜·전문 선택 → 필드 값 입력(바이트 카운터·ascii 경고) → 미리보기 / 응답 전문 → 출력 키
import { useQuery } from '@tanstack/react-query'
import type { CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { useWorkspace } from '../app/WorkspaceContext'
import { apiErrorMessage } from '../lib/apiError'
import type { GraphNode, NodeOutput, ProtocolField, ProtocolPreview, ProtocolSpec } from '../api/types'

import { TokenInput } from '../binding/TokenInput'
import type { BindableSource } from '../binding/upstream'
import { byteLen, fieldsOf, framingSummary, messageKeys, padOf, requestKeys, tableLen, transportSummary, withOffsets } from '../lib/protocolSpec'
import { ui } from '../design/ui'
import { relTime } from '../lib/format'
import './node-settings.css'

type Update = (patch: Partial<GraphNode>) => void

export function useProtocol(id: string | undefined, node?: GraphNode) {
  const resources = useNodeResources(node)
  const { protocolsApi } = resources.api

  return useQuery({ queryKey: [...resources.key, 'protocol', id], queryFn: () => protocolsApi.get(id!), enabled: !!id && resources.available, staleTime: 15_000 })
}

/** 응답 전문 키 → outputs(헤더+본문 필드, length 제외). 응답 전문 select 변경 시 node.outputs 를 동기화한다. */
export function outputsFor(spec: ProtocolSpec, key: string | undefined): NodeOutput[] {
  return fieldsOf(spec, key).filter((f) => f.type !== 'length').map((f) => ({ key: f.name, type: 'string' }))
}

export function TcpRequestPanel({ node, mockLabel, update, sources, canEdit, preview, previewErr, onPreview }: {
  node: GraphNode; mockLabel?: string; update: Update; sources: BindableSource[]; canEdit: boolean
  preview: ProtocolPreview | null; previewErr: string | null; onPreview: () => void
}) {
  const resources = useNodeResources(node)
  const { protocolsApi } = resources.api

  const protos = useQuery({ queryKey: [...resources.key, 'protocols'], queryFn: protocolsApi.list, staleTime: 15_000, enabled: resources.available })
  const proto = useProtocol(node.protocolId || undefined, node)
  const scope = useWorkspace()
  const missing = !!node.protocolId && protos.isSuccess && !protos.data?.some(p => p.id === node.protocolId)
  const spec = proto.data?.spec
  const values = node.tcpValues ?? {}
  const setValue = (name: string, v: string) => update({ tcpValues: { ...values, [name]: v } })
  const msg = spec?.messages.find((m) => m.key === node.tcpMessage)
  const transaction = spec?.schemaVersion === 2 ? spec.transactions?.find(item => item.requestMessage === node.tcpMessage) : undefined
  const offsets = spec && msg ? withOffsets(spec.header, msg.fields) : []
  // 헤더 필드는 전문 맨 앞 — 자체 오프셋(길이/구분자는 자동 채움이라 편집 목록에서 제외)
  const autoHeaders = new Set(transaction?.when.map(condition => condition.field) ?? [])
  const headerRows = spec ? withOffsets([], spec.header).map((off, i) => ({ f: spec.header[i], off })).filter(({ f }) => f.type !== 'length' && f.name !== spec.discriminator && !autoHeaders.has(f.name)) : []
  const errFor = (name: string) => preview?.errors.find((e) => e.field === name)?.message
  return (
    <>
      <div className="fl-target-label"><label style={label}>연결 대상</label>
        <NodeMockTarget node={node} disabled={!canEdit} update={update}/>
      </div>
      {node.agentMock ? <div style={{ fontSize: 12, lineHeight: 1.6 }}>
        <span title={'Mock ID '+node.agentMock} style={{ color: 'var(--fl-text-muted)', overflowWrap: 'anywhere' }}>{mockLabel ?? 'Mock ID '+node.agentMock}</span>
        <button type="button" disabled={!canEdit} style={{ ...singleBtn, marginTop: 6 }} onClick={() => update({ agentMock: undefined, tcpHost: '', tcpPort: undefined, tcpPortEnvKey: undefined })}>주소 직접 입력</button>
      </div> : <>
      <HostPortInput node={node} update={update} canEdit={canEdit} />
      {node.tcpPortEnvKey && <p style={{ fontSize: 12, color: 'var(--fl-text-muted)' }}>포트는 기존 환경 키 <code>{node.tcpPortEnvKey}</code>를 사용합니다. 포트를 입력하면 해당 값으로 바뀝니다.</p>}
      </>}
      <div className="fl-node-tcp-selector">
        <div style={{ flex: 2, minWidth: 0 }}>
          <label style={label}>프로토콜</label>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <select aria-label="프로토콜" style={field} value={node.protocolId ?? ''} disabled={!canEdit || !resources.available || !protos.isSuccess} onChange={(e) => update({ protocolId: e.target.value, tcpMessage: '', tcpValues: {}, tcpResponseMessage: '', outputs: [] })}>
              <option value="">{!resources.available ? '연결 필요' : protos.isPending ? '불러오는 중…' : protos.isError ? '목록 조회 실패' : '— 선택 —'}</option>
              {node.protocolId && !protos.data?.some(p => p.id === node.protocolId) && <option value={node.protocolId}>기존 프로토콜 · 확인 필요</option>}
              {(protos.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <Link to={`${node.protocolId && !missing ? `/protocols/${node.protocolId}` : '/protocols'}?space=${encodeURIComponent(`${scope.current.origin}:${scope.current.id}`)}`} target="_blank" rel="noreferrer" style={{ fontSize: 12, whiteSpace: 'nowrap', color: 'var(--fl-primary)' }}>관리 →</Link>
          </div>
        </div>
        <div style={{ minWidth: 0 }}><label style={label}>응답 대기(ms)</label><input aria-label="TCP 응답 대기 시간" style={field} type="number" value={node.tcpTimeoutMs ?? 5000} readOnly={!canEdit} onChange={(e) => { if (canEdit) update({ tcpTimeoutMs: Number(e.target.value) }) }} /></div>
      </div>
      <p style={{ fontSize: 12, color: 'var(--fl-text-muted)', overflowWrap: 'anywhere' }}>프로토콜 저장소: 서버 · 공통 자원{proto.data?.updatedAt && <span title={proto.data.updatedAt}> · 수정 {relTime(proto.data.updatedAt)}</span>}</p>
      {!resources.available ? <p role="status">서버에 로그인한 뒤 프로토콜을 선택하세요.</p>
        : protos.isError ? <p role="alert">프로토콜을 불러오지 못했습니다. {apiErrorMessage(protos.error)} <button type="button" style={singleBtn} onClick={() => { void protos.refetch(); if (node.protocolId) void proto.refetch() }}>다시 확인</button></p>
        : missing ? <p role="alert">기존 프로토콜이 서버 공통 목록에 없습니다. 공통 프로토콜을 선택하세요. 기존 전문·필드 값은 유지됩니다.</p>
        : proto.isError ? <p role="alert">선택한 프로토콜을 불러오지 못했습니다. {apiErrorMessage(proto.error)} <button type="button" style={singleBtn} onClick={() => { void protos.refetch(); void proto.refetch() }}>다시 확인</button></p>
        : protos.isSuccess && !protos.data?.length ? <p role="status">서버 공통 프로토콜이 없습니다. 관리 화면에서 먼저 만드세요.</p> : null}
      {spec && (
        <>
          <div style={{ display: 'grid', gap: 4, margin: '10px 0', padding: '8px 10px', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', fontSize: 12, lineHeight: 1.6 }}>
            <b>TCP 송수신 설정</b>
            <span>요청 · {framingSummary(spec)}</span>
            <span>응답 · {framingSummary(spec, true)}</span>
            <span>{transportSummary(spec)}</span>
            <span style={{ color: 'var(--fl-text-muted)' }}>변경은 위의 프로토콜 관리에서 적용합니다.</span>
          </div>
          <label style={label}>전문 (송신)</label>
          <select aria-label="송신 전문" style={field} value={node.tcpMessage ?? ''} disabled={!canEdit} onChange={(e) => {
            const key = e.target.value
            if (spec.schemaVersion !== 2) { update({ tcpMessage: key, tcpValues: {} }); return }
            const selected = spec.transactions?.find(item => item.requestMessage === key)
            const conditions = Object.fromEntries(selected?.when.map(condition => [condition.field, condition.value]) ?? [])
            update({ tcpMessage: key, tcpValues: Object.fromEntries(fieldsOf(spec, key).filter(item => item.type !== 'length').map(item => [item.name, conditions[item.name] ?? ''])), tcpResponseMessage: selected?.responseMessage, outputs: outputsFor(spec, selected?.responseMessage) })
          }}>
            <option value="">— 전문을 고르세요 —</option>
            {requestKeys(spec).map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
          </select>
          {msg && (
            <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>
              {transaction && <p style={{ fontSize: 12, color: 'var(--fl-text-muted)', margin: 0 }}>거래 <b>{transaction.key}</b> · {transaction.when.map(condition => `${condition.field}=${condition.value}`).join(' · ')} 자동</p>}
              {headerRows.map(({ f, off }) => (
                <FieldRow key={'h-' + f.name} f={f} offset={off} value={values[f.name] ?? ''} encoding={spec.encoding} sources={sources} canEdit={canEdit} err={errFor(f.name)} onChange={(v) => setValue(f.name, v)} hint="헤더" />
              ))}
              {msg.fields.map((f, i) => (
                <FieldRow key={f.name} f={f} offset={offsets[i]} value={values[f.name] ?? ''} encoding={spec.encoding} sources={sources} canEdit={canEdit} err={errFor(f.name)} onChange={(v) => setValue(f.name, v)} />
              ))}
              <div style={{ fontSize: 11, color: 'var(--fl-text-muted)', fontFamily: 'var(--fl-font-mono)' }}>
                {[spec.lengthField, spec.discriminator].filter(Boolean).join('·') || '(자동 헤더 없음)'} 자동 · 헤더 {tableLen(spec.header)} + 본문 {tableLen(msg.fields)} = {tableLen(spec.header) + tableLen(msg.fields)} B (코덱 적용 전)
              </div>
            </div>
          )}
          {canEdit && (
            <div style={{ marginTop: 10, borderTop: '1px dashed var(--fl-border)', paddingTop: 10 }}>
              <button type="button" onClick={onPreview} disabled={!msg || !resources.available || protos.isError || proto.isError} style={singleBtn} title={!msg ? '송신 전문을 먼저 고르세요.' : '전송 없이 조립해 바이트를 확인합니다(상류 바인딩은 빈 값)'}>전문 미리보기</button>
              {!msg && <p style={{ fontSize: 12, color: 'var(--fl-text-muted)' }}>송신 전문을 고르면 값을 입력하고 조립 결과를 확인할 수 있습니다.</p>}
              {previewErr && <p role="alert" style={{ fontSize: 12, color: 'var(--fl-fail)', marginTop: 6 }}>미리보기 실패: {previewErr}</p>}
              {preview && <PreviewBox p={preview} />}
            </div>
          )}
        </>
      )}
    </>
  )
}

/** 호스트와 포트를 나누어 IPv6와 포트 입력 중의 빈 값을 그대로 편집한다. */
function HostPortInput({ node, update, canEdit }: { node: GraphNode; update: Update; canEdit: boolean }) {
  return (
    <div className="fl-node-tcp-target">
      <label><span style={label}>호스트</span><input style={mono} aria-label="TCP 호스트" value={node.tcpHost ?? ''} placeholder="10.20.3.14" readOnly={!canEdit}
        onChange={e => { if (canEdit) update({ tcpHost: e.target.value }) }} /></label>
      <label><span style={label}>포트</span><input style={mono} aria-label="TCP 포트" type="number" min={1} max={65535} value={node.tcpPortEnvKey ? '' : node.tcpPort ?? ''} placeholder={node.tcpPortEnvKey ? '환경 키 사용 중' : '9600'} readOnly={!canEdit}
        onChange={e => { if (canEdit) update({ tcpPort: e.target.value ? Number(e.target.value) : undefined, tcpPortEnvKey: undefined }) }} /></label>
    </div>
  )
}

export function integerValueError(field: ProtocolField, value: string): string | null {
  if (field.type !== 'integer' || value.includes('{{') || field.plugin) return null
  if (![1, 2, 4, 8].includes(field.len) || !field.endian || field.signed == null) return '프로토콜에서 정수 길이·바이트 순서·부호를 지정하세요.'
  if (!/^[+-]?[0-9]+$/.test(value)) return '10진 정수 문자열을 입력하세요. 예: 130'
  const number = BigInt(value), bits = BigInt(field.len * 8)
  const min = field.signed ? -(1n << (bits - 1n)) : 0n
  const max = (1n << (bits - (field.signed ? 1n : 0n))) - 1n
  return number < min || number > max ? `${field.len} B ${field.signed ? '부호 있는' : '부호 없는'} 정수 범위를 넘었습니다.` : null
}

export function FieldRow({ f, offset, value, encoding, sources, canEdit, err, onChange, hint }: { f: ProtocolField; offset: number; value: string; encoding: string; sources: BindableSource[]; canEdit: boolean; err?: string; onChange: (v: string) => void; hint?: string }) {
  const hasToken = value.includes('{{')
  const hex = value.replace(/[\s:]/g, '')
  const invalidHex = f.type === 'binary' && !hasToken && (hex.length % 2 !== 0 || /[^0-9a-fA-F]/.test(hex))
  const integerError = integerValueError(f, value)
  const bytes = hasToken || invalidHex ? null : f.type === 'integer' ? f.len : f.type === 'binary' ? hex.length / 2 : byteLen(value, encoding)
  const over = bytes != null && bytes > f.len
  const nonAscii = (f.type === 'ascii' || f.type === 'numeric') && !hasToken && [...value].some((c) => c.charCodeAt(0) > 0x7f)
  const nonDigit = f.type === 'numeric' && !hasToken && /[^0-9]/.test(value)
  const warn = err ?? integerError ?? (invalidHex ? 'HEX 두 자리씩 입력하세요. 예: 0A FF' : over ? `⚠ ${bytes}/${f.len} B 초과 — 값을 줄이거나 프로토콜의 필드 길이를 늘리세요. 초과하면 조립·전송이 차단됩니다.` : nonAscii ? '⚠ ascii 필드에 한글/비ASCII' : nonDigit ? '⚠ numeric 필드에 숫자 아닌 문자' : null)
  return (
    <div style={{ border: `1px solid ${warn ? 'var(--fl-fail)' : 'var(--fl-border)'}`, borderRadius: 'var(--fl-radius-sm)', padding: '6px 8px' }}>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', minWidth: 0, marginBottom: 4, fontSize: 12 }}>
        <span style={offBadge}>@{offset}</span>
        <span title={f.name} style={{ fontWeight: 600, flex: '1 1 100px', minWidth: 0, overflowWrap: 'anywhere' }}>{f.name}{hint ? <span style={{ color: 'var(--fl-text-muted)', fontWeight: 400 }}> · {hint}</span> : null}</span>
        <span style={{ color: 'var(--fl-text-muted)', fontFamily: 'var(--fl-font-mono)' }}>{f.type} {padOf(f)}</span>
        <span style={{ fontFamily: 'var(--fl-font-mono)', fontVariantNumeric: 'tabular-nums', color: over ? 'var(--fl-fail)' : 'var(--fl-text-muted)' }}>{f.type === 'integer' ? `${f.len} B 고정 · ${f.endian ?? '?'} endian · ${f.signed ? 'signed' : 'unsigned'}` : `${bytes ?? '?'}/${f.len} B`}</span>
      </div>
      <TokenInput readOnly={!canEdit} ariaLabel={`필드 ${f.name}`} value={value} onChange={next => { if (canEdit) onChange(next) }} sources={sources} placeholder={f.type === 'binary' ? 'hex — 예: 0A FF' : f.type === 'integer' ? '10진 정수 문자열 · 8 B도 문자열로 유지' : '값 또는 { } 로 데이터 삽입'} />
      {warn && <div role="alert" style={{ fontSize: 11, color: 'var(--fl-fail)', marginTop: 3 }}>{warn}</div>}
    </div>
  )
}

/** 조립 결과(백엔드 계산) — 총 바이트·필드별 오프셋/길이·텍스트·HEX. */
export function PreviewBox({ p }: { p: ProtocolPreview }) {
  return (
    <div style={{ marginTop: 8, border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', background: 'var(--fl-surface-2)', padding: 8 }}>
      {(p.warnings ?? []).map((warning, i) => <p key={i} style={{ margin: '0 0 6px', fontSize: 12, color: 'var(--fl-warn, #b8860b)', overflowWrap: 'anywhere' }}>{warning}</p>)}
      {p.errors.length > 0 ? <div role="alert" style={{ color: 'var(--fl-fail)', fontSize: 12 }}>{p.errors.map((e, i) => <div key={i}>{e.field ? `${e.field}: ` : ''}{e.message}</div>)}</div> : (
        <>
          <div style={{ fontSize: 12, color: 'var(--fl-text-muted)', marginBottom: 6, fontFamily: 'var(--fl-font-mono)' }}><b style={{ color: 'var(--fl-text)' }}>총 {p.total}B</b></div>
          <div style={{ display: 'grid', gap: 2, marginBottom: 6 }}>
            {p.fields.map((f, i) => (
              <div key={i} style={{ display: 'flex', gap: 6, fontSize: 11, fontFamily: 'var(--fl-font-mono)' }}>
                <span style={offBadge}>@{f.offset}</span><span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span><span style={{ color: 'var(--fl-text-muted)' }}>{f.actualBytes}/{f.len}B</span>{f.warn && <span style={{ color: 'var(--fl-fail)' }}>{f.warn}</span>}
              </div>
            ))}
          </div>
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--fl-text-muted)' }}>텍스트</div>
          <pre style={pre}>{p.text}</pre>
          <details><summary style={{ fontSize: 11, fontWeight: 600, color: 'var(--fl-text-muted)', cursor: 'pointer' }}>HEX</summary><pre style={pre}>{p.hex}</pre></details>
        </>
      )}
    </div>
  )
}

export function TcpResponsePanel({ node, update, canEdit }: { node: GraphNode; update: Update; canEdit: boolean }) {
  const proto = useProtocol(node.protocolId || undefined, node)
  const spec = proto.data?.spec
  if (!spec) return <p style={{ fontSize: 12, color: 'var(--fl-text-muted)' }}>프로토콜을 먼저 고르세요.</p>
  const transaction = spec.schemaVersion === 2 ? spec.transactions?.find(item => item.requestMessage === node.tcpMessage) : undefined
  const outs = outputsFor(spec, transaction?.responseMessage ?? node.tcpResponseMessage ?? undefined)
  return (
    <>
      <label style={label}>응답 전문 (출력 키 기준)</label>
      {spec.schemaVersion === 2 ? <div aria-label="거래 응답 전문" style={field}>{transaction?.responseMessage ?? '송신 전문을 먼저 고르세요.'}</div> : <select aria-label="응답 전문" style={field} value={node.tcpResponseMessage ?? ''} disabled={!canEdit} onChange={(e) => update({ tcpResponseMessage: e.target.value, outputs: outputsFor(spec, e.target.value || undefined) })}>
        <option value="">— 헤더 필드만 —</option>
        {messageKeys(spec).map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
      </select>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
        {outs.map((o) => <span key={o.key} style={chip}>{o.key}</span>)}
      </div>
      <p style={{ fontSize: 12, color: 'var(--fl-text-muted)', marginTop: 8 }}>{spec.schemaVersion === 2 ? '선택한 거래가 응답 전문과 ACK 단계를 결정합니다. 잘못된 길이·ACK는 전송 실패로 표시됩니다.' : <>실행 시 실제 응답의 {spec.discriminator || '방향'}으로 표를 고릅니다. 정의되지 않은 전문이면 헤더 + <code>body</code>(raw) 로 출력됩니다.</>}</p>
    </>
  )
}

const label: CSSProperties = { display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fl-text-muted)', margin: '10px 0 4px' }
const field: CSSProperties = { width: '100%', minWidth: 0, boxSizing: 'border-box', padding: '8px 10px', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', background: 'var(--fl-surface)', color: 'var(--fl-text)', fontSize: 13 }
const mono: CSSProperties = { ...field, fontFamily: 'var(--fl-font-mono)' }
const offBadge: CSSProperties = { flexShrink: 0, fontSize: 11, fontFamily: 'var(--fl-font-mono)', color: 'var(--fl-text-muted)', background: 'var(--fl-surface-2)', borderRadius: 6, padding: '2px 4px', minWidth: 26, textAlign: 'center' }
const singleBtn: CSSProperties = { ...ui.secondary, width: '100%', color: 'var(--fl-primary)' }
const pre: CSSProperties = { margin: 0, padding: '6px 8px', fontSize: 12, fontFamily: 'var(--fl-font-mono)', whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: 120, overflow: 'auto', background: 'var(--fl-surface)' }
const chip: CSSProperties = { padding: '2px 8px', border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-pill)', fontSize: 12, fontFamily: 'var(--fl-font-mono)' }

import { useNodeResources } from '../components/AgentSettings'
import type { CSSProperties } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { useEnvironment, useEnvironmentLoadStatus, useEnvStore } from '../lib/environments'
import type { GraphNode, TransformInfo, TransformPreviewResponse } from '../api/types'
import { ui } from '../design/ui'

/**
 * 변환 인라인 미리보기 — 샘플 입력/현재 config 로 결과를 즉시 확인(순수 계산, 상위 바인딩 불필요).
 * config 를 돌려보며 조정하는 루프를 속성 패널 안에서 닫는다.
 */
export function TransformPreview({ transform, config, node }: { transform: TransformInfo; config: Record<string, string>; node: GraphNode }) {
  const { origin, getEnvStore, prepareForRun } = useEnvironment()
  const loading = useEnvironmentLoadStatus() === 'loading'
  const envStore = useEnvStore()
  const resources = useNodeResources(node)
  const { api: { transformsApi } } = resources

  const [open, setOpen] = useState(false)
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const requestKey = JSON.stringify([resources.key, resources.available, node.id, transform.id, config, inputs, origin])
  const signature = useMemo(() => ({ requestKey, matches: () => getEnvStore() === envStore }), [requestKey, getEnvStore, envStore])
  const [preview, setResult] = useState<(TransformPreviewResponse & { snapshot: typeof signature }) | null>(null)
  const result = preview?.snapshot === signature ? preview : null
  const target = useRef(signature)
  target.current = signature
  const mounted = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  const run = async () => {
    const snapshot = signature
    const current = () => mounted.current && target.current === snapshot && snapshot.matches()
    setBusy(true)
    setResult(null)
    try {
      if (!resources.available) throw new Error('중앙 플러그인에 연결할 수 없습니다. 공용·팀 공간과 서버 로그인을 확인하세요.')
      // 서버 미리보기 API는 서버 환경 이름만 받는다. PC 환경에서는 공통 시크릿만 사용한다.
      if (origin === 'local' && [...Object.values(inputs), ...Object.values(config)].some(value => /\{\{\s*(?:env\.[^{}]+|[^{}]+@(?:req:)?env)\s*}}/i.test(value))) {
        throw new Error('내 PC 변수를 쓰려면 노드를 실행하세요. 미리보기에는 서버 환경이 필요합니다.')
      }
      await prepareForRun(envStore.active)
      if (!current()) return
      const environment = origin === 'server' ? envStore.active : null
      const next = await transformsApi.preview(transform.id, { inputs, config, environment })
      if (current()) setResult({ snapshot, ...next })
    } catch (e) {
      if (current()) setResult({ snapshot, ok: false, outputs: {}, error: e instanceof Error ? e.message : String(e) })
    } finally { if (mounted.current) setBusy(false) }
  }
  if (!open) {
    return <button style={toggleBtn} onClick={() => setOpen(true)}>변환 미리보기</button>
  }
  return (
    <div style={box}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
        <b style={{ fontSize: 12 }}>미리보기</b>
        <button style={{ ...toggleBtn, marginLeft: 'auto', padding: '2px 8px' }} onClick={() => setOpen(false)}>닫기</button>
      </div>
      {transform.inputs.map((io) => (
        <div key={io.key} style={{ marginBottom: 6 }}>
          <label style={{ fontSize: 11, color: 'var(--fl-text-muted)' }}>{io.label}{io.example ? ` (예: ${io.example})` : ''}</label>
          <input aria-label={`${io.label} 미리보기 입력`} style={miniInput} value={inputs[io.key] ?? ''} placeholder="샘플 값"
            onChange={(e) => setInputs((s) => ({ ...s, [io.key]: e.target.value }))} />
        </div>
      ))}
      <button style={runBtn} disabled={busy || loading || !resources.available} onClick={run}>{busy ? '실행 중…' : '▶ 변환 실행'}</button>
      {result && (
        <div style={{ marginTop: 8, fontSize: 12 }}>
          {result.ok ? (
            <div>
              {Object.entries(result.outputs).map(([k, v]) => (
                <div key={k} style={{ fontFamily: 'var(--fl-font-mono)', wordBreak: 'break-all' }}>
                  <span style={{ color: 'var(--fl-primary)' }}>{k}</span> = {typeof v === 'string' ? v : JSON.stringify(v)}
                </div>
              ))}
            </div>
          ) : (
            <div style={{ color: 'var(--fl-fail)' }}>오류: {result.error}</div>
          )}
        </div>
      )}
    </div>
  )
}

const toggleBtn: CSSProperties = { ...ui.dashed, marginTop: 10 }
const box: CSSProperties = { marginTop: 10, padding: 10, border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', background: 'var(--fl-surface-2)' }
const miniInput: CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '5px 8px', fontSize: 12, border: '1px solid var(--fl-border)', borderRadius: 6, background: 'var(--fl-surface)', color: 'var(--fl-text)' }
const runBtn: CSSProperties = { ...ui.primary }

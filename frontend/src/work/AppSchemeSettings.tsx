import { useId, useState } from 'react'
import type { GraphNode } from '../api/types'
import { AppIcon } from '../components/AppIcon'
import { useEditorStore } from '../store/editorStore'
import { androidUA, iphoneUA, schemeIssue, usesApp } from './appScheme'
import { resultKeys } from './model'
import { isSecretResult } from './pageDraft'
import './app-scheme.css'

/** 페이지와 HTTP 노드가 같은 설정을 편집한다. 하나의 HTTP가 여러 화면에 걸쳐도 한 번만 저장한다. */
export function AppSchemeSettings({ nodes, disabled, compact }: { nodes: GraphNode[]; disabled: boolean; compact?: boolean }) {
  const http = nodes.filter(n => n.type === 'http')
  const [selected, select] = useState('')
  const [editing, setEditing] = useState(false)
  const update = useEditorStore(s => s.updateNodeData)
  const id = useId()
  const node = http.find(n => n.id === selected) ?? http.find(usesApp) ?? http[0]
  if (!node) return null
  const app = node.appScheme
  const browser = node.reqMode === 'client'
  const issue = schemeIssue(node)
  const patch = (values: GraphNode['appScheme']) => update(node.id, { appScheme: values })
  const ua = app?.userAgent ?? androidUA
  const preset = ua === androidUA ? 'Android' : ua === iphoneUA ? 'iPhone' : '직접 입력'
  const existing = node.headersRaw ? /^\s*user-agent\s*:/im.test(node.rawHeaders ?? '') :
    node.fields?.headers?.some(h => h.key?.trim().toLowerCase() === 'user-agent')
  const paths = [...new Set(['appScheme', 'body', ...resultKeys(node)])]
    .filter(key => !isSecretResult(node, key) && (!node.agentOutputs || node.agentOutputs.includes(key)))
  return <div className="fl-app-config" data-compact={!!compact}>
    <div className="fl-app-line">
      <button type="button" role="switch" aria-checked={!!app} aria-label="앱 스킴 QR" disabled={disabled || (browser && !app)}
        onClick={() => { patch(app ? undefined : {}); setEditing(!app && !compact) }}>
        <AppIcon name="phone" size={16}/>앱 스킴 QR<i/>
      </button>
      {http.length > 1 ? <select aria-label="앱 스킴 요청" value={node.id} disabled={disabled}
        onChange={e => { select(e.target.value); setEditing(true) }}>
        {http.map(n => <option key={n.id} value={n.id}>{usesApp(n) ? '✓ ' : ''}{n.name || n.path || n.id}</option>)}
      </select> : !compact && <span title={node.name || node.path}>{node.name || node.path || 'HTTP'}</span>}
      {app && <button type="button" aria-expanded={editing} disabled={disabled} onClick={() => setEditing(!editing)}
        aria-label="User-Agent 설정">User-Agent · {preset}<AppIcon name="chevronDown" size={14}/></button>}
    </div>
    {browser && !app && <small>앱 스킴은 내 PC 또는 서버 실행기에서 사용할 수 있습니다.</small>}
    {app && editing && <div key={node.id} className="fl-app-fields">
      <label>User-Agent
        <select aria-label="User-Agent 종류" value={preset} disabled={disabled}
          onChange={e => patch({ ...app, userAgent: e.target.value === 'Android' ? undefined : e.target.value === 'iPhone' ? iphoneUA : '' })}>
          <option>Android</option><option>iPhone</option><option>직접 입력</option>
        </select>
      </label>
      <label>앱 주소 경로
        <input type="text" value={app.responseKey ?? ''} list={id} disabled={disabled} maxLength={256}
          autoComplete="off" spellCheck={false} placeholder="자동 감지" onChange={e => patch({ ...app, responseKey: e.target.value.trim() || undefined })}/>
        <datalist id={id}>{paths.map(k => <option key={k} value={k}/>)}</datalist>
      </label>
      <textarea aria-label="User-Agent 직접 입력" spellCheck={false} disabled={disabled} rows={3} maxLength={512}
        value={ua} placeholder="모바일 User-Agent 입력" onChange={e => patch({ ...app, userAgent: e.target.value })}/>
      <small>{existing ? '기존 User-Agent 대신 위 값을 사용합니다. ' : ''}Location · appScheme · 본문 · 매핑된 응답에서 찾습니다.</small>
    </div>}
    {issue && <small role="alert">{issue}</small>}
  </div>
}

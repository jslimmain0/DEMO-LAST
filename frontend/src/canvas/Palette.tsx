import { useStepActions } from './stepActions'
import { atButton, defaultPlaces, type StepItem } from './stepTargets'
import type { CSSProperties, DragEvent, KeyboardEvent } from 'react'
import { useMemo, useRef, useState } from 'react'
import type { GraphNode, NodeType } from '../api/types'
import { MethodTag } from '../components/MethodTag'
import { AppIcon, NodeTypeIcon } from '../components/AppIcon'
import { useEditorStore } from '../store/editorStore'
import { PALETTE } from './nodeFactory'
import { useWorkspace } from '../app/WorkspaceContext'
import './node-visuals.css'

const order: NodeType[] = ['http','input','tcp','set','if','switch','assert','transform','form','wait','note','group','start','end']
const types = [...PALETTE].sort((a,b) => order.indexOf(a.type) - order.indexOf(b.type))
const labels = new Map(types.map(p => [p.type, p.label]))

function matches(query: string, ...fields: (string | undefined)[]) {
  return fields.some(value => value?.toLowerCase().includes(query))
}

export function Palette({ width = 200, onCollapse }: { width?: number; onCollapse?: () => void }) {
  useWorkspace()
  const steps = useStepActions()
  const contextLabel = useEditorStore(s => {
    if (steps.menuPlace) return steps.menuPlace.title
    const places = defaultPlaces(s.nodes,s.edges)
    if (places.length > 1) return '연결 위치 선택'
    if (!places.length) return '따로 놓기'
    return places[0].title
  })
  const palette = useEditorStore((s) => s.palette)
  const removePaletteGroup = useEditorStore((s) => s.removePaletteGroup)
  const removePaletteItem = useEditorStore((s) => s.removePaletteItem)
  const search = useRef<HTMLInputElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [q, setQ] = useState('')
  const [more,setMore] = useState(false)
  const query = q.trim().toLowerCase()
  const nodes = useEditorStore(s => query ? s.nodes : null)
  const focusNode = useEditorStore(s => s.focusNode)
  const found = useMemo(() => nodes?.flatMap(({ id, data, selected }) => {
    const { name, type } = data as Pick<GraphNode, 'name' | 'type'>
    const label = labels.get(type) ?? type
    if (!matches(query, name, id, type, label)) return []
    const exact = id.toLowerCase() === query || name?.toLowerCase() === query
    return [{ id, type, label, name: name || label, selected, exact }]
  }).sort((a,b) => Number(b.exact) - Number(a.exact)) ?? [], [nodes, query])
  const shownPalette = types.filter(p => query ? matches(query, p.label, p.type)
    : more || !['note','group','start','end'].includes(p.type))
  const groups = useMemo(() => !query ? palette : palette.map(group => ({
    ...group,
    items: group.items.filter(item => matches(query, group.title, item.label, item.node.name,
      item.node.type, labels.get(item.node.type), [item.method ?? item.node.method, item.path ?? item.node.path].join(' '))),
  })).filter(group => group.items.length), [palette, query])
  const hasAdditions = shownPalette.length > 0 || groups.length > 0

  // 검색창에서 Enter는 기존 노드로만 이동한다. 추가는 해당 버튼을 직접 선택해야 한다.
  const onSearchKey = (e: KeyboardEvent, index = -1) => {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (index >= 0) search.current?.focus()
      else if (q) setQ('')
      else onCollapse?.()
    } else if (e.key === 'Enter' && index < 0) {
      e.preventDefault()
      if (found.length && !e.repeat) focusNode(found[0].id)
    } else if (found.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault()
      const next = e.key === 'ArrowDown' ? index + 1 : index < 0 ? found.length - 1 : index - 1
      const target = results.current?.querySelectorAll('button')[next] ?? search.current
      target?.focus()
    }
  }
  const add = (item: StepItem, button:Element, detached = false) => {
    if (!steps.enabled) return
    steps.open(atButton(button), detached ? {target:{kind:'free'},title:'따로 놓기'} : undefined, item)
  }
  const toggleGroup = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const onDragStart = (e: DragEvent<HTMLButtonElement>, type: NodeType) => {
    e.dataTransfer.setData('application/flowlink-node', type)
    e.dataTransfer.effectAllowed = 'copy'
  }
  const onDragStartTemplate = (e: DragEvent<HTMLDivElement>, node: GraphNode) => {
    e.dataTransfer.setData('application/flowlink-template', JSON.stringify(node))
    e.dataTransfer.effectAllowed = 'copy'
  }

  return (
    <aside
      id="editor-palette"
      className="fl-editor-palette"
      aria-label="노드 팔레트"
      onKeyDown={e => { if (e.key.startsWith('Arrow')) e.stopPropagation() }}
      style={{
        width,
        flexShrink: 0,
        background: 'var(--fl-surface)',
        padding: 'var(--fl-sp-3)',
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        overflowY: 'auto',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ ...groupTitle, fontSize: 13, color: 'var(--fl-text)', letterSpacing: 0, padding: '4px 2px' }}>노드 찾기 · 추가</div>
        {onCollapse && (
          <button onClick={onCollapse} aria-label="팔레트 접기" title="접기"
            style={{ width: 24, height: 24, border: '1px solid var(--fl-border)', borderRadius: 6, background: 'var(--fl-surface)', color: 'var(--fl-text-muted)', cursor: 'pointer', fontSize: 13 }}>«</button>
        )}
      </div>
      <input ref={search} type="search" aria-label="노드 검색" value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름·유형·ID 검색"
        onKeyDown={onSearchKey}
        style={{ width: '100%', padding: '6px 9px', marginBottom: 4, border: '1px solid var(--fl-border)', borderRadius: 'var(--fl-radius-sm)', background: 'var(--fl-surface-2)', color: 'var(--fl-text)', fontSize: 12.5, outline: 'none' }} />
      {query && <div role="status" style={{ fontSize: 12, fontWeight: 600, padding: '4px 2px', wordBreak: 'keep-all', color: 'var(--fl-text-muted)' }}>
        {found.length ? `이 워크플로에서 찾기 · ${found.length}` : hasAdditions ? '이 워크플로에 결과 없음' : '검색 결과 없음'}
      </div>}
      {found.length > 0 && (
        <div ref={results} key={query} role="group" aria-label="이 워크플로에서 찾기"
          style={{ flexShrink: 0, maxHeight: 'min(220px, 32vh)', overflowY: 'auto' }}>
          {found.map((n, i) => (
            <button key={n.id} type="button" title={`${n.name} · ${n.label} · ${n.id} 이동`}
              aria-current={n.selected || undefined} onClick={() => focusNode(n.id)} onKeyDown={e => onSearchKey(e, i)}
              style={{ ...paletteBtn, cursor: 'pointer', gap: 6, border: 0, padding: '7px 4px', fontSize: 13,
                outlineOffset: -2, background: n.selected ? 'var(--fl-surface-2)' : 'transparent' }}>
              <NodeTypeIcon type={n.type} size={24} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={truncated}>{n.name}</span>
                <span style={{ ...truncated, fontSize: 11, color: 'var(--fl-text-muted)' }}>{n.id}</span>
              </span>
              <span style={{ color: 'var(--fl-primary)', fontSize: 12 }}>이동</span>
            </button>
          ))}
        </div>
      )}
      {hasAdditions && <span className="fl-palette-context" title={contextLabel}>
        {query && '추가 · '}{steps.enabled ? contextLabel : '편집 잠김'}
      </span>}
      {shownPalette.map((p) => (
        <button key={p.type} type="button" aria-label={`${p.label} 추가`} disabled={!steps.enabled} draggable={steps.enabled}
          onDragStart={(e) => onDragStart(e, p.type)} onClick={e=>add(p.type,e.currentTarget,e.shiftKey)}
          title={`${p.label} 추가 (클릭 또는 드래그)`} style={paletteBtn}>
          <NodeTypeIcon type={p.type} size={28} />
          <span style={{ minWidth: 0, whiteSpace: 'normal', overflowWrap: 'anywhere', textAlign: 'left', lineHeight: 1.4 }}>{p.label}</span>
          {query && <AppIcon name="plus" size={15} style={{ marginLeft: 'auto' }}/>}
        </button>
      ))}
      {!query && <button type="button" className="fl-palette-more" aria-expanded={more} onClick={()=>setMore(!more)}>
        <AppIcon name={more?'chevronDown':'chevronRight'} size={15}/>메모 · 영역 · 시작 · 끝
      </button>}
      {groups.map((group) => {
        const isCollapsed = !query && collapsed.has(group.id)
        return (
        <section key={group.id} aria-label={`가져온 API: ${group.title}`} style={{ marginTop: 8 }}>
          {query ? <div style={{ ...groupTitle, ...truncated }} title={group.title}>{group.title}</div> :
          <div style={{ ...groupTitle, display: 'flex', alignItems: 'center', gap: 4, padding: '4px 2px 6px' }}>
            <button
              onClick={() => toggleGroup(group.id)}
              aria-expanded={!isCollapsed}
              title={isCollapsed ? '펼치기' : '접기'}
              style={groupToggle}
            >
              <span aria-hidden style={{ width: 12, flexShrink: 0, fontSize: 10 }}><AppIcon name={isCollapsed ? 'chevronRight' : 'chevronDown'} size={13} style={{ color: 'var(--fl-text-muted)', verticalAlign: '-2px' }} /></span>
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }} title={group.title}>
                {group.title}
              </span>
              <span style={{ flexShrink: 0, fontFamily: 'var(--fl-font-mono)', color: 'var(--fl-text-muted)', fontWeight: 500 }}>{group.items.length}</span>
            </button>
            <button disabled={!steps.enabled} onClick={() => removePaletteGroup(group.id)} aria-label="그룹 제거" title="그룹 제거" style={xBtn}>×</button>
          </div>}
          {!isCollapsed && group.items.map((item) => (
            <div
              key={item.id}
              role="button"
              aria-label={`${item.label} 추가`}
              tabIndex={steps.enabled ? 0 : -1}
              draggable={steps.enabled}
              aria-disabled={!steps.enabled}
              onDragStart={(e) => onDragStartTemplate(e, item.node)}
              onClick={e=>add(item.node,e.currentTarget,e.shiftKey)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
                if (e.currentTarget === e.target && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault()
                  add(item.node,e.currentTarget,e.shiftKey)
                }
              }}
              title={`${item.label} 추가 (클릭 또는 드래그)`}
              style={templateRow}
            >
              {item.method && <MethodTag method={item.method} />}
              <span style={{ flex: 1, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {item.label}
              </span>
              {query ? <AppIcon name="plus" size={15} /> : <button
                onClick={(e) => {
                  e.stopPropagation()
                  removePaletteItem(group.id, item.id)
                }}
                disabled={!steps.enabled} aria-label="항목 제거"
                title="항목 제거"
                style={xBtn}
              >
                ×
              </button>}
            </div>
          ))}
        </section>
        )
      })}

      {steps.enabled && hasAdditions && <p style={{ fontSize: 11, color: 'var(--fl-text-muted)', marginTop: 'auto', lineHeight: 1.5 }}>
        Shift + 클릭으로 따로 놓기
      </p>}
    </aside>
  )
}

const truncated: CSSProperties = {
  display: 'block',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}

const groupTitle: CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  color: 'var(--fl-text-muted)',
  textTransform: 'uppercase',
  letterSpacing: '.06em',
  padding: '4px 6px 8px',
}
const paletteBtn: CSSProperties = {
  display: 'flex',
  flexShrink: 0,
  alignItems: 'center',
  gap: 10,
  // 균일 타일 — 라벨 길이에 따라 버튼 폭이 제각각이 되지 않게 전부 같은 폭·높이로
  width: '100%',
  minHeight: 40,
  padding: '9px 12px',
  border: '1px solid var(--fl-border)',
  borderRadius: 'var(--fl-radius-sm)',
  background: 'var(--fl-surface)',
  cursor: 'grab',
  fontSize: 13.5,
  fontWeight: 500,
  color: 'var(--fl-text)',
  textAlign: 'left',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
}
const templateRow: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 7,
  padding: '7px 8px',
  marginBottom: 4,
  border: '1px solid var(--fl-border)',
  borderRadius: 'var(--fl-radius-sm)',
  background: 'var(--fl-surface-2)',
  cursor: 'grab',
  color: 'var(--fl-text)',
}
const xBtn: CSSProperties = {
  width: 20,
  height: 20,
  flexShrink: 0,
  border: 'none',
  borderRadius: 5,
  background: 'transparent',
  color: 'var(--fl-text-muted)',
  cursor: 'pointer',
  fontSize: 14,
  lineHeight: 1,
}
const groupToggle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  display: 'flex',
  alignItems: 'center',
  gap: 5,
  border: 'none',
  background: 'transparent',
  color: 'var(--fl-text-muted)',
  cursor: 'pointer',
  fontSize: 11,
  fontWeight: 700,
  textTransform: 'uppercase',
  letterSpacing: '.06em',
  fontFamily: 'inherit',
  padding: '2px 2px',
}

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { GraphNode, WorkField, WorkScreen } from '../api/types'
import { ChoiceEditor } from '../components/ChoiceEditor'
import { choiceKinds, isChoice, optionPatch } from '../lib/choiceFields'
import { AppIcon } from '../components/AppIcon'
import { toast } from '../components/toast'
import { bindingToToken, isTokenizable, tokenRegex } from '../lib/tokenGrammar'
import { keyOK } from './model'
import { publicResultKeys } from './pageDraft'
import type { PageSelection } from './usePageDesigner'
import './page-fields.css'

type Result = NonNullable<WorkScreen['results']>[number]
const kinds = { text: '텍스트', textarea: '여러 줄', number: '숫자', date: '날짜', ...choiceKinds } satisfies Record<WorkField['kind'], string>

// 출처를 생략한 {{ key }}나 중첩 경로도 실행 입력을 읽을 수 있다.
function mayReadInput(value: unknown, key: string): boolean {
  if (typeof value === 'string' && value.includes('{{')) {
    for (const [, path, scope, source] of value.matchAll(tokenRegex())) {
      if (scope || (source && source !== 'input')) continue
      if (path === key || path.startsWith(key + '.') || path.startsWith(key + '[')) return true
    }
  }
  return !!value && typeof value === 'object' && Object.values(value).some(v => mayReadInput(v, key))
}

async function copyInput(key: string) {
  const token = bindingToToken({ key, sourceId: 'input' })
  try {
    await navigator.clipboard.writeText(token)
    toast('복사한 입력 변수를 워크플로에 붙여넣으세요.', 'ok')
  } catch {
    toast('복사하지 못했습니다. ' + token, 'error')
  }
}

function ItemList<T extends WorkField | Result>({ title, noun, items, change, blank, choices, summary, edit }: {
  title: string
  noun: string
  items: T[]
  change: (items: T[]) => void
  blank?: T
  choices: (add: (item: T) => void) => ReactNode
  summary: (item: T) => string
  edit: (item: T, patch: (values: Partial<T>) => void, focusName: boolean) => ReactNode
}) {
  const [open, setOpen] = useState<{ index: number; focus?: 'up' | 'down' }>()
  const list = useRef<HTMLElement>(null)
  const add = (item: T) => {
    setOpen({ index: items.length })
    change([...items, item])
  }
  const move = (from: number, to: number) => {
    const next = [...items]
    next.splice(from, 1)
    next.splice(to, 0, items[from])
    const focus = to === 0 || to === items.length - 1 ? undefined : to < from ? 'up' : 'down'
    setOpen({ index: to, focus })
    change(next)
  }
  const remove = (index: number) => {
    const rows = list.current?.querySelectorAll<HTMLButtonElement>('.pf-summary')
    const target = rows?.[Math.min(index, items.length - 2)] ?? list.current?.querySelector<HTMLButtonElement>('.pf-add')
    target?.focus()
    setOpen(undefined)
    change(items.filter((_, i) => i !== index))
  }
  return <section ref={list} aria-label={title}>
    <div className="pf-heading">
      <h3>{title} <span>{items.length}</span></h3>
      <button type="button" className="pf-add" disabled={!blank} onClick={() => blank && add(blank)}>
        <AppIcon name="plus" size={15}/>{noun} 추가
      </button>
    </div>
    {choices(add)}
    {items.map((item, i) => {
      const expanded = open?.index === i
      const name = item.label.trim() || item.key.trim() || '새 ' + noun
      const hint = summary(item)
      return <div className="pf-item" key={i}>
        <button type="button" className="pf-summary" aria-expanded={expanded} onClick={() => setOpen(expanded ? undefined : { index: i })}>
          <strong title={name}>{name}</strong>
          <span title={hint}>{hint}</span>
          <AppIcon name="chevronDown" size={15}/>
        </button>
        {expanded && <div className="pf-edit">
          {edit(item, patch => change(items.map((v, j) => i === j ? { ...v, ...patch } : v)), !open.focus)}
          <div className="pf-actions">
            <button type="button" autoFocus={open.focus === 'up'} disabled={!i} onClick={() => move(i, i - 1)}><AppIcon name="chevronDown" size={14}/>위로</button>
            <button type="button" autoFocus={open.focus === 'down'} disabled={i === items.length - 1} onClick={() => move(i, i + 1)}><AppIcon name="chevronDown" size={14}/>아래로</button>
            <button type="button" aria-label={name + ' 삭제'} onClick={() => remove(i)}><AppIcon name="trash" size={14}/>삭제</button>
          </div>
        </div>}
      </div>
    })}
  </section>
}

export function PageFields({ screen, steps, inputKeys, onChange, section, resultEntry }: {
  resultEntry?: PageSelection
  section?: 'start' | 'results'
  screen: WorkScreen
  steps: GraphNode[]
  inputKeys: string[]
  onChange: (screen: WorkScreen) => void
}) {
  const id = useId()
  const keyInput = useRef<HTMLInputElement>(null)
  const used = new Set(screen.fields.map(f => f.key.trim()))
  const missing = inputKeys.filter(key => !used.has(key))
  const inputHint = (key: string, patch: (values: Partial<WorkField>) => void) => {
    if (!keyOK(key) || inputKeys.some(path => path === key || path.startsWith(key + '.')) || mayReadInput(steps, key)) return null
    return <div className="pf-wide pf-chips">
      <small role="status">워크플로에 연결되지 않은 키입니다.</small>
      {missing.length ? missing.map(next => <button type="button" key={next} onClick={() => {
        patch({ key: next })
        keyInput.current?.focus()
      }}><span>{next} 연결</span></button>) : isTokenizable({ key, sourceId: 'input' }) &&
        <button type="button" onClick={() => void copyInput(key)}><AppIcon name="copy" size={14}/>입력 변수 복사</button>}
    </div>
  }
  const box = useRef<HTMLDivElement>(null)
  const from = resultEntry?.id==='results' ? resultEntry.source : undefined
  useEffect(()=>{
    if (!from) return
    const frame=requestAnimationFrame(()=>{
      const section = box.current?.querySelector<HTMLElement>('section[aria-label="실행 결과"]')
      if (!section || section.closest('[inert]')) return
      const target = section.querySelector<HTMLElement>('.pf-from-node button') ??
        section.querySelector<HTMLElement>('.pf-result-source') ??
        section.querySelector<HTMLElement>('.pf-summary, .pf-add')
      target?.focus({preventScroll:true})
      section.querySelector<HTMLElement>('.pf-heading')?.scrollIntoView({block:'nearest'})
      target?.scrollIntoView({block:'nearest'})
    })
    return ()=>cancelAnimationFrame(frame)
  },[resultEntry,from])
  const results = screen.results ?? []
  const nodes = new Map(steps.map(n => [n.id, n]))
  const outputs = steps.flatMap(n => publicResultKeys(n)
    .filter(key => !results.some(r => r.node === n.id && r.key.trim() === key))
    .map(key => ({ node: n.id, key, label: key })))
  const suggestions = from ? outputs.filter(item=>item.node===from).slice(0,4) : []
  const source = (node: string) => nodes.get(node)?.name || (nodes.has(node) ? node : '노드 없음')

  return <div className="page-fields" ref={box}>
    {section !== 'results' && <ItemList<WorkField> title="입력 항목" noun="항목" items={screen.fields} change={fields => onChange({ ...screen, fields })}
      blank={screen.fields.length < 80 ? { key: '', label: '', kind: 'text' } : undefined}
      choices={add => screen.fields.length >= 80 ? <small>입력 항목은 최대 80개입니다.</small> :
        missing.length > 0 && <div className="pf-chips" role="group" aria-label="워크플로 입력 추가">
          {missing.map(key => <button type="button" key={key} onClick={() => add({ label: key, key, kind: 'text' })}>
            <AppIcon name="plus" size={14}/><span>{key}</span>
          </button>)}
        </div>}
      summary={f => kinds[f.kind] + (isChoice(f.kind) ? ' ' + (f.options?.length ?? 0) + '개' : '') + (f.required === false ? ' · 선택 입력' : ' · 필수')}
      edit={(f, patch, focusName) => <>
        <label>표시 이름<input autoFocus={focusName} value={f.label} placeholder="주문 번호" onChange={e => patch({ label: e.target.value })}/></label>
        <label>입력 키<input ref={keyInput} value={f.key} placeholder="orderId" maxLength={100} onChange={e => patch({ key: e.target.value })}/></label>
        <label>입력 방식<select value={f.kind} onChange={e => {
          const kind = e.target.value as WorkField['kind']
          patch({ kind, ...optionPatch(kind, f.options) })
        }}>
          {Object.entries(kinds).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </select></label>
        <label className="pf-required"><input type="checkbox" checked={f.required !== false} onChange={e => patch({ required: e.target.checked })}/>필수</label>
        {inputHint(f.key.trim(), patch)}
        {isChoice(f.kind) && <ChoiceEditor kind={f.kind} options={f.options} onChange={options => patch({ options })}/>}
      </>}/>}
    {section !== 'start' && <ItemList<Result> title="실행 결과" noun="결과" items={results} change={results => onChange({ ...screen, results })}
      blank={steps.length ? { node: steps[0].id, key: '', label: '' } : undefined}
      choices={add => !steps.length ? <small>결과를 가져올 노드가 없습니다.</small> :
        <>
        {!!suggestions.length && from && <div className="pf-from-node pf-chips" role="group" aria-label={source(from)+' 결과 선택'}>
          <small>{source(from)}</small>
          {suggestions.map(r=><button type="button" key={r.key} onClick={()=>add(r)} title={r.key} aria-label={r.key+' 결과에 추가'}>
            <AppIcon name="plus" size={14}/><span>{r.key}</span>
          </button>)}
        </div>}
        {outputs.length > 0 && <select className="pf-result-source" aria-label="출력 필드에서 결과 추가" value="" onChange={e => e.target.value && add(outputs[Number(e.target.value)])}>
          <option value="" disabled>출력 필드에서 추가</option>
          {outputs.map((r, i) => <option key={i} value={i}>{source(r.node)} · {r.key}</option>)}
        </select>}
        </>}
      summary={r => [source(r.node), r.key].filter(Boolean).join(' · ')}
      edit={(r, patch, focusName) => <>
        <label>표시 이름<input autoFocus={focusName} value={r.label} placeholder="승인 번호" onChange={e => patch({ label: e.target.value })}/></label>
        <label>노드<select value={r.node} onChange={e => patch({ node: e.target.value })}>
          {!nodes.has(r.node) && <option value={r.node} disabled>노드 선택</option>}
          {steps.map(n => <option key={n.id} value={n.id}>{source(n.id)}</option>)}
        </select></label>
        <label className="pf-path">출력 경로<input list={id} value={r.key} placeholder="data.approvalId" onChange={e => patch({ key: e.target.value })}/></label>
        <datalist id={id}>{publicResultKeys(nodes.get(r.node)).map(key => <option key={key} value={key}/>)}</datalist>
      </>}/>}
  </div>
}

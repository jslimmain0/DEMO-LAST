import { insertFieldText } from '../lib/fieldUndo'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ExecutionDetail, GraphEdge, GraphNode, PendingInputRequest, WorkScreen } from '../api/types'
import { AppSchemeSettings } from './AppSchemeSettings'
import { AppHandoff } from './AppHandoff'
import { usesApp } from './appScheme'
import { AppIcon } from '../components/AppIcon'
import { NodeInputForm } from '../components/NodeInputForm'
import { WaitFieldsEditor } from '../panels/PropertyPanel'
import { useEditorStore } from '../store/editorStore'
import { completedInputs, pageFailure, type FirstAnswer, type inputSteps, type InputStep } from './inputSteps'
import { InputStage, StepHeading } from './InputStage'
import { keysFor, statusNames } from './model'
import { messageFields, outputUses, previewMessage, type OutputUse } from './messageFields'
import { inputIssue } from '../lib/choiceFields'
import { capturePreview, exampleValue, previewValues, type PreviewDraft } from './previewValues'
import { PageFields } from './PageFields'
import { PageStartForm, PreviewRunActions } from './TaskFields'
import { TaskResults } from './TaskResults'
import type { usePageDesigner } from './usePageDesigner'

export interface PageExecution {
  running: boolean
  pending: PendingInputRequest | null
  onAnswer: (values: Record<string, unknown> | null) => void
  onStop: () => void
  onReset: () => void
  onLog: () => void
  onFirstInput: (pageId: string) => void
  onNode: (id: string) => void
  onRun: (input: Record<string, unknown>, answer?: FirstAnswer) => void
}

interface Props extends PageExecution {
  screen: WorkScreen
  designer: ReturnType<typeof usePageDesigner>
  nodes: GraphNode[]
  executedNodes?: GraphNode[]
  edges: GraphEdge[]
  pages: ReturnType<typeof inputSteps>
  disabled: boolean
  execution: ExecutionDetail | null
  settingsWidth: number
  resize: ReactNode
  meta: ReactNode
  savingFirst: boolean
  onInsert: (id?: string) => (() => void) | undefined
}

type SelectedField = { nodeId: string; id: string; focus: boolean }
type Page = { id: string; title: string; count: number; step?: InputStep }
const nodeKey = (id: string) => 'node:' + id

function NodeSettings({ step, disabled, onNode, sources, selected, open, uses, follow }: {
  uses: OutputUse[]; follow: (id?: string) => void
  selected?: SelectedField; open: (id?: string) => void
  step: InputStep; disabled: boolean; onNode: (id: string) => void; sources: ReturnType<typeof messageFields>
}) {
  const message = useRef<HTMLTextAreaElement>(null)
  const update = useEditorStore(s => s.updateNodeData)
  const { node } = step
  const patch = (data: Partial<GraphNode>) => { if (!disabled) update(node.id, data) }
  const insertValue = (token: string) => {
    const field = message.current
    if (!field || disabled || !token) return
    insertFieldText(field, token)
  }
  return <div className="ip-edit-node">
    <div className="ip-node-title"><strong>입력 노드</strong>
      <button type="button" onClick={() => onNode(node.id)}><AppIcon name="flow" size={14}/>워크플로에서 보기</button>
    </div>
    <div className="ip-node-meta">
      <label>단계 이름<input data-stage-title value={node.name ?? ''} onChange={e => patch({ name: e.target.value })} placeholder="결제 정보"/></label>
      {node.type === 'input' && <label>입력 제한 (초)
        <input type="number" min={1} max={86400} placeholder="300" value={node.waitTimeoutSec ?? ''}
          onChange={e => patch({ waitTimeoutSec: e.target.value === '' ? undefined : Math.min(86400, Math.max(1, Math.round(e.target.valueAsNumber))) })}/>
      </label>}
    </div>
    <div className="ip-message-edit">
      <div><label htmlFor="ip-wait-message">안내 문구</label>
        {!!sources.length && <select aria-label="앞 단계 값 넣기" disabled={disabled} value="" onChange={e => insertValue(e.target.value)}>
          <option value="" disabled>앞 단계 값 넣기</option>
          {sources.map(f => <option key={f.token} value={f.token}>{f.source} · {f.name}</option>)}
        </select>}
      </div>
      <textarea ref={message} id="ip-wait-message" rows={2} value={node.waitMsg ?? ''} placeholder="선택 사항"
        onChange={e => patch({ waitMsg: e.target.value })}/>
    </div>
    <WaitFieldsEditor compact={{ selected, open, uses, follow }} fields={node.waitFields ?? []} readOnly={disabled} onChange={waitFields => patch({ waitFields })}/>
  </div>
}

function StepNavigator({ items, selected, pick, result }: {
  items: Page[]; selected: string; pick: (id: string) => void; result?: ExecutionDetail
}) {
  const list = useRef<HTMLElement>(null)
  useEffect(() => {
    const nav = list.current
    const active = nav?.querySelector('[aria-current]')
    if (!nav || !active || nav.scrollHeight <= nav.clientHeight) return
    const offset = active.getBoundingClientRect().top - nav.getBoundingClientRect().top
    if (offset < 0 || offset + active.clientHeight > nav.clientHeight) nav.scrollTop += offset - nav.clientHeight / 2
  }, [selected])
  const statuses = new Map(result?.nodes.map(n => [n.nodeId, n.status]))
  const summary = (page: Page) => {
    if (page.step && !result && inputIssue([page.step.node])) return <span className="fl-step-error">확인 필요</span>
    if (!result || page.id === 'results') return page.count ? page.count + '개' : '자동'
    const status = page.step ? statuses.get(page.step.node.id) : 'SUCCEEDED'
    if (status === 'SUCCEEDED') return <span className="ip-success">완료</span>
    if (status === 'SKIPPED') return '건너뜀'
    if (status === 'FAILED') return <span className="fl-step-error">{result.status === 'CANCELLED' ? '중단' : '실패'}</span>
    return '미실행'
  }
  return <nav className="ip-navigator" aria-label="페이지 순서" ref={list}>
    {items.map((page, index) => <button type="button" key={page.id} aria-current={page.id === selected ? 'step' : undefined}
      onClick={() => pick(page.id)}>
      <span className="ip-step-number">{page.id === 'results' ? <AppIcon name="check" size={16}/> : index + 1}</span>
      <span className="ip-step-title">{page.title}{page.step?.branch && <small><AppIcon name="branch" size={12}/>{page.step.branch}</small>}</span>
      <small>{summary(page)}</small>
      <AppIcon name="chevronRight" size={15}/>
    </button>)}
  </nav>
}

function LiveOutline({ done, pending, initial }: {
  done: ExecutionDetail['nodes']; pending: PendingInputRequest | null; initial: boolean
}) {
  return <ol className="ip-live-list" aria-label="진행한 단계">
    {initial && <li><AppIcon name="check" size={15}/>시작 입력</li>}
    {done.map(item => <li key={item.id}><AppIcon name="check" size={15}/>{item.nodeName || '사용자 입력'}</li>)}
    <li aria-current="step"><AppIcon name={pending ? 'keyboard' : 'clock'} size={15}/>
      {pending ? pending.nodeName || '사용자 입력' : '처리 중'}</li>
  </ol>
}

export function InputPages({ screen, designer, nodes, executedNodes, edges, pages, disabled, execution, pending, running, onAnswer, onStop,
  onRun, onNode, onLog, onReset, onFirstInput, onInsert, settingsWidth, resize, meta, savingFirst }: Props) {
  const focused = designer.focused
  const flowName = useEditorStore(s => s.flowName)
  const initial = screen.fields.length > 0
  const choice = designer.selection
  const [metaOpen, setMetaOpen] = useState(false)
  const [field, setField] = useState<SelectedField>()
  const stage = useRef<HTMLElement>(null)
  const previous = useRef<HTMLButtonElement>(null)
  const [drafts, setDrafts] = useState(new Map<string, PreviewDraft>())
  useEffect(() => { if (running) setDrafts(new Map()) }, [running])
  const items: Page[] = [
    ...(initial || !pages.steps.length ? [{ id: 'start', title: '시작 입력', count: screen.fields.length }] : []),
    ...pages.steps.map(step => ({ id: nodeKey(step.node.id), title: step.node.name || '사용자 입력', count: step.request.fields.length || 1, step })),
    { id: 'results', title: '실행 결과', count: screen.results?.length ?? 0 },
  ]
  const ended = !!execution && ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(execution.status)
  const picked = choice?.run === execution?.id ? items.find(item => item.id === choice?.id) : undefined
  const active = picked ?? (ended ? items[items.length - 1] : items[0])
  const index = items.indexOf(active)
  const nextPage = items[index + 1]
  const step = active.step
  const openField = (id?: string, focus = false) => setField(step && id ? { nodeId: step.node.id, id, focus } : undefined)
  const selected = field && field.nodeId === step?.node.id ? field : undefined
  const key = selected && step?.node.waitFields?.find((f, i) => (f.id || String(i)) === selected.id)?.key
  const uses = step && key ? outputUses(nodes, screen.results, step.node.id, key) : []
  const editFromPreview = (key: string) => {
    const fields = step?.node.waitFields ?? []
    const index = fields.findIndex(f => f.key === key)
    if (index >= 0 && !disabled) openField(fields[index].id || String(index), true)
  }
  const sources = step ? messageFields(nodes, edges, step.node.id) : []
  const issue = step && inputIssue([step.node])
  const add = active.id === 'results' ? undefined : onInsert(step?.node.id)
  const select = (id: string) => {
    if (disabled) return
    const form = stage.current?.querySelector<HTMLFormElement>('.fl-page-preview > div:not([hidden]) form.fl-node-form')
    if (step && form && active.id !== id && !form.querySelector('fieldset:disabled')) {
      const draft = capturePreview(step.request, new FormData(form))
      setDrafts(previous => new Map(previous).set(step.node.id, draft))
    }
    designer.select(true, { id, run: execution?.id })
    setMetaOpen(false)
  }
  const example = (nodeId: string, path: string) => {
    const source = pages.steps.find(s => s.node.id === nodeId)
    return source && exampleValue(drafts.get(nodeId), source.request, path)
  }
  const follow = (id?: string) => {
    if (!id) select('results')
    else if (items.some(item => item.id === nodeKey(id))) select(nodeKey(id))
    else onNode(id)
  }
  const backToStart = () => select(items[0].id)
  const done = completedInputs(execution, pages.steps)
  const startLabel = savingFirst && (!screen.submit || screen.submit === '실행') ? '저장 후 실행' : screen.submit?.trim() || '실행'
  const runLabel = savingFirst ? '저장 후 실행' : '실제 실행'
  const previewActions = (run: () => void) =>
    <PreviewRunActions screen={screen} disabled={disabled} savingFirst={savingFirst} run={run}/>
  const visiblePage = running ? pending?.nodeId ?? 'busy' : active.id
  useEffect(() => {
    if (!designer.open) return
    const container = stage.current
    if (container) {
      container.scrollTop = 0
      if (container.parentElement) container.parentElement.scrollTop = 0
    }
  }, [visiblePage, designer.open])

  // 편집 ↔ 실행 전환은 입력값을 지키려고 첫 폼을 재사용한다. 이때 autoFocus는 다시 발생하지 않는다.
  const inputFirst = initial || !!pages.direct
  const focusFirst = designer.open && focused && !disabled && !running && !index && inputFirst
  useEffect(() => {
    if (!focusFirst) return
    const root = stage.current
    if (!root || root.contains(document.activeElement) || root.closest('[inert]')) return
    root.querySelector<HTMLElement>('.fl-page-preview > div:not([hidden]) :is(.fl-node-form .ip-control, .wk-fields) :is(input:not([type=hidden]),select,textarea,button):enabled')
      ?.focus({preventScroll:true})
  }, [focusFirst,visiblePage])

  const preview = (item: Page, position: number) => {
    const step = item.step
    const direct = !!step && position === 0 && step === pages.direct
    if (item.id === 'results') return <article className="wk-card fl-page-result ip-result" aria-label="페이지 실행 결과">
      <div className="wk-card-top">
        <span className={'wk-status ' + (execution?.status ?? '')}>{ended && execution ? statusNames[execution.status] : '미리보기'}</span>
        {ended && (initial || !!done.length) && <small>입력 {done.length + Number(initial)}단계</small>}
      </div>
      <h1>{screen.title}</h1>
      {execution && pageFailure(execution) && <p role="alert" className="fl-step-error">{pageFailure(execution)}</p>}
      {execution?.status === 'SUCCEEDED' && !screen.results?.length && !!done.length &&
        <ol className="ip-finished" aria-label="완료한 입력 단계">
          {done.map(node => <li key={node.id}><AppIcon name="check" size={16}/>{node.nodeName || '사용자 입력'}</li>)}
        </ol>}
      {(!ended || execution?.status === 'SUCCEEDED') && <TaskResults results={screen.results} steps={nodes} execution={execution}/>}
      {!screen.results?.length && !ended && <p className="wk-muted">{nodes.some(usesApp)
        ? '앱 주소를 받으면 QR 코드가 표시됩니다. 결과 항목은 선택 사항입니다.'
        : '결과에 표시할 출력 필드를 선택하세요.'}</p>}
      {!ended && !focused && <div className="wk-actions">
        <small>{inputFirst ? items[0].title : '실행 시 실제 요청을 보낼 수 있습니다.'}</small>
        <button type="button" className="wk-btn" disabled={disabled}
          onClick={() => inputFirst ? onFirstInput(items[0].id) : onRun({})}>
          <AppIcon name="play" size={15}/>{inputFirst ? '입력 후 실행' : runLabel}
        </button>
      </div>}
      {ended && <div className="wk-actions">
        <button type="button" className="wk-btn" onClick={() => { backToStart(); onReset() }}><AppIcon name="undo" size={15}/>처음으로</button>
        <button type="button" className="wk-link" onClick={onLog}>실행 로그 보기<AppIcon name="chevronRight" size={14}/></button>
      </div>}
    </article>
    return <article className="wk-card ip-stage">
      <StepHeading number={position + 1} total={pages.branching ? undefined : items.length - 1}
        title={step ? item.title : screen.title}
        message={step ? previewMessage(step.node.waitMsg, position === index ? sources : [], example) || (position === 0 ? screen.description : undefined) : screen.description}
        aside={step?.branch && <small className="ip-branch"><AppIcon name="branch" size={14}/>{step.branch}</small>}/>
      {step ? <>
        <NodeInputForm key={step.node.id} input={step.request} disabled={disabled || (focused && !direct)}
          onEdit={!disabled && !focused && position === index && step.request.fields.length ? editFromPreview : undefined}
          initial={previewValues(drafts.get(step.node.id), step.request)}
          previewActions={!focused ? previewActions : undefined}
          autoFocus={focused && direct} submit={startLabel} onConfirm={direct ? values => onRun({}, { request: step.request, values }) : undefined}/>
        {!direct && <div className="wk-actions">
          {position === 0 ? <>
            <small>{focused ? '앞 단계 실행 후 입력' : '실행할 때는 앞 단계가 끝나면 다시 입력합니다.'}</small>
            <button type="button" className={focused ? 'wk-btn primary' : 'wk-btn'} disabled={disabled} onClick={() => onRun({})}>
              <AppIcon name="play" size={15}/>{focused ? startLabel : runLabel}
            </button>
          </> : <>
            <small>미리보기</small>
            <button type="button" className="wk-btn" onClick={backToStart} disabled={disabled}>첫 단계로</button>
          </>}
        </div>}
      </> : <PageStartForm screen={screen} disabled={disabled} focused={focused} savingFirst={savingFirst} onRun={onRun}/>}
    </article>
  }

  return <section className="fl-page-designer ip-designer" data-focused={focused} aria-label={focused ? '워크플로 실행' : '페이지 편집'} inert={!designer.open}>
    <section className="wk fl-page-stage" ref={stage} aria-label="실행자 화면">
      {!focused && !running && <AppSchemeSettings nodes={nodes} disabled={disabled}/>}
      <div className="fl-page-preview">
        {(!focused || (screen.title !== flowName && active.id !== 'results')) && <div className="ip-context">
          <strong>{screen.title}</strong>
          {!running && !focused && <div role="group" aria-label="단계 미리보기">
            <button ref={previous} type="button" aria-label="이전 화면" disabled={!index || disabled} onClick={() => select(items[index-1].id)}>
              <AppIcon name="chevronLeft" size={16}/>이전</button>
            <span aria-live="polite">{active.id === 'results' ? (ended ? '실행 결과' : '결과 미리보기') :
              `입력 ${index+1} / ${items.length - 1}`}</span>
            {nextPage && <button type="button" aria-label={nextPage.id === 'results' ? undefined : '다음 화면'} disabled={disabled}
              onClick={event => {
                select(nextPage.id)
                if (nextPage.id === 'results' && !event.detail) requestAnimationFrame(() => previous.current?.focus({ preventScroll: true }))
              }}>
              {nextPage.id === 'results' ? (ended ? '결과 보기' : '결과 미리보기') : '다음'}<AppIcon name="chevronRight" size={16}/></button>}
          </div>}
        </div>}
        {(running || active.id === 'results') && <AppHandoff nodes={executedNodes ?? nodes} execution={execution}/>}
        {running ? execution && pending ?
          <InputStage key={execution.id + '/' + pending.nodeId} input={pending} execution={execution} pages={pages} startFields={initial}
            onConfirm={onAnswer} onCancel={() => onAnswer(null)}/> :
          <div className="wk-card ip-busy" role="status">
            <AppIcon name="clock" size={21}/><strong>{execution?.pendingWait ? '응답 대기 중' : '처리 중'}</strong>
            <button type="button" className="wk-btn" onClick={onStop}>중단</button>
          </div>
          : <>
            {/* 탐색만으로 첫 폼이 초기화되지 않게 한다. 실제 실행을 시작할 때에는 값을 남기지 않는다. */}
            <div key={items[0].id} hidden={index !== 0}>{preview(items[0], 0)}</div>
            {index > 0 && <div key={active.id}>{preview(active, index)}</div>}
          </>}
      </div>
    </section>
    {!focused && resize}
    {!focused && <aside className="fl-page-properties" aria-label="페이지 설정" style={{ width: settingsWidth }}>
      <div className="fl-page-properties-head"><h2>{running ? '진행 상황' : '페이지 순서'}</h2>
        {!running && <button type="button" className="wk-link" aria-expanded={metaOpen} onClick={() => setMetaOpen(!metaOpen)}>
          <AppIcon name="settings" size={15}/>기본 설정</button>}
      </div>
      {designer.error && <div className="fl-page-error" role="alert">{designer.error}</div>}
      {running ? <LiveOutline initial={initial} done={done} pending={pending}/> :
        <fieldset disabled={disabled} className="fl-page-body">
          {metaOpen && meta}
          {pages.steps.length > 1 && <span className="ip-step-source"><AppIcon name="flow" size={14}/>워크플로의 연결 순서</span>}
          <StepNavigator items={items} selected={active.id} pick={select}
            result={active.id === 'results' && ended && execution ? execution : undefined}/>
          {add && <button type="button" className="ip-add-step" onClick={add}>
            <AppIcon name="plus" size={15}/>다음 입력 페이지 추가
          </button>}
          {designer.dirty && <button type="button" className="wk-link ip-discard" onClick={designer.discard}>페이지 설정 취소</button>}
          {issue && <p className="fl-step-error ip-field-error" role="alert">{issue.message}</p>}
          {step ? <NodeSettings key={step.node.id} step={step} sources={sources} disabled={disabled} onNode={onNode}
            selected={selected} open={openField} uses={uses} follow={follow}/> :
            <PageFields resultEntry={designer.selection} key={active.id} screen={screen} steps={nodes} inputKeys={keysFor(nodes,'input')}
              section={active.id === 'results' ? 'results' : 'start'} onChange={designer.change}/>}
        </fieldset>}
    </aside>}
  </section>
}

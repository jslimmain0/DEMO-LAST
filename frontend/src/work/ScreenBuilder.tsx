import { AppSchemeSettings } from './AppSchemeSettings'
import { AppHandoff } from './AppHandoff'
import { usesApp } from './appScheme'
import { reachableNodes } from '../lib/reachable'
import { useEffect, useRef, type ReactNode } from 'react'
import type { ExecutionDetail, FlowGraph, WorkScreen } from '../api/types'
import { AppIcon } from '../components/AppIcon'
import { ResizeHandle } from '../components/ResizeHandle'
import { useEditorStore } from '../store/editorStore'
import { keysFor, statusNames } from './model'
import { initialPage } from './pageDraft'
import { PageFields } from './PageFields'
import { InputPages, type PageExecution } from './InputPages'
import { inputSteps, pageFailure } from './inputSteps'
import { insertInput, insertionPoint } from './insertInput'
import { TaskFields } from './TaskFields'
import { TaskResults } from './TaskResults'
import { taskValues } from './taskValues'
import type { usePageDesigner } from './usePageDesigner'
import './page-designer.css'

interface Props extends PageExecution {
  designer: ReturnType<typeof usePageDesigner>
  width: number
  preferredWidth: number
  onWidth: (value: number) => void
  onWidthEnd: (value: number) => void
  disabled: boolean
  execution: ExecutionDetail | null
  savingFirst: boolean
  runGraph?: FlowGraph
  recovery?: ReactNode
}

export function ScreenBuilder({designer, width, preferredWidth, onWidth, onWidthEnd, disabled, execution, savingFirst, onRun, runGraph, recovery, ...actions}: Props) {
  const result = useRef<HTMLElement>(null)
  const previousRun = useRef(execution?.id)
  const previousStatus = useRef(execution?.status)
  useEffect(() => {
    // 이미 끝난 실행이 있는 상태로 페이지를 처음 열 때는 입력란부터 보여준다.
    if (execution?.id === previousRun.current && execution?.status === previousStatus.current) return
    previousRun.current = execution?.id
    previousStatus.current = execution?.status
    if (!execution?.id || !['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(execution.status)) return
    if (result.current && !result.current.closest('[inert]')) result.current.scrollIntoView({ block: 'nearest' })
  }, [execution?.id, execution?.status])
  const name = useEditorStore(s => s.flowName)
  // 캔버스에서 바꾼 노드와 연결을 다음 전환 때 바로 반영한다.
  useEditorStore(s => designer.open ? s.nodes : undefined)
  useEditorStore(s => designer.open ? s.edges : undefined)
  const graph = (actions.running && execution && runGraph) || useEditorStore.getState().getGraph()
  const steps = reachableNodes(graph).filter(n => !['start','end','note','group'].includes(n.type))
  const maxWidth = Math.max(360, width - 390)
  const side = Math.min(maxWidth, Math.max(360, preferredWidth))
  let screen: WorkScreen
  try {
    screen = designer.draft ?? initialPage(graph, name)
  } catch (error) {
    return <div className="fl-page-unavailable" role="alert">
      <strong>저장된 페이지를 불러올 수 없습니다.</strong>
      <p>{error instanceof Error && error.message}</p>
      <button type="button" className="wk-btn" onClick={() => designer.change(initialPage({ ...graph, nodes: graph.nodes.map(n => ({ ...n, workScreen: undefined })) }, name))}>새 초안으로 수정</button>
    </div>
  }
  if (recovery) return <section className="fl-page-designer" inert={!designer.open}>
    <div className="fl-page-stage"><div className="fl-page-preview">{recovery}</div></div>
  </section>
  const patch = (changes: Partial<WorkScreen>) => designer.change({ ...screen, ...changes })
  const canRun = !disabled && !!steps.length
  const addStep = (afterId?: string) => {
    const state = useEditorStore.getState()
    if (state.readOnly || disabled || !designer.open) return
    const added = insertInput(state.getGraph(), afterId)
    if (!added) return
    state.importGraph(added.graph)
    designer.select(true, { id: 'node:' + added.id, run: execution?.id })
    requestAnimationFrame(() => {
      const title = document.querySelector<HTMLInputElement>('.ip-edit-node input[data-stage-title]')
      title?.focus()
      title?.select()
    })
  }
  const meta = <div className="fl-page-titles">
    <label>페이지 제목<input value={screen.title} maxLength={120} onChange={e => patch({title:e.target.value})}/></label>
    <label>버튼 이름<input value={screen.submit ?? ''} maxLength={40} placeholder="실행" onChange={e => patch({submit:e.target.value})}/></label>
    <label>설명 <span>선택</span><input value={screen.description ?? ''} placeholder="예시 · 주문 번호로 결제 내역을 조회합니다." onChange={e => patch({description:e.target.value})}/></label>
  </div>
  const resize = width >= 820 && <ResizeHandle axis="x" sign={-1} size={side} min={360} max={maxWidth} defaultSize={440} onResize={onWidth} onResizeEnd={onWidthEnd} ariaLabel="페이지 설정 너비 조절"/>
  const pages = inputSteps(graph)
  const inputKeys = keysFor(steps, 'input')
  const canAdd = !!insertionPoint(graph)
  const empty = !steps.length && canAdd && !screen.fields.length && !inputKeys.length
  if (pages.steps.length || actions.pending || (designer.focused && steps.some(usesApp))) return <InputPages {...actions}
    screen={screen} designer={designer} nodes={steps} executedNodes={runGraph?.nodes} edges={graph.edges} pages={pages} execution={execution}
    disabled={disabled} settingsWidth={side} resize={resize} meta={meta}
    savingFirst={savingFirst} onRun={onRun} onInsert={id => insertionPoint(graph, id) ? () => addStep(id) : undefined}/>
  return <section className="fl-page-designer" aria-label="페이지 편집" inert={!designer.open}>
    <section className="wk fl-page-stage" aria-label="실행자 화면">
      {!actions.running && <AppSchemeSettings nodes={steps} disabled={disabled}/>}
      <div className="fl-page-preview">
        <article className="wk-card">
          <span className="wk-glyph form"><AppIcon name="file" size={21}/></span>
          <h1>{screen.title || '페이지 제목'}</h1>
          {screen.description && <p className="wk-muted">{screen.description}</p>}
          {empty ? <div className="wk-actions">
            <button type="button" className="wk-btn primary" disabled={disabled} onClick={() => addStep()}>
              <AppIcon name="plus" size={16}/>첫 입력 단계 추가
            </button>
          </div> : <form className="fa-form" autoComplete="off" onSubmit={e=>{
            e.preventDefault()
            if (canRun) onRun(taskValues(e.currentTarget, screen.fields))
          }}>
            <TaskFields fields={screen.fields} disabled={disabled}/>
            <div className="wk-actions">
              <small>{!steps.length ? '워크플로에 실행할 노드를 추가하세요.' : savingFirst ? '저장 후 실제 실행' : '실제 실행'}</small>
              <button className="wk-btn primary" type="submit" disabled={!canRun}>
                <AppIcon name="play" size={15}/>{screen.submit || '실행'}
              </button>
            </div>
          </form>}
        </article>
        {(execution || !!screen.results?.length) && <section ref={result} className="wk-card fl-page-result" aria-label="페이지 실행 결과">
          <div className="wk-card-top"><strong>실행 결과</strong>
            {execution && <span className={'wk-status ' + execution.status}>{statusNames[execution.status]}</span>}
          </div>
          {execution && pageFailure(execution) && <p role="alert">{pageFailure(execution)}</p>}
          <AppHandoff nodes={runGraph?.nodes ?? steps} execution={execution}/>
          <TaskResults results={screen.results} steps={steps} execution={execution}/>
        </section>}
      </div>
    </section>
    {resize}
    <aside className="fl-page-properties" aria-label="페이지 설정" style={{width:side}}>
      <div className="fl-page-properties-head"><h2>페이지 설정</h2>
        {designer.dirty && <button type="button" className="wk-link" disabled={disabled} onClick={designer.discard}>초안 취소</button>}
      </div>
      {designer.error && <div className="fl-page-error" role="alert">{designer.error}</div>}
      <fieldset disabled={disabled} className="fl-page-body">
        {meta}
        {!empty && canAdd && <button type="button" className="ip-add-step" onClick={() => addStep()}>
          <AppIcon name="plus" size={15}/>시작 뒤에 입력 단계 추가
        </button>}
        {!empty && <PageFields resultEntry={designer.selection} screen={screen} steps={steps} inputKeys={inputKeys} onChange={designer.change}
          section={!screen.fields.length && !inputKeys.length ? 'results' : undefined}/>}
      </fieldset>
    </aside>
  </section>
}

import { asTextEdit, markTextEvent, TextHistory, undoDirection, type TextSnapshot, type UndoDirection } from './textHistory'

type Field = HTMLInputElement | HTMLTextAreaElement
type LocalEdit = { history: TextHistory; before: TextSnapshot; composing: boolean }
const nonText = new Set(['checkbox', 'radio', 'range', 'file', 'button', 'reset', 'submit', 'image', 'hidden', 'color'])

function textField(target: EventTarget | null): target is Field {
  return target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && !nonText.has(target.type))
}

function snapshot(field: Field): TextSnapshot {
  const { value, selectionStart, selectionEnd, selectionDirection } = field
  if (selectionStart == null || selectionEnd == null) return { value }
  return selectionDirection === 'backward'
    ? { value, anchor: selectionEnd, head: selectionStart }
    : { value, anchor: selectionStart, head: selectionEnd }
}

function applyValue(field: Field, change: TextSnapshot, inputType: string) {
  // Use the native setter, so React sees the changed value on the ensuing input event.
  const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, change.value)
  const { anchor, head } = change
  if (anchor != null && head != null && field.selectionStart != null) {
    field.setSelectionRange(Math.min(anchor, head), Math.max(anchor, head), head < anchor ? 'backward' : 'forward')
  }
  asTextEdit(() => field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType })), inputType.startsWith('history'))
}

/** Insert a picked variable just like a paste, retaining the prior selection for undo. */
export function insertFieldText(field: Field, text: string) {
  if (field.readOnly || field.disabled) return
  field.focus()
  const start = field.selectionStart ?? field.value.length
  const end = field.selectionEnd ?? start
  const inputType = 'insertReplacementText'
  if (!field.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType, data: text }))) return
  const value = field.value.slice(0, start) + text + field.value.slice(end)
  applyValue(field, { value, anchor: start + text.length, head: start + text.length }, inputType)
}

/**
 * Chromium's edit history is shared across text boxes. Even a blank, focused box can undo
 * changes to another box. Keep history on each mounted field, never in a persisted store.
 * Chip and code editors own their contenteditable histories.
 */
export function installFieldUndo(doc: Document) {
  const fields = new WeakMap<Field, LocalEdit>()
  const session = (field: Field) => {
    let state = fields.get(field)
    if (!state) {
      state = { history: new TextHistory(), before: snapshot(field), composing: false }
      fields.set(field, state)
    }
    return state
  }
  const replay = (field: Field, direction: UndoDirection) => {
    const state = fields.get(field)
    if (!state || field.readOnly || field.disabled || state.composing) return
    const next = state.history.step(direction, snapshot(field))
    if (!next) return
    applyValue(field, next, direction === 'undo' ? 'historyUndo' : 'historyRedo')
    state.before = snapshot(field)
  }
  const keydown = (event: KeyboardEvent) => {
    const field = event.target
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
    const direction = undoDirection(event)
    if (!textField(field)) {
      if (direction && (field instanceof HTMLSelectElement || field instanceof HTMLInputElement)) event.preventDefault()
      return
    }
    const state = session(field)
    if (state.composing) return
    if (direction) {
      event.preventDefault()
      replay(field, direction)
    } else {
      // Some edits (e.g. the number spinner) have no beforeinput.
      state.before = snapshot(field)
    }
  }
  const beforeInput = (event: InputEvent) => {
    const field = event.target
    if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
      // Edit menu / OS shortcuts can target the last edited element, even after focus moved.
      const active = doc.activeElement
      if (active === field && !textField(active) && active instanceof HTMLElement && active.isContentEditable) return
      event.preventDefault()
      event.stopPropagation()
      if (textField(active)) replay(active, event.inputType === 'historyUndo' ? 'undo' : 'redo')
      return
    }
    if (!textField(field)) return
    const state = session(field)
    if (!state.composing) state.before = snapshot(field)
  }
  const onEdit = (event: Event) => {
    const field = event.target
    if (!textField(field)) return
    markTextEvent(event)
    const state = session(field)
    if (state.composing && event.type !== 'compositionend') return
    state.composing = false
    const after = snapshot(field)
    const type = event instanceof InputEvent ? event.inputType : event.type
    if (type !== 'historyUndo' && type !== 'historyRedo') state.history.record(state.before, after, type)
    state.before = after
  }
  const onFocus = (event: FocusEvent | CompositionEvent) => {
    const field = event.target
    if (!textField(field)) return
    if (event.type === 'focusout' && (field.type === 'password' || field.autocomplete === 'one-time-code')) {
      fields.delete(field)
      return
    }
    const state = session(field)
    state.history.breakGroup()
    state.before = snapshot(field)
    state.composing = event.type === 'compositionstart'
  }

  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  doc.addEventListener('focusin', onFocus, options)
  doc.addEventListener('focusout', onFocus, options)
  doc.addEventListener('compositionstart', onFocus, options)
  doc.addEventListener('compositionend', onEdit, options)
  doc.addEventListener('keydown', keydown, options)
  doc.addEventListener('beforeinput', beforeInput, options)
  doc.addEventListener('input', onEdit, options)
  doc.addEventListener('change', onEdit, options)
  return () => controller.abort()
}

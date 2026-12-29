export type TextSnapshot = { value: string; anchor?: number; head?: number }
export type UndoDirection = 'undo' | 'redo'
type UndoKey = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing' | 'keyCode'>

export function undoDirection(event: UndoKey): UndoDirection | undefined {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing || event.keyCode === 229) return
  const key = event.key.toLowerCase()
  if (event.code === 'KeyZ' || key === 'z') return event.shiftKey ? 'redo' : 'undo'
  if (event.code === 'KeyY' || key === 'y') return 'redo'
}

// Text editors with their own event model (chips, CodeMirror) also update the workflow model.
let editingText = false
let replaying = false
export function asTextEdit<T>(callback: () => T, replay = false): T {
  const outer = editingText
  const outerReplay = replaying
  replaying = replay || outerReplay
  editingText = true
  try { return callback() } finally { editingText = outer; replaying = outerReplay }
}
// React onChange runs while the native event bubbles. Don't classify the next click (or a
// keyboard command while the input still has focus) as text. Keep no reference to a field.
let textEvent: WeakRef<Event> | undefined
export function markTextEvent(event: Event) { textEvent = new WeakRef(event) }
export function isTextReplay() { return replaying }
export function isTextEdit() { return editingText || !!textEvent?.deref()?.eventPhase }

type Edit = { before: TextSnapshot; after: TextSnapshot }
const mergeable = new Set(['insertText', 'deleteContentBackward', 'deleteContentForward'])
const maxEdits = 80
const maxChars = 2_000_000
const weight = (edit: Edit) => edit.before.value.length + edit.after.value.length

/** One history per field. No document-wide fallback, including at an empty undo/redo boundary. */
export class TextHistory {
  private edits: Edit[] = []
  private cursor = 0
  private size = 0
  private group = ''
  private last = 0

  breakGroup() { this.group = '' }
  clear() {
    this.edits = []
    this.cursor = this.size = 0
    this.breakGroup()
  }

  private sync(current: TextSnapshot) {
    const expected = this.cursor ? this.edits[this.cursor - 1].after : this.edits[0]?.before
    if (expected && expected.value !== current.value) this.clear()
  }

  record(before: TextSnapshot, after: TextSnapshot, inputType = '') {
    this.sync(before)
    if (before.value === after.value) return
    for (const edit of this.edits.splice(this.cursor)) this.size -= weight(edit)
    const previous = this.edits.at(-1)
    const now = Date.now()
    const group = mergeable.has(inputType) ? inputType : ''
    if (previous && group && group === this.group && now - this.last < 800 &&
        before.anchor === before.head && previous.after.anchor === before.anchor &&
        previous.after.head === before.head && after.anchor === after.head) {
      this.size += after.value.length - previous.after.value.length
      previous.after = after
    } else {
      const edit = { before, after }
      this.edits.push(edit)
      this.size += weight(edit)
    }
    // Keep the most recent edit even if it is a single large paste.
    while (this.edits.length > maxEdits || (this.size > maxChars && this.edits.length > 1)) {
      this.size -= weight(this.edits.shift()!)
    }
    this.cursor = this.edits.length
    this.group = group
    this.last = now
  }

  step(direction: UndoDirection, current: TextSnapshot): TextSnapshot | undefined {
    this.sync(current)
    this.breakGroup()
    if (direction === 'undo') return this.cursor ? this.edits[--this.cursor].before : undefined
    return this.cursor < this.edits.length ? this.edits[this.cursor++].after : undefined
  }
}

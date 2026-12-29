const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

const api = {}
const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/textHistory.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
new Function('exports', code)(api)
const { TextHistory, undoDirection, isTextEdit, isTextReplay, markTextEvent, asTextEdit } = api

const at = (value, anchor = value.length, head = anchor) => ({ value, anchor, head })

test('native text, chips and programmatic replays mark only the current dispatch', () => {
  const listener = new EventTarget()
  listener.addEventListener('input', e => {
    markTextEvent(e)
    assert.ok(isTextEdit())
  })
  listener.dispatchEvent(new Event('input'))
  assert.equal(isTextEdit(), false)
  assert.throws(() => asTextEdit(() => {
    assert.ok(isTextEdit())
    asTextEdit(() => assert.ok(isTextReplay()), true)
    assert.equal(isTextReplay(), false)
    throw new Error('interrupted edit')
  }), /interrupted/)
  assert.equal(isTextEdit(), false)
  assert.equal(isTextReplay(), false)
})

test('Ctrl and Cmd, Korean physical keys, IME and redo shortcuts', () => {
  const base = { key: 'ㅋ', code: 'KeyZ', ctrlKey: true }
  assert.equal(undoDirection(base), 'undo')
  assert.equal(undoDirection({ ...base, shiftKey: true }), 'redo')
  assert.equal(undoDirection({ ...base, code: 'KeyY' }), 'redo')
  assert.equal(undoDirection({ key: 'Z', metaKey: true }), 'undo')
  assert.equal(undoDirection({ key: 'y', metaKey: true }), 'redo')
  for (const veto of [{ isComposing: true }, { keyCode: 229 }, { altKey: true }, { ctrlKey: false }]) {
    assert.equal(undoDirection({ ...base, ...veto }), undefined)
  }
})

test('typing coalesces on one field only, including backward selection and redo boundary', () => {
  const a = new TextHistory(), b = new TextHistory()
  const start = at('상품', 2, 0)
  a.record(start, at('p'), 'insertText')
  a.record(at('p'), at('pa'), 'insertText')
  a.record(at('pa'), at('pay'), 'insertText')
  b.record(at(''), at('카드'), 'insertCompositionText')
  a.breakGroup()
  a.record(at('pay'), at('pay!'), 'insertText')
  assert.deepEqual(a.step('undo', at('pay!')), at('pay'))
  assert.deepEqual(a.step('undo', at('pay')), start)
  assert.equal(a.step('undo', start), undefined)
  assert.deepEqual(b.step('undo', at('카드')), at(''))
  assert.deepEqual(a.step('redo', start), at('pay'))
  a.record(at('pay'), at('other'), 'insertFromPaste')
  assert.equal(a.step('redo', at('other')), undefined)
  assert.equal(a.step('undo', at('external')), undefined)
  assert.equal(a.step('undo', at('other')), undefined)
})

test('cursor moves, cut and paste have separate undo steps and history is bounded', () => {
  const h = new TextHistory()
  h.record(at(''), at('abc'), 'insertText')
  h.record(at('abc', 1), at('axybc', 3), 'insertText')
  h.record(at('axybc', 1, 3), at('abc', 1), 'deleteByCut')
  h.record(at('abc', 1), at('a123bc', 4), 'insertFromPaste')
  assert.deepEqual(h.step('undo', at('a123bc')), at('abc', 1))
  assert.deepEqual(h.step('undo', at('abc')), at('axybc', 1, 3))
  assert.deepEqual(h.step('undo', at('axybc')), at('abc', 1))
  assert.deepEqual(h.step('undo', at('abc')), at(''))
  for (let i = 0; i < 90; i++) h.record(at(String(i)), at(String(i + 1)))
  for (let i = 90; i > 10; i--) assert.deepEqual(h.step('undo', at(String(i))), at(String(i - 1)))
  assert.equal(h.step('undo', at('10')), undefined)
})

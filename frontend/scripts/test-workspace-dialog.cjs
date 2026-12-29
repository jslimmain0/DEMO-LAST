const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const vm = require('node:vm')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const api = { adminApi: {}, workspacesApi: {} }
const scope = { connected: true, localStatus: 'ready' }
let canEdit = true
const modules = {
  react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
  '../auth/AuthContext': { usePermissions: () => ({ canEdit }) },
  '../app/WorkspaceContext': { useApi: () => api, useWorkspace: () => scope },
  '@tanstack/react-query': {
    useQueryClient() {}, useMutation: () => ({}),
    useQuery: ({ queryKey }) => ({ data: queryKey[2] === 'members'
      ? [{ username: 'alice', role: 'EDITOR' }, { username: 'bob', role: 'VIEWER' }] : [] }),
  },
  './Modal': { Modal: ({ children }) => children },
  '../lib/catalog': { matchesCatalog: () => true }, '../design/ui': { ui: {} },
}
const source = fs.readFileSync(require.resolve('../src/components/WorkspaceDialog.tsx'), 'utf8')
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
const component = {}
vm.runInNewContext(code, { exports: component, require: name => modules[name] ?? {} })
function render(kind, myRole, canManage = false, listed = true) {
  const current = { id: 'test', name: '테스트', origin: kind === 'PERSONAL' ? 'local' : 'server', kind, myRole, canManage }
  scope.current = current
  scope.workspaces = listed ? [current] : []
  return renderToStaticMarkup(React.createElement(component.WorkspaceDialog, { current }))
}
const pc = render('PERSONAL', 'OWNER')
assert.match(pc, /내 PC · 개인 공간/)
assert.match(pc, /편집 가능/)
assert.doesNotMatch(pc, /H2|멤버 관리/)
const publicSpace = render('PUBLIC', 'EDITOR')
assert.match(publicSpace, /회사 서버 · 공용 공간/)
assert.doesNotMatch(publicSpace, /게스트|disabled=""/)
const owner = render('TEAM', 'OWNER', true)
assert.match(owner, /팀 관리 · 편집 가능/)
assert.match(owner, /alice 역할/)
assert.match(owner, /value="VIEWER">열람자/)
assert.match(owner, /워크스페이스 삭제/)
const editor = render('TEAM', 'EDITOR')
assert.doesNotMatch(editor, /워크스페이스 삭제|alice 역할|OWNER|EDITOR|VIEWER/)
assert.match(editor, /편집 가능/)
function checkReadOnly(html) {
  assert.match(html, /읽기 전용/)
  assert.match(html, /<button disabled=""[^>]*>⬇ 가져오기/)
  assert.match(html, /<button style="[^"]*">⬆ 내보내기/)
  assert.doesNotMatch(html, /워크스페이스 삭제|alice 역할|편집 가능/)
}
checkReadOnly(render('TEAM', 'VIEWER'))
canEdit = false
checkReadOnly(render('PUBLIC', 'EDITOR'))
checkReadOnly(render('TEAM', 'OWNER', true))
canEdit = true
assert.match(render('TEAM', 'VIEWER', false, false), /접근할 수 없습니다/)
scope.remoteError = true
assert.doesNotMatch(render('TEAM', 'OWNER', true), /편집 가능|가져오기|멤버 추가/)
assert.match(render('PERSONAL', 'OWNER'), /편집 가능/)
console.log('PASS: workspace dialog distinguishes PC, public, team, read-only account and inaccessible spaces')

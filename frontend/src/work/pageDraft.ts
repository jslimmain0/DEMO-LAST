import { choiceList, isChoice } from '../lib/choiceFields'
import { reachableNodes } from '../lib/reachable'
import type { FlowGraph, GraphNode, WorkScreen } from '../api/types'
import { keyOK, keysFor, resultKeyOK, resultKeys, screenOf } from './model'

export function initialPage(graph: FlowGraph, name: string): WorkScreen {
  const existing = screenOf(graph)
  if (existing) return existing
  if (graph.nodes.find(n => n.type === 'start')?.workScreen != null) {
    throw new Error('저장된 페이지 형식을 확인하세요.')
  }
  return {
    title: name.trim() || graph.name?.trim() || '새 페이지',
    submit: '실행',
    description: '',
    fields: keysFor(reachableNodes(graph), 'input').map(key => ({ key, label: key, kind: 'text' })),
    results: [],
  }
}

// resultValue는 배열 첫 항목을 생략할 수 있다. 비밀값의 상위 객체와 하위 경로도 가린다.
function resultPath(key: string) {
  return key.trim().replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)
}

function sameBranch(a: string[], b: string[]) {
  return a.every((part, i) => i >= b.length || part === b[i])
}

export function isSecretResult(node: GraphNode, key: string): boolean {
  const path = resultPath(key)
  const indexed = key.trim().startsWith('[')
  const overlaps = (secret: string) => {
    const parts = resultPath(secret)
    const secretIndexed = secret.trim().startsWith('[')
    return sameBranch(path, parts)
      || (indexed && !secretIndexed && sameBranch(path.slice(1), parts))
      || (!indexed && secretIndexed && sameBranch(path, parts.slice(1)))
  }
  return !!(node.outputs?.some(o => o.type === 'secret' && overlaps(o.key))
    || node.vars?.some(v => v.secret && overlaps(v.key)))
}

function hasEmptySegment(key: string) {
  return key.startsWith('.') || key.endsWith('.') || key.includes('..')
}

/** 새 결과의 후보만 제한한다. 기존 페이지와 직접 입력한 경로는 그대로 둔다. */
export function publicResultKeys(node?: GraphNode): string[] {
  if (!node || ['start', 'end', 'note', 'group'].includes(node.type)) return []
  // AgentRequestBuilder는 명시한 반환 목록을 우선한다. 빈 목록이면 아무 값도 전달하지 않는다.
  const agent = node.type === 'tcp' || node.type === 'transform' || (node.type === 'http' && node.reqMode !== 'client')
  const explicit = agent ? node.agentOutputs : undefined
  if (explicit != null && !Array.isArray(explicit)) return []
  const keys = explicit == null ? resultKeys(node) : [...new Set(explicit.filter(resultKeyOK))]
  return keys.filter(key => !hasEmptySegment(key)
    && !(agent && /^_tcpTransport(?:$|\.|\[)/.test(key))
    && !isSecretResult(node, key))
}

export function preparePage(graph: FlowGraph, draft: WorkScreen): WorkScreen {
  const start = graph.nodes.find(n => n.type === 'start')
  if (!start) throw new Error('워크플로에 시작 노드가 필요합니다.')
  const title = draft.title.trim()
  if (!title || title.length > 120) throw new Error('페이지 제목을 1~120자로 입력하세요.')
  if (draft.fields.length > 80) throw new Error('입력 항목은 최대 80개까지 추가할 수 있습니다.')

  const keys = new Set<string>()
  const fields = draft.fields.map((field, i) => {
    const key = field.key.trim()
    const label = field.label.trim()
    if (!label || !key) throw new Error(`${i + 1}번 입력 항목의 이름과 키를 입력하세요.`)
    if (!keyOK(key)) throw new Error(`${i + 1}번 입력 키의 형식을 확인하세요.`)
    if (keys.has(key)) throw new Error(`${i + 1}번 입력 키가 중복됩니다.`)
    keys.add(key)
    const { options, ...rest } = field
    if (!isChoice(field.kind)) return { ...rest, key, label }
    const legacy = options?.every(option => typeof option === 'string')
    const { choices, problem } = choiceList(field.kind, legacy ? options.filter(v => v.trim()) : options)
    if (problem) throw new Error(`${label} · ${problem}`)
    return { ...rest, key, label, options: legacy ? choices.map(v => v.value) : choices }
  })

  const seen = new Set<string>()
  const results = draft.results?.map((result, i) => {
    const label = result.label.trim()
    const key = result.key.trim()
    const node = graph.nodes.find(n => n.id === result.node)
    if (!node || ['start', 'end', 'note', 'group'].includes(node.type)) {
      throw new Error(`${i + 1}번 결과의 노드를 다시 선택하세요.`)
    }
    if (!label || !key) throw new Error(`${i + 1}번 결과의 이름과 경로를 입력하세요.`)
    if (hasEmptySegment(key)) {
      throw new Error(`${i + 1}번 결과 경로의 형식을 확인하세요.`)
    }
    if (isSecretResult(node, key)) throw new Error(`${i + 1}번 결과에 시크릿을 표시할 수 없습니다.`)
    const id = JSON.stringify([node.id, key])
    if (seen.has(id)) throw new Error(`${i + 1}번 결과의 노드와 경로가 중복됩니다.`)
    seen.add(id)
    return { ...result, label, key }
  })

  const screen = { ...draft, title, description: draft.description?.trim(), submit: draft.submit?.trim(), fields, results }
  const validate = (workScreen: WorkScreen) => screenOf({ nodes: [{ ...start, workScreen }], edges: [] })
  try {
    validate(screen)
  } catch {
    validate({ ...screen, results: [] })
    throw new Error('실행 결과의 경로를 확인하세요.')
  }
  return screen
}

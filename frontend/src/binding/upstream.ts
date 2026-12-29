// 선택 노드의 '상위(이전) 노드'들이 제공하는 바인딩 가능 항목(요청/응답 규격)을 계산.
import type { Edge, Node } from '@xyflow/react'
import { asGraphNode } from '../canvas/graphAdapter'
import { getReachInfoCached, isUnreachableExecutable } from '../lib/reachable'
import { requestOutputs, type RequestOutput } from './requestFields'

export interface BindableItem {
  key: string
  label?: string
  type?: string
  scope: 'req' | null // null=응답(출력), 'req'=요청값
  group: 'response' | 'request'
  tag?: string        // 피커 칩의 텍스트 태그 덮어쓰기(기본 응답/요청) — Mock 소스(요청 본문/시크릿/상태)용
}

export interface BindableSource {
  id: string
  name: string
  cat?: string
  type: string
  items: BindableItem[]
  requestOutputs?: RequestOutput[] // 이전 단계의 명시적인 출력만 HTTP 필드나 조건식에 바로 연결
}

/** targetId 의 모든 조상(상위) 노드를 역방향 BFS 로 수집해 바인딩 항목 목록을 만든다. (모듈 내부 전용) */
function upstreamSources(nodes: Node[], edges: Edge[], targetId: string): BindableSource[] {
  const incoming = new Map<string, string[]>()
  for (const e of edges) {
    if (!incoming.has(e.target)) incoming.set(e.target, [])
    incoming.get(e.target)!.push(e.source)
  }
  const ancestors: string[] = []
  const seen = new Set<string>([targetId])
  const queue = [...(incoming.get(targetId) ?? [])]
  while (queue.length) {
    const id = queue.shift() as string
    if (seen.has(id)) continue
    seen.add(id)
    ancestors.push(id)
    for (const p of incoming.get(id) ?? []) queue.push(p)
  }

  const byId = new Map(nodes.map((n) => [n.id, n]))
  const target = byId.get(targetId)?.data.type
  const reach = target === 'http' || target === 'if' || target === 'assert' ? getReachInfoCached(nodes, edges) : null
  const sources: BindableSource[] = []
  for (const id of ancestors) {
    const rf = byId.get(id)
    if (!rf) continue
    const n = asGraphNode(rf.data)
    const items: BindableItem[] = []
    // HTTP 응답이 통짜형(text/binary)이면 키가 없으므로 본문 전체(body) 한 항목만 노출.
    // 키형(json/xml/form)·기타 노드는 선언된 출력 키를 그대로 노출.
    const rt = n.type === 'http' ? n.respType ?? 'json' : undefined
    if (rt === 'text' || rt === 'binary') {
      items.push({ key: 'body', type: rt === 'binary' ? 'binary' : 'string', scope: null, group: 'response' })
    } else {
      for (const o of n.outputs ?? []) items.push({ key: o.key, type: o.type, scope: null, group: 'response' })
    }
    // HTTP 상태코드 — 검증 노드에서 {{ httpStatus@노드 }} == 200 / != 404 로 상태 검증
    if (n.type === 'http' && !items.some((it) => it.key === 'httpStatus')) {
      items.push({ key: 'httpStatus', type: 'HTTP 상태', scope: null, group: 'response' })
    }
    if (n.type === 'wait') {
      // 콜백 대기 노드 고정 제공 항목 — 수신 URL(실행 시 시드)과 콜백 원문(body). 선언 outputs 는 위에서 이미 노출.
      if (!items.some((it) => it.key === 'url')) items.push({ key: 'url', type: '수신 URL', scope: null, group: 'response' })
      if (!items.some((it) => it.key === 'body')) items.push({ key: 'body', type: 'string', scope: null, group: 'response' })
    }
    for (const v of n.vars ?? []) if (v.key) items.push({ key: v.key, scope: null, group: 'response' })
    for (const tab of ['params', 'headers', 'body'] as const) {
      for (const f of n.fields?.[tab] ?? []) if (f.key) items.push({ key: f.key, scope: 'req', group: 'request' })
    }
    for (const field of n.waitFields ?? []) {
      if (!field.key) continue
      const label = n.type === 'input' ? field.label?.trim() : undefined
      items.push({ key: field.key, scope: null, group: 'response',
        ...(label && label !== field.key ? { label, tag: '입력' } : {}),
      })
    }
    // TCP 출력 키는 응답 전문 선택 시 node.outputs 로 동기화된다(위에서 이미 노출)
    if (items.length > 0) {
      const source: BindableSource = { id: n.id, name: n.name ?? id, cat: n.cat, type: n.type, items }
      if (reach && !isUnreachableExecutable(rf, reach)) source.requestOutputs = requestOutputs(n)
      sources.push(source)
    }
  }
  return sources
}

/**
 * 조상 소스에 더해, 그래프의 <b>모든 wait(콜백 대기) 노드의 수신 URL</b> 을 바인딩 소스로 노출한다.
 * 수신 URL 은 실행 시작 시점에 확정(컨텍스트 시드)되므로 wait 보다 앞의 노드에서도 꽂을 수 있다
 * — 결제요청의 returnUrl/notiUrl 에 넣는 표준 패턴.
 */
export function bindableSources(nodes: Node[], edges: Edge[], targetId: string, envVars: Record<string, string> = {}, inputVars: Record<string, string> = {}): BindableSource[] {
  const sources = upstreamSources(nodes, edges, targetId)
  const seen = new Set(sources.map((s) => s.id))
  // 활성 환경(dev/staging/prod)의 변수 — 어느 노드에서나 `{{ 키@env }}` 로 꽂을 수 있다(실행 시 주입).
  const envKeys = Object.keys(envVars)
  if (envKeys.length) {
    sources.unshift({
      id: 'env',
      name: '환경 변수',
      type: 'env',
      items: envKeys.map((k) => ({ key: k, tag: '환경', scope: null, group: 'response' as const })),
    })
  }
  // 실행 입력(런타임 파라미터) — `{{ 키@input }}`. 저장된 입력값 키를 노출.
  const inputKeys = Object.keys(inputVars)
  if (inputKeys.length) {
    sources.unshift({
      id: 'input',
      name: '실행 입력',
      type: 'input',
      items: inputKeys.map((k) => ({ key: k, type: '입력', scope: null, group: 'response' as const })),
    })
  }
  for (const rf of nodes) {
    if (rf.id === targetId || seen.has(rf.id)) continue
    const n = asGraphNode(rf.data)
    if (n.type !== 'wait') continue
    sources.push({
      id: n.id,
      name: `${n.name ?? n.id} (수신 URL)`,
      cat: n.cat,
      type: n.type,
      items: [{ key: 'url', type: '수신 URL', scope: null, group: 'response' }],
    })
  }
  return sources
}

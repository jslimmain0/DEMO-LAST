import type { ExecutionDetail, GraphNode } from '../api/types'
import { resultKeyOK, resultKeys, resultValue } from './model'
import { isSecretResult } from './pageDraft'

export const androidUA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
export const iphoneUA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
export const usesApp = (node: GraphNode) => node.type === 'http' && !!node.appScheme
export function appHeaders(node: GraphNode, headers: {key: string; value: string}[]) {
  if (!usesApp(node)) return headers
  return [...headers.filter(h => h.key.trim().toLowerCase() !== 'user-agent'),
    {key: 'User-Agent', value: (node.appScheme?.userAgent ?? androidUA).trim()}]
}

export function schemeIssue(node: GraphNode) {
  if (!usesApp(node)) return
  if (node.reqMode?.toLowerCase() === 'client') return '실행 위치를 내 PC 또는 서버로 변경하세요. 브라우저에서는 User-Agent를 지정할 수 없습니다.'
  const ua = node.appScheme?.userAgent ?? androidUA
  if (typeof ua !== 'string' || !ua.trim() || /[^ -~]/.test(ua) || ua.includes('{{') || ua.length > 512) {
    return 'User-Agent를 줄바꿈 없이 영문, 숫자, 기호로 1~512자까지 입력하세요.'
  }
  const path = node.appScheme?.responseKey
  if (path == null) return
  if (!resultKeyOK(path) || !/^(?:[\p{L}\p{N}_-]+|\[\d+\])(?:\.[\p{L}\p{N}_-]+|\[\d+\])*$/u.test(path)) return '앱 주소를 받을 응답 경로를 확인하세요.'
  if (isSecretResult(node, path)) return '시크릿을 QR에 표시할 수 없습니다.'
  if (node.agentOutputs && !node.agentOutputs.includes(path)) return '실행기가 반환할 수 있는 응답 경로를 선택하세요.'
}

const blocked = new Set(['http', 'https', 'javascript', 'vbscript', 'file', 'data', 'blob', 'about', 'ftp',
  'ws', 'wss', 'content', 'chrome', 'chrome-extension', 'market', 'tel', 'sms', 'mailto', 'shell', 'ms-settings'])

// 응답을 실행하거나 HTML에서 링크를 추출하지 않는다. 한 개의 완전한 앱 주소만 QR로 변환한다.
export function appAddress(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 4096 || /[\p{Cc}\p{Cf}]|\{\{|\*{3}|•{3}|\[REDACTED\]/iu.test(value)) return
  const uri = value.trim()
  const scheme = /^([a-z][a-z\d+.-]{0,63}):\/\/[^\s<>"'\\]+$/i.exec(uri)?.[1].toLowerCase()
  if (!scheme || blocked.has(scheme)) return
  if (scheme === 'intent') {
    const part = uri.split('#Intent;')
    if (part.length !== 2 || !uri.endsWith(';end')) return
    const fields = part[1].split(';').filter(s => /^scheme=/i.test(s))
    if (fields.length !== 1) return
    const target = /^scheme=([a-z][a-z\d+.-]{0,63})$/i.exec(fields[0])?.[1].toLowerCase()
    if (!target || target === 'intent' || blocked.has(target)) return
  }
  return uri
}

export function appTransfer(nodes: GraphNode[], execution: ExecutionDetail | null) {
  if (!execution || !['SUCCEEDED', 'WAITING', 'RUNNING'].includes(execution.status)) return
  const enabled = new Map(nodes.filter(usesApp).map(n => [n.id, n]))
  if (!enabled.size) return
  // 분기에서 건너뛴 노드, 중단·실패한 실행, 이전 단계의 QR을 재사용하지 않는다.
  const step = execution.nodes.filter(n => enabled.has(n.nodeId) && n.status === 'SUCCEEDED').sort((a,b) => b.seq - a.seq)[0]
  const node = step && enabled.get(step.nodeId)
  if (!node || schemeIssue(node)) return
  const key = node.appScheme?.responseKey
  const keys = key && !(step.httpStatus && step.httpStatus >= 300 && step.httpStatus < 400)
    ? [key] : ['appScheme', 'body', ...resultKeys(node)]
  for (const path of keys) {
    if (isSecretResult(node, path) || (node.agentOutputs && !node.agentOutputs.includes(path))) continue
    const uri = appAddress(resultValue(step.output, path))
    if (uri) return { node, uri }
  }
  return { node, uri: undefined }
}

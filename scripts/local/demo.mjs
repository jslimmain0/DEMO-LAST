import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { root } from './build.mjs'

export const server = 'http://127.0.0.1:18085'
export const desktop = 'http://127.0.0.1:18185'
const samples = ['FlowLink-Payment.json', 'FlowLink-Payment-Response.json', 'FlowLink-Payment-Page.json', 'FlowLink-Payment-Steps.json']

// Only the local desktop may receive its secret. Never follow redirects or read proxy settings.
export function localRequest(token) {
  return (path, body, method = body === undefined ? 'GET' : 'POST') => new Promise((resolve, reject) => {
    const req = request(desktop, {
      agent: false, path, method, signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json', 'X-FlowLink-Local': token },
    }, res => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume()
        return reject(new Error('로컬 설정 요청 실패 (HTTP ' + res.statusCode + ')'))
      }
      let text = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { text += chunk })
      res.on('error', reject)
      res.on('end', () => {
        try { resolve(text ? JSON.parse(text) : null) }
        catch { reject(new Error('PC 앱 응답을 읽지 못했습니다.')) }
      })
    })
    req.on('error', reject)
    req.end(body === undefined ? undefined : JSON.stringify(body))
  })
}

export function readSession(file) {
  const data = JSON.parse(readFileSync(file, 'utf8'))
  if (data.baseUrl !== desktop || typeof data.token !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(data.token)) {
    throw new Error('테스트용 PC 앱의 접속 정보를 확인하지 못했습니다.')
  }
  return data.token
}

export async function openUrl(api) {
  const { url } = await api('/desktop/ticket', {})
  const prefix = desktop + '/desktop/open?ticket='
  if (typeof url !== 'string' || !url.startsWith(prefix) || !/^[a-zA-Z0-9_-]{43}$/.test(url.slice(prefix.length))) {
    throw new Error('PC 앱이 발급한 주소를 확인하지 못했습니다.')
  }
  return url + '&runtime=local'
}

async function personalWorkspace(api) {
  const workspace = (await api('/api/v1/workspaces')).find(w => w.kind === 'PERSONAL')
  if (!workspace?.id) throw new Error('개인 워크스페이스가 없습니다.')
  return workspace.id
}

async function addPaymentFolder(api, id) {
  const appFolder = JSON.parse(readFileSync(join(root, 'demo-payment-app', 'FlowLink-Payment-App-Folder.json'), 'utf8'))
  const folders = await api('/api/v1/folders?workspaceId=' + encodeURIComponent(id))
  if (folders.some(folder => !folder.parentId && folder.name === appFolder.name)) return false
  const receipt = await api('/api/v1/workspaces/' + encodeURIComponent(id) + '/folder-delivery',
    { data: appFolder, parentId: null })
  if (receipt?.folders !== 1 || receipt.flows !== 1 || receipt.mocks !== 1) {
    throw new Error('결제 앱 연동 폴더와 Mock을 확인해 주세요.')
  }
  return true
}

// Manual import only touches the local personal workspace, even on an older profile.
export function paymentFolderCommand(api) {
  let busy = false
  return async () => {
    if (busy) return '결제 앱 연동 폴더를 확인하고 있습니다. 잠시 기다려 주세요.'
    busy = true
    try {
      const added = await addPaymentFolder(api, await personalWorkspace(api))
      return added
        ? '결제 앱 연동 폴더를 추가했습니다. 제작실을 새로고침하고 내 PC → 결제 앱 연동을 여세요.'
        : '내 PC에 결제 앱 연동 폴더가 이미 있어 변경하지 않았습니다.'
    } catch {
      return '결제 앱 연동 폴더 추가를 확인하지 못했습니다. 제작실을 새로고침한 뒤 폴더가 없으면 M + Enter로 다시 시도하세요.'
    } finally {
      busy = false
    }
  }
}

// First launch only. Retrying a partially completed import never overwrites existing items.
export async function seed(data, api) {
  const done = join(data, 'payment-v1.done')
  if (existsSync(done)) return
  const id = await personalWorkspace(api)
  const current = await api('/api/v1/flows?workspaceId=' + encodeURIComponent(id))
  for (const file of samples) {
    const graph = JSON.parse(readFileSync(join(root, 'demo-payment-app', file), 'utf8'))
    if (!current.some(f => f.name === graph.name)) {
      const imported = await api('/api/v1/flows/import', { ...graph, workspaceId: id })
      if (!imported?.id) throw new Error('결제 예제를 등록하지 못했습니다.')
    }
  }
  await addPaymentFolder(api, id)
  const connection = await api('/api/v1/desktop/connection')
  if (connection.serverUrl !== server) throw new Error('시험 서버 주소가 달라 자동 연결을 중단했습니다.')
  if (!connection.connected) {
    const start = await api('/api/v1/desktop/login/start', {})
    if (start.userCode !== 'MOCK-LOGIN' || start.verificationUri !== '') throw new Error('모의 로그인만 허용됩니다.')
    const result = await api('/api/v1/desktop/login/poll')
    if (result.status !== 'ready' || result.login !== 'lab-admin') throw new Error('시험 계정으로 연결하지 못했습니다.')
  }
  const verified = await api('/api/v1/desktop/connection')
  if (verified.serverUrl !== server || !verified.connected || verified.login !== 'lab-admin') {
    throw new Error('시험 계정과 서버를 확인하지 못했습니다.')
  }
  const environments = '/api/v1/remote/environments'
  const catalog = await api(environments + '?workspaceId=public')
  if (!catalog.some(env => env.name === 'QA')) {
    await api(environments + '/QA?workspaceId=public', { vars: { baseUrl: server } }, 'PUT')
  }
  writeFileSync(done, '1', { flag: 'wx', mode: 0o600 })
  console.log('내 PC → 결제 앱 연동 폴더에서 앱 스킴 결제를 실행할 수 있습니다.')
}

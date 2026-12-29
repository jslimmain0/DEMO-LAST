// Node 24, JDK 21. The demo never starts the production launcher or touches its profile.
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { build, jar, javaCache, javaTool, portableJar, root, win } from './build.mjs'
import { desktop, localRequest, openUrl, paymentFolderCommand, readSession, seed, server } from './demo.mjs'

const args = new Set(process.argv.slice(2))
const noOpen = args.has('--no-open')
const data = resolve((win ? process.env.LOCALAPPDATA : process.env.XDG_DATA_HOME) || join(homedir(), '.local/share'), 'FlowLink-Source-Lab')
const agent = join(data, 'desktop', 'agent.json')
const bundle = join(data, 'demo')
const fixtures = join(bundle, 'fixtures')
const children = []
let stopping = false

function checkRuntime() {
  if (Number(process.versions.node.split('.')[0]) < 24) throw new Error('Node.js 24 이상이 필요합니다.')
  for (const name of ['java', 'javac']) {
    const result = spawnSync(javaTool(name), ['-version'], { encoding: 'utf8' })
    if (result.status !== 0 || !/(?:version "|javac )21(?:\.|"|\s)/.test(result.stdout + result.stderr)) {
      throw new Error(win
        ? 'JDK 21을 시작하지 못했습니다. JAVA_HOME이 영문 경로의 JDK 21을 가리키는지 확인하세요.'
        : 'JDK 21을 찾지 못했습니다. JAVA_HOME을 확인하세요.')
    }
  }
}

async function checkPort(url) {
  const port = Number(new URL(url).port)
  const probe = createServer()
  try {
    probe.listen(port, '127.0.0.1')
    await once(probe, 'listening')
  } catch {
    throw new Error(port + ' 포트를 사용할 수 없습니다. 실행 중인 다른 체험판을 먼저 종료하세요.')
  } finally { probe.close() }
}

function configure() {
  if (data.includes(';')) throw new Error('데이터 경로에 세미콜론을 사용할 수 없습니다.')
  mkdirSync(join(fixtures, 'payments'), { recursive: true, mode: 0o700 })
  copyFileSync(join(root, 'demo-payment-app/mapping/payments/PAY-1048.json'), join(fixtures, 'payments/PAY-1048.json'))
  writeFileSync(join(bundle, 'server.json'), JSON.stringify({ serverUrl: server }))
}

async function launch(role) {
  if (stopping) throw new Error('실행을 취소했습니다.')
  const isServer = role === 'server'
  const dir = join(data, role)
  const port = new URL(isServer ? server : desktop).port
  mkdirSync(join(dir, 'db'), { recursive: true, mode: 0o700 })
  const params = ['-Dfile.encoding=UTF-8', '-XX:TieredStopAtLevel=1', '-Xmx768m']
  // Resolve paths from the process working directory. On Windows the Java 21
  // launcher may replace non-ANSI characters in command line arguments with '?'.
  if (!isServer) params.push('-Dflowlink.bundle.dir=../demo')
  const options = ['--server.address=127.0.0.1', '--server.port=' + port,
    '--server.servlet.context-path=', '--spring.h2.console.enabled=false', '--flowlink.mcp.enabled=false']
  // Keep shell/CI credentials, profiles, remote storage and external auth out of both lab processes.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
    /^(PATH|JAVA_HOME|SYSTEMROOT|WINDIR|COMSPEC|USERPROFILE|HOME|LOCALAPPDATA|APPDATA|USER|USERNAME|TEMP|TMP|TMPDIR|LANG|LC_.*|DISPLAY|WAYLAND_DISPLAY|XAUTHORITY|XDG_.*|DBUS_SESSION_BUS_ADDRESS)$/i.test(k)))
  if (isServer) {
    options.push('--spring.profiles.active=local,agent-lab', '--flowlink.auth.github-enabled=true',
      '--flowlink.auth.guest-enabled=false', '--flowlink.runtime.public-url=' + server,
      '--flowlink.plugins.dir=./plugins',
      '--spring.datasource.url=jdbc:h2:file:./db/flowlink;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;AUTO_SERVER=FALSE',
      '--spring.web.resources.static-locations=classpath:/static/,' + pathToFileURL(fixtures + '/').href.replaceAll(',', '%2C'))
  } else {
    options.push('--flowlink.desktop.data-dir=.', '--flowlink.desktop.tray=' + (win && !noOpen),
      '--flowlink.desktop.open-browser=false', '--flowlink.desktop.mcp-auto-configure=false')
  }
  const file = join(dir, 'startup.log')
  if (existsSync(file) && statSync(file).size > 10 * 1024 * 1024) renameSync(file, join(dir, 'startup.previous.log'))
  const log = openSync(file, 'a', 0o600)
  try {
    const app = win ? portableJar(jar(role), dir) : { path: jar(role) }
    try {
      const child = spawn(javaTool('java'), [...params, '-jar', app.path, ...options], {
        env, cwd: dir, stdio: ['ignore', log, log],
      })
      children.push(child)
      await once(child, 'spawn')
      if (app.cleanup) child.once('close', () => {
        try { app.cleanup() } catch { console.warn('임시 실행 파일을 닫지 못했습니다. ' + join(dir, app.path)) }
      })
      return child
    } catch (error) {
      app.cleanup?.()
      throw error
    }
  } finally { closeSync(log) }
}

async function ready(child, role, probe) {
  const end = Date.now() + 150_000
  while (Date.now() < end && !stopping && child.exitCode === null && !child.signalCode) {
    try { if (await probe()) return } catch { /* Wait for the server or an atomic session file replacement. */ }
    await wait(350)
  }
  throw new Error(role + ' 기동 실패. ' + join(data, role, 'startup.log') + ' 파일을 확인하세요.')
}

async function stop() {
  if (stopping) return
  stopping = true
  for (const child of children.toReversed()) {
    if (child.exitCode !== null || child.signalCode || !child.pid) continue
    const exit = once(child, 'exit')
    child.kill('SIGTERM')
    const timeout = setTimeout(() => child.kill('SIGKILL'), 15000)
    try { await exit } finally { clearTimeout(timeout) }
  }
}

async function browse(api) {
  const url = await openUrl(api)
  const command = win ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  const params = win ? ['url.dll,FileProtocolHandler', url] : [url]
  const result = spawnSync(command, params, { stdio: 'ignore', timeout: 10000 })
  if (result.status !== 0) console.log('브라우저를 자동으로 열지 못했습니다. 이 창에서 L을 입력하면 30초짜리 링크가 나옵니다.')
}

async function start() {
  if (win && args.size === 1 && args.has('--jdk-cache')) {
    const location = javaCache(process.env.CACHE, process.env.USERPROFILE, root)
    if (location) console.log(location)
    return
  }
  if (args.size === 1 && args.has('--check-runtime')) return checkRuntime()
  for (const arg of args) if (!['--no-open', '--build-only', '--rebuild'].includes(arg)) throw new Error('지원하지 않는 옵션입니다.')
  checkRuntime()
  if (!args.has('--build-only')) await Promise.all([checkPort(desktop), checkPort(server)])
  build(args.has('--rebuild'))
  if (args.has('--build-only')) return
  configure()
  console.log('모의 결제 서버를 시작합니다. ' + server)
  const lab = await launch('server')
  await ready(lab, 'server', async () => {
    const response = await fetch(server + '/payments/PAY-1048.json', { redirect: 'error', signal: AbortSignal.timeout(2000) })
    return response.ok && (await response.json()).approval?.approvalNo === 'DEMO-1048'
  })
  console.log('내 PC 앱을 시작합니다. ' + desktop)
  const previous = statSync(agent, { throwIfNoEntry: false })?.mtimeMs
  const pc = await launch('desktop')
  let api
  await ready(pc, 'desktop', async () => {
    if (statSync(agent).mtimeMs === previous) return false
    api = localRequest(readSession(agent))
    return Array.isArray(await api('/api/v1/workspaces'))
  })
  await seed(data, api)
  console.log('FlowLink 준비 완료 · 모의 결제 전용 · 데이터 ' + data)
  if (!noOpen) await browse(api)
  if (process.stdin.isTTY) {
    console.log('Enter로 제작실 열기 · M + Enter로 결제 앱 연동 폴더 추가 · L + Enter로 일회용 주소 표시 · Ctrl+C로 종료')
    const addFolder = paymentFolderCommand(api)
    const input = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity })
    input.on('line', async line => {
      const command = line.trim().toLowerCase()
      try {
        if (command === 'm') console.log(await addFolder())
        else if (command === 'l') console.log('30초 동안 한 번만 사용할 수 있습니다.\n' + await openUrl(api))
        else if (!command) await browse(api)
      } catch { console.error('제작실을 열지 못했습니다. PC 앱 상태를 확인하세요.') }
    })
  }
  const done = child => child.exitCode !== null || child.signalCode ? child.exitCode : once(child, 'exit').then(([code]) => code)
  const exitCode = await Promise.race([done(pc), done(lab)])
  if (exitCode !== 0 && !stopping) throw new Error('앱이 종료되었습니다. ' + data + ' 아래 server 또는 desktop 폴더의 startup.log를 확인하세요.')
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => { void stop() })
try { await start() }
catch (error) {
  if (!stopping) {
    console.error('FlowLink를 시작하지 못했습니다. ' + error.message)
    process.exitCode = 1
  }
} finally {
  process.stdin.pause()
  await stop()
}

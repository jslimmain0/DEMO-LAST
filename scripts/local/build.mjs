// Keep production build outputs and the developer's working node_modules untouched.
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const root = resolve(import.meta.dirname, '../..')
export const win = process.platform === 'win32'
const cache = join(root, '.run', 'local')
const roles = ['server', 'desktop']
export const jar = role => join(cache, 'flowlink-' + role + '.jar')
const manifest = join(cache, 'built.json')
const inputs = [
  'VERSION', 'frontend/package.json', 'frontend/package-lock.json', 'frontend/public', 'frontend/src',
  'frontend/index.html', 'frontend/tsconfig.json', 'frontend/tsconfig.app.json', 'frontend/tsconfig.node.json',
  'frontend/vite.config.ts', 'backend/gradle', 'backend/gradle.properties', 'backend/gradlew', 'backend/gradlew.bat',
  'backend/build.gradle.kts', 'backend/settings.gradle.kts',
  ...['agent', 'core', 'desktop', 'server', 'mcp'].flatMap(name =>
    ['build.gradle.kts', 'src/main'].map(file => 'backend/flow-' + name + '/' + file)),
]

function files(dir) {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap(entry => {
    const path = dir + '/' + entry.name
    if (entry.isDirectory()) return files(path)
    return entry.isFile() ? [path] : []
  })
}

function run(dir, cmd, args) {
  // cmd.exe receives only fixed build commands. The repository path travels as cwd.
  const result = win
    ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', cmd, ...args], { cwd: dir, stdio: 'inherit' })
    : spawnSync(cmd, args, { cwd: dir, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(cmd + ' 빌드가 중단됐습니다. 위 오류를 확인하세요.')
}

const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex')

export function build(force = false) {
  const sources = inputs.flatMap(path => /\/(main|src|public|gradle)$/.test(path) ? files(path) : [path]).sort()
  const hash = createHash('sha256').update('local-build-v1')
  for (const path of sources) hash.update(path).update('\0').update(sha(join(root, path)))
  const source = hash.digest('hex')
  if (!force && existsSync(manifest)) {
    let saved
    try { saved = JSON.parse(readFileSync(manifest, 'utf8')) } catch { /* interrupted build */ }
    if (saved?.source === source && roles.every(role => existsSync(jar(role)) && sha(jar(role)) === saved[role])) {
      console.log('최근 빌드를 사용합니다.')
      return
    }
  }

  mkdirSync(cache, { recursive: true })
  const temp = mkdtempSync(join(cache, 'build-'))
  try {
    for (const path of sources) {
      mkdirSync(dirname(join(temp, path)), { recursive: true })
      copyFileSync(join(root, path), join(temp, path))
    }
    console.log('1/2  화면을 빌드합니다. 처음 실행할 때는 패키지를 내려받습니다.')
    const ui = join(temp, 'frontend')
    run(ui, win ? 'npm.cmd' : 'npm', ['ci', '--prefer-offline', '--no-fund', '--no-audit'])
    run(ui, win ? 'npm.cmd' : 'npm', ['run', 'build'])
    console.log('2/2  시험 서버와 PC 앱을 빌드합니다.')
    run(join(temp, 'backend'), win ? 'gradlew.bat' : 'sh',
      [...(win ? [] : ['gradlew']), '--max-workers=3', ':flow-server:bootJar', ':flow-desktop:bootJar'])
    const result = { source }
    for (const role of roles) {
      const file = join(temp, 'backend', 'flow-' + role, 'build/libs/flowlink-' + role + '.jar')
      result[role] = sha(file)
      renameSync(file, jar(role))
    }
    writeFileSync(manifest, JSON.stringify(result))
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 4 })
  }
}

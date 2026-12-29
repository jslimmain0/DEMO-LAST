import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { javaCache, portableJar } from './build.mjs'

function profile(t) {
  const home = mkdtempSync(join(tmpdir(), 'FlowLink 사용자 '))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const dir = join(home, 'desktop')
  mkdirSync(dir)
  return { home, dir }
}

test('the Java command line excludes a shared Unicode parent directory', t => {
  const { home, dir } = profile(t)
  const file = join(home, 'app.jar')
  writeFileSync(file, 'app')
  const app = portableJar(file, dir)
  assert.equal(resolve(dir, app.path), file)
  assert.match(app.path, /^[\x20-\x7e]+$/)
  assert.equal(app.cleanup, undefined)
})

test('a Unicode checkout gets an ASCII launch path and keeps the original after cleanup', t => {
  const { home, dir } = profile(t)
  const repo = join(home, '결제 예제')
  mkdirSync(repo)
  const file = join(repo, 'app.jar')
  writeFileSync(file, 'app')
  const app = portableJar(file, dir)
  assert.match(app.path, /^[\x20-\x7e]+$/)
  const path = resolve(dir, app.path)
  assert.equal(readFileSync(path, 'utf8'), 'app')
  app.cleanup()
  assert.equal(existsSync(path), false)
  assert.equal(readFileSync(file, 'utf8'), 'app')
})

test('a missing JAR never leaves a temporary launch directory', t => {
  const { home, dir } = profile(t)
  assert.throws(() => portableJar(join(home, '없음', 'app.jar'), dir))
  assert.deepEqual(readdirSync(dir), [])
})

test('the portable JDK prefers a path usable by Java in all Windows locales', () => {
  assert.equal(javaCache('Local', 'User', 'Source'), 'Local')
  assert.equal(javaCache('로컬', 'User', 'Source'), join('User', '.flowlink-source-lab', 'tools'))
  assert.equal(javaCache('로컬', '사용자', 'Source'), join('Source', '.run', 'local', 'tools'))
  assert.equal(javaCache('로컬', '사용자', '소스'), undefined)
})

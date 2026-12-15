import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'

/** Points the deployer at a throwaway data dir (call before importing modules that use the DB) */
export async function isolatedDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deployer-test-data-'))
  process.env.DEPLOYER_DATA_DIR = dir
  const { default: migrate } = await import('#web-app/runners/migrate.js')
  migrate(() => {})
  return dir
}

/** Creates files { 'rel/path': 'content' } in a new temp dir; git: true makes it a repo with one commit */
export function tmpProject(files, { git = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deployer-test-'))
  writeTree(dir, files)
  if (git) {
    const run = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' })
    run('init', '-q')
    run('-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '-A')
    run('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init')
  }
  return dir
}

export function writeTree(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), content)
  }
}

export function commitAll(dir, message = 'change') {
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '-A'], { cwd: dir })
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', message], { cwd: dir })
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir }).toString().trim()
}

/**
 * Calls an API handler (from web-app/api/*.js) the way nodes would, with a fake HTTP/2 stream.
 * Resolves with { status, body }.
 */
export async function callApi(fn, { method = 'GET', params = {}, queries = {}, body } = {}) {
  const { EventEmitter } = await import('events')
  const stream = new EventEmitter()
  let resolveDone
  const done = new Promise((resolve) => { resolveDone = resolve })
  const res = {}
  stream.respond = (head) => { res.status = head[':status'] }
  stream.end = (payload) => {
    res.body = payload ? JSON.parse(String(payload)) : null
    resolveDone(res)
  }
  const headers = { ':method': method, 'x-deployer': '1' }
  const call = fn({ stream, headers, params, queries, config: { port: 0 } })
  process.nextTick(() => {
    if (body !== undefined) stream.emit('data', Buffer.from(JSON.stringify(body)))
    stream.emit('end')
  })
  await call
  return done
}

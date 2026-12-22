import fs from 'node:fs'
import net from 'node:net'
import { spawn, execFileSync } from 'node:child_process'

// The deployer's HTTP server (web-app/main.js) serves the API the terminal
// pages call. Reuse one that already runs (npm start); otherwise start it,
// with its output in data/terminal-server.log. On quit the server is
// stopped either way: the one on the port, if it is this deployer's
// web-app/main.js. Its whole process group gets SIGINT, as Ctrl-C would (the
// cluster primary exits once its workers have), then SIGKILL 5 s later if
// anything of it is left: a primary that hangs in its shutdown would
// otherwise keep the port and old code.
//
// While the app runs, a watchdog checks every few seconds that something
// listens on the port. Only when nothing does (connection refused: stopped by
// hand, crashed, or the reused one was closed) does it start a server again,
// and calls onDown(message) / onRestart(message) so the app can say so. A
// slow or busy server is never replaced: a second one can't bind the port,
// and its workers would die and restart in a loop.
const WATCH_EVERY_MS = 3000

export default async function ensureServer(origin, { onDown = () => {}, onRestart = () => {} } = {}) {
  let child = null
  let stopping = false
  let restarting = false

  if (!(await healthy(origin)) && await portFree(origin)) {
    child = await start(origin)
  }

  const watchdog = setInterval(async () => {
    if (stopping || restarting || (child && child.alive()) || !(await portFree(origin))) {
      return
    }
    restarting = true
    onDown('The deployer server stopped: starting it again…')
    try {
      child = await start(origin)
      onRestart('The deployer server is back')
    } catch (error) {
      onDown(error.message)
    } finally {
      restarting = false
    }
  }, WATCH_EVERY_MS)
  watchdog.unref()

  // also when the app ends without quit() (a crash): 'exit' allows only
  // synchronous work, and stopGroup is synchronous
  process.on('exit', () => {
    if (!stopping) {
      stopServerOn(origin)
    }
  })

  return {
    get started() {
      return child !== null
    },
    stop() {
      stopping = true
      clearInterval(watchdog)
      stopServerOn(origin)
    }
  }
}

async function start(origin) {
  fs.mkdirSync('data', { recursive: true })
  const log = fs.openSync('data/terminal-server.log', 'a')
  const proc = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'web-app/main.js'], {
    env: { ...process.env, ENV: 'local' },
    stdio: ['ignore', log, log],
    detached: true
  })
  let exited = false
  proc.on('exit', () => { exited = true })
  const handle = {
    alive() {
      return !exited
    }
  }
  for (let waited = 0; waited < 20000; waited += 250) {
    if (exited) {
      throw new Error('The deployer server exited while starting: see data/terminal-server.log')
    }
    if (await healthy(origin)) {
      return handle
    }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  stopGroup(proc.pid)
  throw new Error(`The deployer server did not answer at ${origin}/health within 20s: see data/terminal-server.log`)
}

/**
 * Stops the deployer server listening on the origin's port, if it is this
 * deployer's web-app/main.js (another program on the port is left alone).
 */
function stopServerOn(origin) {
  const { port } = new URL(origin)
  let pids = []
  try {
    pids = execFileSync('lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).split('\n').filter(Boolean)
  } catch {
    return // nothing listens
  }
  for (const pid of pids) {
    const command = ps(pid, 'command')
    const cwd = processCwd(pid)
    if (/web-app\/main\.js/.test(command) && cwd === process.cwd()) {
      stopGroup(Number(ps(pid, 'pgid')) || Number(pid))
    }
  }
}

/** SIGINT to the process group now; SIGKILL to whatever is left of it after 5 s. */
function stopGroup(pgid) {
  try {
    process.kill(-pgid, 'SIGINT')
  } catch {
    return // already gone
  }
  // outlives this process, which exits right after quit
  spawn('/bin/sh', ['-c', `sleep 5; kill -KILL -${pgid} 2>/dev/null`], { detached: true, stdio: 'ignore' }).unref()
}

function ps(pid, field) {
  try {
    return execFileSync('ps', ['-o', `${field}=`, '-p', String(pid)], { encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}

function processCwd(pid) {
  try {
    const out = execFileSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8' })
    const line = out.split('\n').find(l => l.startsWith('n'))
    return line ? line.slice(1) : ''
  } catch {
    return ''
  }
}

/** True when nothing listens on the origin's port (connection refused). */
function portFree(origin) {
  const { hostname, port } = new URL(origin)
  return new Promise(resolve => {
    const socket = net.connect({ host: hostname, port: Number(port) })
    socket.setTimeout(2000)
    socket.once('connect', () => { socket.destroy(); resolve(false) })
    socket.once('timeout', () => { socket.destroy(); resolve(false) })
    socket.once('error', error => resolve(error.code === 'ECONNREFUSED'))
  })
}

async function healthy(origin) {
  try {
    const response = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(5000) })
    return response.ok
  } catch {
    return false
  }
}

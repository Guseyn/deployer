import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'

import { DATA_DIR, get, run, now } from '#web-app/db/open.js'
import { HttpError } from '#web-app/lib/http.js'

// A job is one action (create droplet, run certbot, git pull...) with its own log file.
// The UI follows the log live over SSE (see api/getJobStream.js).
// Only one job runs at a time per environment (or per project for project-level jobs),
// so two deploys can't step on each other.

const JOBS_DIR = path.join(DATA_DIR, 'jobs')
const running = new Map() // jobId → { child, cancelled }

function lockKey(projectId, envId) {
  return envId ? `env:${envId}` : `project:${projectId}`
}
const locks = new Map() // lockKey → jobId

export function markInterruptedJobs() {
  run(
    "UPDATE jobs SET status = 'interrupted', finished_at = ? WHERE status = 'running'",
    now()
  )
}

/**
 * Starts a job and returns its row right away; `work(log, job)` runs in the background.
 *   work gets `log(text)` to append to the job log, and `job.exec(cmd, args, opts)`
 *   to run a command whose output goes to the log (rejects on non-zero exit).
 */
export function startJob({ projectId = null, envId = null, action, title, work }) {
  const key = lockKey(projectId, envId)
  if (locks.has(key)) {
    const busy = get('SELECT id, title FROM jobs WHERE id = ?', locks.get(key))
    throw new HttpError(409, `Another job is running for this ${envId ? 'environment' : 'project'}: ${busy ? busy.title : ''}`, { jobId: locks.get(key) })
  }
  fs.mkdirSync(JOBS_DIR, { recursive: true, mode: 0o700 })
  const startedAt = now()
  const tmpLog = path.join(JOBS_DIR, `pending-${Date.now()}-${Math.random().toString(16).slice(2)}.log`)
  const { lastInsertRowid } = run(
    'INSERT INTO jobs (project_id, env_id, action, title, status, started_at, log_path) VALUES (?, ?, ?, ?, ?, ?, ?)',
    projectId, envId, action, title || action, 'running', startedAt, tmpLog
  )
  const id = Number(lastInsertRowid)
  const logPath = path.join(JOBS_DIR, `${id}.log`)
  run('UPDATE jobs SET log_path = ? WHERE id = ?', logPath, id)
  fs.writeFileSync(logPath, '', { mode: 0o600 })
  locks.set(key, id)

  const log = (text) => {
    fs.appendFileSync(logPath, String(text).endsWith('\n') ? String(text) : `${text}\n`)
  }
  const job = {
    id,
    log,
    exec: (cmd, args = [], opts = {}) => execToLog(id, log, cmd, args, opts)
  }
  running.set(id, { child: null, cancelled: false })

  log(`▶ ${title || action}  (${new Date(startedAt).toLocaleString()})`)
  Promise.resolve()
    .then(() => work(log, job))
    .then(() => finish(id, key, 'succeeded', 0, log))
    .catch((error) => {
      const state = running.get(id)
      if (state && state.cancelled) {
        finish(id, key, 'cancelled', error.exitCode ?? null, log)
        return
      }
      log(`\n✖ ${error.message}`)
      finish(id, key, 'failed', error.exitCode ?? 1, log)
    })

  return get('SELECT * FROM jobs WHERE id = ?', id)
}

function finish(id, key, status, exitCode, log) {
  log(status === 'succeeded' ? '\n✓ Done' : `\n■ ${status}`)
  run('UPDATE jobs SET status = ?, exit_code = ?, finished_at = ? WHERE id = ?', status, exitCode, now(), id)
  locks.delete(key)
  running.delete(id)
}

export function cancelJob(id) {
  const state = running.get(Number(id))
  if (!state) {
    return false
  }
  state.cancelled = true
  if (state.child) {
    state.child.kill('SIGTERM')
  }
  return true
}

/**
 * Runs a command, appending stdout/stderr to the job log.
 * Resolves with the collected stdout (for commands whose output we need, like `gh repo list`).
 */
function execToLog(jobId, log, cmd, args, { cwd, env, input, quiet = false, redact = [] } = {}) {
  return new Promise((resolve, reject) => {
    if (!quiet) {
      log(`$ ${[cmd, ...args].map(shellQuoteForDisplay).join(' ')}`)
    }
    const child = spawn(cmd, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe']
    })
    const state = running.get(jobId)
    if (state) {
      state.child = child
    }
    let stdout = ''
    const clean = (chunk) => {
      let text = chunk.toString()
      for (const secret of redact) {
        if (secret) {
          text = text.split(secret).join('••••')
        }
      }
      return text
    }
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString()
      log(clean(chunk).replace(/\n$/, ''))
    })
    child.stderr.on('data', (chunk) => {
      log(clean(chunk).replace(/\n$/, ''))
    })
    if (input !== undefined) {
      child.stdin.end(input)
    }
    child.on('error', (error) => {
      reject(new Error(`Could not start ${cmd}: ${error.message}`))
    })
    child.on('close', (code) => {
      if (state) {
        state.child = null
      }
      if (code === 0) {
        resolve(stdout)
      } else {
        const error = new Error(`${cmd} exited with code ${code}`)
        error.exitCode = code
        reject(error)
      }
    })
  })
}

function shellQuoteForDisplay(arg) {
  const s = String(arg)
  if (s.length > 160) {
    return `'${s.slice(0, 60)}…'`
  }
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`
}

export function jobRow(id) {
  return get('SELECT * FROM jobs WHERE id = ?', Number(id))
}

export function runningJobFor(projectId, envId) {
  const id = locks.get(lockKey(projectId, envId))
  return id ? jobRow(id) : null
}

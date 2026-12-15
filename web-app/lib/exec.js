import { execFile } from 'child_process'
import os from 'os'

/**
 * Runs a command and resolves { code, stdout, stderr } (never rejects on non-zero exit).
 * For quick local checks (git, gh, ssh-keygen); long actions go through jobs.js.
 */
export function capture(cmd, args = [], { cwd, timeoutMs = 30000, input, env } = {}) {
  return new Promise((resolve) => {
    const child = execFile(cmd, args, {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 20 * 1024 * 1024,
      env: { ...process.env, ...env }
    }, (error, stdout, stderr) => {
      resolve({
        code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || '') || (error && typeof error.code !== 'number' ? error.message : '')
      })
    })
    if (input !== undefined) {
      child.stdin.end(input)
    }
  })
}

export async function git(cwd, ...args) {
  const { code, stdout } = await capture('git', args, { cwd })
  return code === 0 ? stdout.trim() : null
}

export function expandHome(p) {
  if (!p) {
    return p
  }
  return p.replace(/^~(?=$|\/)/, os.homedir())
}

export function collapseHome(p) {
  if (!p) {
    return p
  }
  const home = os.homedir()
  return p.startsWith(home + '/') ? '~' + p.slice(home.length) : p
}

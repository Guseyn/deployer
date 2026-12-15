import { capture } from '#web-app/lib/exec.js'

// Remote commands run through the system `ssh`, with the environment's key only (IdentitiesOnly).
// Scripts are sent base64-encoded as an argument instead of stdin (same trick as
// e-pages' deploy-common.sh), so commands that read stdin (apt, docker) can't swallow them.

export function sshArgs(server, { batch = true } = {}) {
  if (!server.host) {
    throw new Error('No server host yet (step 3)')
  }
  const args = [
    '-p', String(server.port || 22),
    '-o', 'IdentitiesOnly=yes',
    '-o', 'ServerAliveInterval=30',
    '-o', 'ConnectTimeout=15',
    '-o', 'StrictHostKeyChecking=accept-new'
  ]
  if (batch) {
    args.push('-o', 'BatchMode=yes')
  }
  if (server.keyPath) {
    args.push('-i', server.keyPath)
  }
  return args
}

export function remoteCommand(script, { asRoot = false, user = 'root' } = {}) {
  const full = `set -euo pipefail\nexport DEBIAN_FRONTEND=noninteractive\n${script}`
  const encoded = Buffer.from(full, 'utf-8').toString('base64')
  const prefix = asRoot && user !== 'root' ? 'sudo -n ' : ''
  return `${prefix}bash -c "$(echo ${encoded} | base64 -d)"`
}

/** ssh args array for running `script` on the server (for jobs: job.exec('ssh', remoteArgs(...))). */
export function remoteArgs(server, script, opts = {}) {
  return [...sshArgs(server), '-n', `${server.user || 'root'}@${server.host}`, remoteCommand(script, { ...opts, user: server.user })]
}

/** Runs a script on the server and captures output (for quick checks, not long actions). */
export function runRemote(server, script, { timeoutMs = 60000, asRoot = false } = {}) {
  return capture('ssh', remoteArgs(server, script, { asRoot }), { timeoutMs })
}

export async function testConnection(server) {
  const result = await runRemote(server, 'echo ok; uname -sm; (. /etc/os-release && echo "$PRETTY_NAME") || true', { timeoutMs: 25000 })
  const lines = result.stdout.trim().split('\n')
  return {
    ok: result.code === 0 && lines[0] === 'ok',
    system: lines.slice(1).join(' · '),
    error: result.code === 0 ? null : (result.stderr.trim().split('\n').pop() || `ssh exited with ${result.code}`)
  }
}

export function scpArgs(server, localPath, remotePath) {
  const args = [
    '-q',
    '-P', String(server.port || 22),
    '-o', 'IdentitiesOnly=yes',
    '-o', 'BatchMode=yes',
    '-o', 'StrictHostKeyChecking=accept-new'
  ]
  if (server.keyPath) {
    args.push('-i', server.keyPath)
  }
  args.push(localPath, `${server.user || 'root'}@${server.host}:${remotePath}`)
  return args
}

/** Single-quotes a value for a remote bash script. */
export function q(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`
}

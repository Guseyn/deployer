import fs from 'fs'
import net from 'net'
import path from 'path'
import { spawn } from 'child_process'
import pg from 'pg'

import { HttpError } from '#web-app/lib/http.js'
import { sshArgs } from '#web-app/lib/ssh.js'

// Postgres from the deployer goes through an SSH tunnel over the droplet: the managed database
// trusts the droplet already, so your own IP never has to be added to its trusted sources.

/** postgres://user:pass@host:25060/db?sslmode=require → the env file's db block (InstruxMusic shape) */
export function parseDatabaseUrl(url) {
  let u
  try {
    u = new URL(String(url).trim())
  } catch {
    throw new HttpError(400, 'Not a connection URL: postgres://user:password@host:port/database?sslmode=require')
  }
  if (!/^postgres(ql)?:$/.test(u.protocol)) {
    throw new HttpError(400, 'The URL must start with postgres:// or postgresql://')
  }
  return {
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    host: u.hostname,
    port: Number(u.port) || 5432,
    database: decodeURIComponent(u.pathname.replace(/^\//, '')) || 'defaultdb',
    sslmode: u.searchParams.get('sslmode') || 'require'
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
    srv.on('error', reject)
  })
}

function waitForPort(port, child, timeoutMs = 15000) {
  const started = Date.now()
  return new Promise((resolve, reject) => {
    let stderr = ''
    child.stderr.on('data', (d) => { stderr += d.toString() })
    child.on('exit', (code) => reject(new HttpError(502, `SSH tunnel closed (${code}): ${stderr.trim().split('\n').pop() || 'no details'}`)))
    const tryConnect = () => {
      const socket = net.connect(port, '127.0.0.1')
      socket.on('connect', () => { socket.destroy(); resolve() })
      socket.on('error', () => {
        socket.destroy()
        if (Date.now() - started > timeoutMs) {
          reject(new HttpError(504, `SSH tunnel didn't open in ${timeoutMs / 1000}s: ${stderr.trim() || 'no output'}`))
        } else {
          setTimeout(tryConnect, 250)
        }
      })
    }
    tryConnect()
  })
}

/**
 * Runs fn(client) with a connected pg client through a tunnel over the server.
 * db: { user, password, host, port, database, sslmode, capath }, projectPath: to resolve capath.
 */
export async function withDatabase(server, db, projectPath, fn) {
  if (!db || !db.host) {
    throw new HttpError(400, 'No database settings: paste the connection URL and save it to the env file')
  }
  const localPort = await freePort()
  const tunnel = spawn('ssh', [
    ...sshArgs(server),
    '-N',
    '-o', 'ExitOnForwardFailure=yes',
    '-L', `127.0.0.1:${localPort}:${db.host}:${db.port || 5432}`,
    `${server.user || 'root'}@${server.host}`
  ], { stdio: ['ignore', 'ignore', 'pipe'] })
  let client = null
  try {
    await waitForPort(localPort, tunnel)
    let ssl = false
    if (db.sslmode && db.sslmode !== 'disable') {
      const caFile = db.capath ? path.resolve(projectPath, db.capath) : null
      ssl = caFile && fs.existsSync(caFile)
        // through the tunnel the host is 127.0.0.1, so the certificate is checked against the real name
        ? { ca: fs.readFileSync(caFile, 'utf-8'), servername: db.host, rejectUnauthorized: true, checkServerIdentity: () => undefined }
        : { rejectUnauthorized: false }
    }
    client = new pg.Client({
      host: '127.0.0.1',
      port: localPort,
      user: db.user,
      password: db.password,
      database: db.database,
      ssl,
      connectionTimeoutMillis: 15000,
      statement_timeout: 20000
    })
    await client.connect()
    return await fn(client)
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(502, `Database: ${error.message}`)
  } finally {
    if (client) {
      await client.end().catch(() => {})
    }
    tunnel.kill('SIGTERM')
  }
}

/** "identifier" quoting for names we've checked exist */
export function ident(name) {
  return `"${String(name).replace(/"/g, '""')}"`
}

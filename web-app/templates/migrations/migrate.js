// generated-by: deployer (Database page → "Init migration system"), based on InstruxMusic's runner.
// Applies {{MIGRATIONS_DIR}}/NNN_name.sql in name order, each one once, each in its own transaction.
// The applied ones are recorded in the `migrations` table.
//
//   ENV=prod node {{RUNNER}}       (from the folder with package.json)
//   import migrate from '#{{IMPORT}}'; await migrate()   (e.g. in primary.js, before the cluster starts)

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import pg from 'pg'

const MIGRATIONS_DIR = path.join('{{MIGRATIONS_DIR}}')
const ENV = process.env.ENV || 'local'

function readConfig() {
  return JSON.parse(fs.readFileSync(path.join('{{ENV_DIR}}', `${ENV}.json`), 'utf8'))
}

function createClient(db) {
  return new pg.Client({
    user: db.user,
    password: db.password,
    host: db.host,
    port: db.port,
    database: db.database,
    ssl: db.sslmode === 'require'
      ? (db.capath ? { rejectUnauthorized: true, ca: fs.readFileSync(db.capath, 'utf8') } : { rejectUnauthorized: false })
      : false
  })
}

export default async function migrate({ log = console.log } = {}) {
  const config = readConfig()
  if (!config.db) {
    log('[migrate] no "db" in the env file: skipped')
    return []
  }
  const client = createClient(config.db)
  await client.connect()
  const applied = []
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `)
    const done = new Set((await client.query('SELECT name FROM migrations')).rows.map(r => r.name))
    const files = fs.existsSync(MIGRATIONS_DIR)
      ? fs.readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).sort()
      : []
    for (const file of files) {
      if (done.has(file)) continue
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')
      log(`[migrate] applying ${file}`)
      try {
        await client.query('BEGIN')
        await client.query(sql)
        await client.query('INSERT INTO migrations (name) VALUES ($1)', [file])
        await client.query('COMMIT')
        applied.push(file)
      } catch (error) {
        await client.query('ROLLBACK')
        throw new Error(`[migrate] ${file} failed: ${error.message}`)
      }
    }
    log(applied.length ? `[migrate] applied ${applied.length} migration(s)` : '[migrate] up to date')
    return applied
  } finally {
    await client.end()
  }
}

// Run directly: node {{RUNNER}}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  migrate().catch((error) => {
    console.error(error.message)
    process.exit(1)
  })
}

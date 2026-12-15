import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'

import openDatabase, { now } from '#web-app/db/open.js'

const MIGRATIONS_DIR = path.join('web-app', 'db', 'migrations')

/**
 * Applies web-app/db/migrations/NNN_name.sql in order, each one once,
 * inside a transaction, so a failed migration leaves nothing half-applied.
 */
export default function migrate(log = console.log) {
  const db = openDatabase()
  db.exec(`CREATE TABLE IF NOT EXISTS migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`)
  const applied = new Set(
    db.prepare('SELECT name FROM migrations').all().map(r => r.name)
  )
  const files = fs.readdirSync(MIGRATIONS_DIR)
    .filter(f => /^\d+_.+\.sql$/.test(f))
    .sort()
  for (const file of files) {
    if (applied.has(file)) {
      continue
    }
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf-8')
    db.exec('BEGIN')
    try {
      db.exec(sql)
      db.prepare('INSERT INTO migrations (name, applied_at) VALUES (?, ?)').run(file, now())
      db.exec('COMMIT')
      log(`[DB] Applied migration ${file}`)
    } catch (error) {
      db.exec('ROLLBACK')
      throw new Error(`Migration ${file} failed: ${error.message}`)
    }
  }
}

/* Run directly: `npm run migrate` */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  migrate()
}

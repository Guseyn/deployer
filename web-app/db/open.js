import fs from 'fs'
import path from 'path'
import { DatabaseSync } from 'node:sqlite'

// Everything the deployer knows lives in one SQLite file (data/deployer.sqlite).
// Node has SQLite built in (node:sqlite), so there's no dependency.
// WAL lets the primary process (daily jobs) and the worker read while one writes.

let db = null

export const DATA_DIR = path.resolve(process.env.DEPLOYER_DATA_DIR || './data')
export const DB_FILE = path.join(DATA_DIR, 'deployer.sqlite')

export default function openDatabase(file = DB_FILE) {
  if (db && file === DB_FILE) {
    return db
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const opened = new DatabaseSync(file)
  opened.exec('PRAGMA journal_mode = WAL')
  opened.exec('PRAGMA busy_timeout = 5000')
  opened.exec('PRAGMA foreign_keys = ON')
  try {
    fs.chmodSync(file, 0o600)
  } catch {}
  if (file === DB_FILE) {
    db = opened
  }
  return opened
}

export function now() {
  return new Date().toISOString()
}

// Small helpers so handlers don't repeat prepare().all()/get()/run()
export function all(sql, ...params) {
  return openDatabase().prepare(sql).all(...params)
}

export function get(sql, ...params) {
  return openDatabase().prepare(sql).get(...params)
}

export function run(sql, ...params) {
  return openDatabase().prepare(sql).run(...params)
}

export function getSetting(key, fallback = null) {
  const row = get('SELECT value FROM settings WHERE key = ?', key)
  return row ? row.value : fallback
}

export function setSetting(key, value) {
  if (value === null || value === undefined || value === '') {
    run('DELETE FROM settings WHERE key = ?', key)
    return
  }
  run(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key, String(value)
  )
}

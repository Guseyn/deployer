import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { DatabaseSync } from 'node:sqlite'

import { capture } from '#web-app/lib/exec.js'
import { sqliteScript, parseSqlite } from '#web-app/lib/sqlite.js'
import { isolatedDb, tmpProject, callApi } from './helpers.js'

// The script runs on the server in real life; here, the same way, in a local bash with another HOME
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deployer-test-home-'))
const data = path.join(home, 'app', 'web-app', "da ta's")
fs.mkdirSync(data, { recursive: true })
fs.writeFileSync(path.join(data, 'notes.txt'), 'not a database')
const file = path.join(data, 'app.sqlite')
const db = new DatabaseSync(file)
db.exec('PRAGMA journal_mode = WAL')
db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL, big INTEGER, raw BLOB); CREATE TABLE "odd ""name" (a)')
for (let i = 1; i <= 30; i++) {
  db.prepare('INSERT INTO users (email, big, raw) VALUES (?, ?, ?)').run(`Ünï${i}@b.co`, 9007199254740993n, new Uint8Array(3))
}

async function read(args) {
  const script = sqliteScript({ workDir: 'app', folder: "web-app/da ta's", page: 1, size: 25, ...args })
  const { code, stdout, stderr } = await capture('bash', ['-c', `set -euo pipefail\n${script}`], { env: { HOME: home } })
  assert.equal(code, 0, stderr)
  return parseSqlite(stdout)
}

test('sqlite: lists the SQLite files of the folder and the tables of the first one', async () => {
  const r = await read({})
  assert.deepEqual(r.files.map(f => f.name), ['app.sqlite'])
  assert.deepEqual(r.tables.map(t => [t.name, t.rows]), [['odd "name', 0], ['users', 30]])
  assert.deepEqual(r.tables[1].columns[1], { name: 'email', type: 'TEXT', nullable: false })
})

test('sqlite: rows come in pages, with a filter, while the app has the file open', async () => {
  const second = await read({ table: 'users', page: 2 })
  assert.equal(second.total, 30)
  assert.equal(second.pages, 2)
  assert.equal(second.rows.length, 5)
  assert.deepEqual(second.rows[0], { id: 26, email: 'Ünï26@b.co', big: '9007199254740993', raw: '<3 bytes>' })
  const filtered = await read({ table: 'users', k: 'email', v: "30@B.CO" })
  assert.deepEqual(filtered.rows.map(r => r.id), [30])
  assert.equal((await read({ table: 'users', k: 'email', v: "' OR 1=1 --" })).total, 0)
  // reading left the app able to write
  db.prepare('DELETE FROM users WHERE id = 1').run()
  assert.equal((await read({ table: 'users' })).total, 29)
})

test('sqlite: what is not there is an error with its name', async () => {
  await assert.rejects(read({ folder: 'nowhere' }), /No folder .*nowhere/)
  await assert.rejects(read({ file: 'notes.txt' }), /No SQLite file "notes.txt"/)
  await assert.rejects(read({ file: '../app.sqlite' }), /No SQLite file/)
  await assert.rejects(read({ table: 'nope' }), /No table "nope"/)
  await assert.rejects(read({ table: 'users', k: 'nope', v: 'x' }), /No column "nope"/)
})

test('sqlite: the folder is suggested from the env file and saved for each environment', async () => {
  await isolatedDb()
  const { default: sqlite } = await import('#web-app/api/sqlite.js')
  const { addProject, createEnvironmentRow } = await import('#web-app/lib/state.js')
  const dir = tmpProject({
    'package.json': '{"name":"shop"}',
    'web-app/env/prod.json': JSON.stringify({ db: { file: './web-app/data/shop.sqlite' } })
  }, { git: true })
  const project = await addProject(dir)
  const id = String(createEnvironmentRow(project.id, 'prod').id)
  const before = await callApi(sqlite.info, { params: { id } })
  assert.equal(before.body.folder, null)
  assert.equal(before.body.suggestedFolder, 'web-app/data')
  assert.equal((await callApi(sqlite.tables, { params: { id } })).status, 400)
  await callApi(sqlite.save, { method: 'POST', params: { id }, body: { folder: ' /srv/data ' } })
  assert.equal((await callApi(sqlite.info, { params: { id } })).body.folder, '/srv/data')
})

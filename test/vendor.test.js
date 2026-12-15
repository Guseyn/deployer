import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'

import { isolatedDb, tmpProject, writeTree, commitAll } from './helpers.js'

let vendor, db
before(async () => {
  await isolatedDb()
  vendor = await import('#web-app/lib/vendor.js')
  db = await import('#web-app/db/open.js')
})

test('library copy status: up to date → outdated → edited in project, ignoring ?v= suffixes', async () => {
  const source = tmpProject({ 'src/main.js': "import './a.js?v=deadbeef'\n", 'src/a.js': 'export default 1\n' }, { git: true })
  // the source itself has no cache suffix; the project copy does
  fs.writeFileSync(path.join(source, 'src/main.js'), "import './a.js'\n")
  const sha1 = commitAll(source)
  db.setSetting('ehtml_path', source)

  const project = tmpProject({
    'web-app/static/js/ehtml/main.js': "import './a.js?v=1234abcd'\n",
    'web-app/static/js/ehtml/a.js': 'export default 1\n',
    'vendor.lock.json': JSON.stringify({ ehtml: { source: `local:${source}`, sha: sha1 } })
  }, { git: true })

  const copies = vendor.findCopies(project)
  assert.deepEqual(copies.map(c => `${c.lib}:${c.path}`), ['ehtml:web-app/static/js/ehtml/'])

  let [lib] = await vendor.projectLibraries(project)
  assert.equal(lib.status, 'up-to-date')

  writeTree(source, { 'src/a.js': 'export default 2\n', 'src/new.js': 'x\n' })
  commitAll(source)
  ;[lib] = await vendor.projectLibraries(project)
  assert.equal(lib.status, 'outdated')
  assert.deepEqual(lib.diff.changed, ['web-app/static/js/ehtml/a.js'])
  assert.deepEqual(lib.diff.added, ['web-app/static/js/ehtml/new.js'])

  fs.writeFileSync(path.join(project, 'web-app/static/js/ehtml/a.js'), 'export default 99\n')
  ;[lib] = await vendor.projectLibraries(project)
  assert.equal(lib.status, 'modified')
  assert.deepEqual(lib.edited.changed, ['web-app/static/js/ehtml/a.js'])
})

test('suggested deploy action depends on what changed', () => {
  assert.equal(vendor.suggestAction('ehtml', ['x.js']).action, 'git-pull')
  assert.equal(vendor.suggestAction('nodes', ['nodes/server.js']).action, 'rerun-app')
  assert.equal(vendor.suggestAction('nodes', ['nodes/cluster.js']).action, 'run-app')
  assert.equal(vendor.suggestAction('e-dev', ['x']).action, null)
})

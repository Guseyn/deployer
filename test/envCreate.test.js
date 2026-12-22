import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'

import { isolatedDb, tmpProject, callApi } from './helpers.js'

await isolatedDb()
const { addProject, listEnvironments } = await import('#web-app/lib/state.js')
const { default: envs } = await import('#web-app/api/envs.js')

const dir = tmpProject({
  'package.json': JSON.stringify({ name: 'app', scripts: { start: 'node web-app/main.js' } }),
  'web-app/main.js': '',
  'web-app/env/local.json': '{}',
  '.gitignore': 'node_modules\n'
}, { git: true })

test('a new environment: plan shows the env file and the .gitignore line, create writes both and the row', async () => {
  const project = await addProject(dir)
  const plan = await callApi(envs.plan, { method: 'POST', params: { id: project.id }, body: { name: 'prod', file: 'web-app/env/prod.json' } })
  assert.equal(plan.status, 200)
  assert.deepEqual(plan.body.files.map(f => f.path), ['web-app/env/prod.json', '.gitignore'])
  assert.match(plan.body.files[1].diff, /^\+ web-app\/env\/prod\.json$/m)
  assert.equal(fs.existsSync(path.join(dir, 'web-app/env/prod.json')), false, 'plan writes nothing')

  const created = await callApi(envs.create, { method: 'POST', params: { id: project.id }, body: { name: 'prod', file: 'web-app/env/prod.json' } })
  assert.equal(created.status, 200)
  assert.equal(created.body.name, 'prod')
  assert.equal(created.body.envFile, 'web-app/env/prod.json')
  assert.equal(created.body.checklist.total, 8)
  const config = JSON.parse(fs.readFileSync(path.join(dir, 'web-app/env/prod.json'), 'utf-8'))
  assert.ok(typeof config === 'object')
  assert.equal(fs.statSync(path.join(dir, 'web-app/env/prod.json')).mode & 0o777, 0o600)
  assert.match(fs.readFileSync(path.join(dir, '.gitignore'), 'utf-8'), /^node_modules\nweb-app\/env\/prod\.json\n$/)
  assert.deepEqual(listEnvironments(project.id).map(e => e.name), ['prod'])

  // the same name twice is refused; an already ignored file adds no .gitignore line
  const again = await callApi(envs.create, { method: 'POST', params: { id: project.id }, body: { name: 'prod', file: 'web-app/env/prod.json' } })
  assert.equal(again.status, 409)
  const plan2 = await callApi(envs.plan, { method: 'POST', params: { id: project.id }, body: { name: 'preprod', file: 'web-app/env/prod.json' } })
  assert.deepEqual(plan2.body.files.map(f => f.path), [])
  assert.match(plan2.body.warnings.join(' '), /already exists/)
})

test('env files outside the project and bad names are refused', async () => {
  const project = (await import('#web-app/lib/state.js')).listProjects()[0]
  const outside = await callApi(envs.plan, { method: 'POST', params: { id: project.id }, body: { name: 'prod', file: '../elsewhere/prod.json' } })
  assert.equal(outside.status, 400)
  assert.match(outside.body.error, /inside/)
  const badName = await callApi(envs.plan, { method: 'POST', params: { id: project.id }, body: { name: 'Prod!', file: 'web-app/env/x.json' } })
  assert.equal(badName.status, 400)
})

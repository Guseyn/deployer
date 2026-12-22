import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync, spawnSync } from 'child_process'

import { isolatedDb, tmpProject } from './helpers.js'

await isolatedDb()
const { addProject, createEnvironmentRow, updateEnvironment, getEnvironment } = await import('#web-app/lib/state.js')
const { planScripts, writePlanned } = await import('#web-app/lib/scriptTemplates.js')
const { DEFAULT_SCRIPTS } = await import('#web-app/lib/scripts.js')

const dir = tmpProject({
  'package.json': JSON.stringify({ name: 'shop', scripts: { 'start:prod': 'ENV=prod node web-app/main.js' } }),
  'web-app/main.js': '',
  'web-app/env/prod.json': '{}'
}, { git: true })
execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:someone/shop.git'], { cwd: dir })

const project = await addProject(dir)
const env = getEnvironment(createEnvironmentRow(project.id, 'prod').id)
updateEnvironment(env.id, { droplet_ip: '203.0.113.7', env_file: 'web-app/env/prod.json' })

test('before the domain is known, the certificate script waits and the others render', () => {
  const plan = planScripts(project, getEnvironment(env.id))
  const certbot = plan.find(f => f.action === 'run-certbot')
  assert.equal(certbot.status, 'waiting')
  assert.match(certbot.why, /domain/)
  assert.ok(plan.filter(f => f.action !== 'run-certbot').every(f => f.status === 'new'))
  assert.throws(() => planScripts(project, getEnvironment(env.id), ['run-certbot']), /domain/)
})

test('every default script is valid bash and talks to the droplet with its key', () => {
  updateEnvironment(env.id, { domain: 'shop.example', le_email: 'me@shop.example' })
  const plan = planScripts(project, getEnvironment(env.id))
  assert.deepEqual(plan.map(f => f.action).sort(), DEFAULT_SCRIPTS.map(d => d.action).sort())
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deployer-sh-'))
  for (const f of plan) {
    assert.equal(f.status, 'new')
    const file = path.join(tmp, path.basename(f.path))
    fs.writeFileSync(file, f.content)
    const check = spawnSync('bash', ['-n', file], { encoding: 'utf-8' })
    assert.equal(check.status, 0, `${f.path}: ${check.stderr}`)
    assert.match(f.content, /^# display: /m, f.path)
    assert.match(f.content, /# generated-by: deployer/, f.path)
    assert.match(f.content, /HOST="203\.0\.113\.7"/, f.path)
    assert.match(f.content, /do_203_0_113_7/, f.path)
  }
})

test('written scripts are executable, and regenerating shows them as unchanged', () => {
  const plan = planScripts(project, getEnvironment(env.id))
  const written = writePlanned(project.path, plan, plan.map(f => f.path))
  assert.equal(written.length, plan.length)
  for (const rel of written) {
    assert.ok(fs.statSync(path.join(project.path, rel)).mode & 0o100, `${rel} is executable`)
  }
  assert.ok(planScripts(project, getEnvironment(env.id)).every(f => f.status === 'same'))
})

test('a hand-written script with the same name is never replaced', () => {
  const file = path.join(project.path, 'remote-prod-git-pull.sh')
  fs.writeFileSync(file, '#!/bin/bash\necho mine\n')
  const plan = planScripts(project, getEnvironment(env.id))
  const mine = plan.find(f => f.action === 'git-pull')
  assert.equal(mine.status, 'hand-written')
  assert.equal(mine.selected, false)
  writePlanned(project.path, plan, plan.map(f => f.path))
  assert.equal(fs.readFileSync(file, 'utf-8'), '#!/bin/bash\necho mine\n')
})

test('git pull uploads the env file and runs the update on the server (fake ssh/scp)', () => {
  fs.rmSync(path.join(project.path, 'remote-prod-git-pull.sh'))
  const plan = planScripts(project, getEnvironment(env.id), ['git-pull'])
  writePlanned(project.path, plan, plan.map(f => f.path))
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'deployer-fake-'))
  const log = path.join(bin, 'calls.log')
  fs.writeFileSync(path.join(bin, 'ssh'), `#!/usr/bin/env bash\necho "ssh $*" >> ${log}\ncat >> ${log}\n`, { mode: 0o755 })
  fs.writeFileSync(path.join(bin, 'scp'), `#!/usr/bin/env bash\necho "scp $*" >> ${log}\n`, { mode: 0o755 })
  execFileSync('bash', [path.join(project.path, 'remote-prod-git-pull.sh')], {
    cwd: os.tmpdir(),
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    stdio: 'pipe'
  })
  const calls = fs.readFileSync(log, 'utf-8')
  assert.match(calls, /^scp .*web-app\/env\/prod\.json root@203\.0\.113\.7:/m)
  assert.match(calls, /^ssh .*root@203\.0\.113\.7/m)
  assert.match(calls, /git fetch/)
})

test('no script puts a non-ASCII character right after a bare $NAME', () => {
  // In some locales bash reads such a byte as part of the name: "$KEY…" became
  // the unset variable "KEY\xe2", which set -u turns into a failure. ${KEY}… is safe.
  updateEnvironment(env.id, { domain: 'shop.example', le_email: 'me@shop.example' })
  for (const f of planScripts(project, getEnvironment(env.id))) {
    const bad = f.content.match(/\$[A-Za-z_][A-Za-z0-9_]*[^\p{ASCII}]/u)
    assert.equal(bad, null, `${f.path}: ${bad && bad[0]}`)
  }
})

test('an environment without its own branch deploys main, whatever branch the local checkout is on', () => {
  const onFeature = { ...project, branch: 'feature/omr' }
  for (const f of planScripts(onFeature, getEnvironment(env.id))) {
    if (/BRANCH=/.test(f.content)) {
      assert.match(f.content, /BRANCH="main"|BRANCH='main'/, f.path)
    }
  }
  updateEnvironment(env.id, { git_branch: 'release' })
  const pull = planScripts(onFeature, getEnvironment(env.id)).find(f => f.action === 'git-pull')
  assert.match(pull.content, /BRANCH="release"|BRANCH='release'/)
  updateEnvironment(env.id, { git_branch: null })
})

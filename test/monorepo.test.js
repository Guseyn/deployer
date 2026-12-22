import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'

import { isolatedDb, tmpProject } from './helpers.js'

await isolatedDb()
const { addProject, createEnvironmentRow, updateEnvironment, getEnvironment, serverOf, inApp } = await import('#web-app/lib/state.js')
const { planScripts, writePlanned } = await import('#web-app/lib/scriptTemplates.js')
const { planCompose } = await import('#web-app/lib/composeTemplates.js')
const { detectProject } = await import('#web-app/lib/detect.js')

// MuSemantiQ shape: one package.json at the repo root, apps in subfolders started from the root
const repo = tmpProject({
  'package.json': JSON.stringify({ name: 'mono', scripts: { docs: 'node scripts/copy.js && node docs/web-app/main.js', 'docs:local': 'ENV=local node docs/web-app/main.js', site: 'node site/web-app/main.js' } }),
  'docs/web-app/main.js': '',
  'docs/web-app/env/local.json': '{}',
  'site/web-app/main.js': '',
  'site/web-app/env/local.json': '{}',
  // an app with its own package.json deeper in the repo
  'apps/api/package.json': JSON.stringify({ name: 'api', scripts: { start: 'node main.js' } }),
  'apps/api/main.js': '',
  'apps/api/env/local.json': '{}'
}, { git: true })

test('a folder inside a repo: runs from the nearest package.json, env dir found inside the folder', async () => {
  const docs = await detectProject(path.join(repo, 'docs'))
  assert.equal(docs.isGit, true)
  assert.equal(docs.path, fs.realpathSync(repo))
  assert.equal(docs.sub, 'docs')
  assert.equal(docs.workDir, '')
  assert.equal(docs.envDir, 'docs/web-app/env')
  assert.equal(docs.mainScript, 'docs/web-app/main.js')
  assert.equal(docs.startScript, 'docs') // not docs:local
  assert.equal(docs.name, `${path.basename(repo)}/docs`)

  const api = await detectProject(path.join(repo, 'apps/api'))
  assert.equal(api.sub, '')
  assert.equal(api.workDir, 'apps/api')
  assert.equal(api.envDir, 'env')
})

test('a folder outside git is refused with a clear message', async () => {
  const plain = tmpProject({ 'main.js': '' })
  await assert.rejects(addProject(plain), /not inside a git repository/)
})

test('two apps of one repo: own checkouts, own compose files, scripts next to each app', async () => {
  const docs = await addProject(path.join(repo, 'docs'))
  const site = await addProject(path.join(repo, 'site'))
  assert.notEqual(docs.id, site.id)

  const envRow = createEnvironmentRow(docs.id, 'prod')
  updateEnvironment(envRow.id, { droplet_ip: '203.0.113.9' })
  const env = getEnvironment(envRow.id)
  const repoName = path.basename(repo)
  assert.equal(serverOf(env, docs).appDir, `${repoName}-docs`)
  assert.equal(serverOf(env, docs).workDir, `${repoName}-docs`)

  const scripts = planScripts(docs, env)
  const paths = scripts.map(f => f.path)
  assert.ok(paths.includes(inApp(docs, 'remote-prod-run-app.sh')))
  assert.equal(inApp(docs, 'remote-prod-run-app.sh'), 'docs/remote-prod-run-app.sh')

  const compose = planCompose(docs, env)
  const composeFile = compose.files.find(f => /\.app\.yml$/.test(f.path))
  assert.match(composeFile.content, /command: \["npm", "run", "docs"\]/)
  assert.ok(!compose.files.some(f => f.path === 'package.json'), 'npm scripts are shared by every app in the folder: not touched')

  // the Docker files sit in the app's folder, next to web-app/; paths in them are relative to it
  assert.deepEqual(compose.files.map(f => f.path).sort(), [
    'docs/Dockerfile', 'docs/Dockerfile.dockerignore', 'docs/certbot-entry.sh',
    'docs/docker-compose.prod.app.yml', 'docs/docker-compose.prod.certbot.yml'
  ])
  assert.match(composeFile.content, /context: \.\.\n\s+dockerfile: docs\/Dockerfile/)
  assert.match(composeFile.content, /- \.\.\/:\/app/)
  const certbotFile = compose.files.find(f => /\.certbot\.yml$/.test(f.path))
  assert.match(certbotFile.content, /- \.\/web-app\/ssl:\/etc\/letsencrypt/)
  assert.match(certbotFile.content, /- \.\/certbot-entry\.sh:/)
  const runApp = scripts.find(f => f.action === 'run-app')
  assert.match(runApp.content, /COMPOSE_FILE='docs\/docker-compose\.prod\.app\.yml'/)

  // the script finds the project root from its own folder and works in the app's checkout on the server
  writePlanned(docs.path, scripts, paths)
  const bin = fs.mkdtempSync(path.join(path.dirname(repo), 'fake-ssh-'))
  const out = path.join(bin, 'remote.sh')
  fs.writeFileSync(path.join(bin, 'ssh'), `#!/usr/bin/env bash\necho "$@" > ${out}.args\ncat > ${out}\n`, { mode: 0o755 })
  fs.writeFileSync(path.join(bin, 'scp'), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 })
  execFileSync('bash', [path.join(repo, 'docs/remote-prod-git-pull.sh')], {
    cwd: '/',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    stdio: 'pipe'
  })
  const args = fs.readFileSync(`${out}.args`, 'utf-8')
  assert.match(args, /root@203\.0\.113\.9/)
  assert.match(args, new RegExp(`APP_DIR='?${repoName}-docs`))
})

test('an app in a subfolder with its own package.json runs in that folder inside the checkout', async () => {
  const api = await addProject(path.join(repo, 'apps/api'))
  const env = getEnvironment(createEnvironmentRow(api.id, 'prod').id)
  const server = serverOf(env, api)
  assert.equal(server.appDir, `${path.basename(repo)}-apps-api`)
  assert.equal(server.workDir, `${path.basename(repo)}-apps-api/apps/api`)
})

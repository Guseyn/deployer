import { test } from 'node:test'
import assert from 'node:assert/strict'

import { isolatedDb, tmpProject } from './helpers.js'

await isolatedDb()
const { addProject, listEnvironments } = await import('#web-app/lib/state.js')
const { checkProject } = await import('#web-app/lib/scan.js')
const { getChecklist } = await import('#web-app/lib/checklist.js')
const { listScripts } = await import('#web-app/lib/scripts.js')

// Shaped like InstruxMusic: hand-written self-contained scripts, compose files per env
const keyOf = (ip) => `~/.ssh/do_${ip.replace(/\./g, '_')}`
const handWritten = (env, ip, body) => [
  '#!/bin/bash',
  'set -euo pipefail',
  `scp -i ${keyOf(ip)} web-app/env/${env}.json root@${ip}:Shop/web-app/env/${env}.json`,
  `ssh -A -t -i ${keyOf(ip)} root@${ip} <<'EOF'`,
  '  set -euo pipefail',
  '  cd Shop',
  body,
  'EOF',
  ''
].join('\n')

const dir = tmpProject({
  'package.json': JSON.stringify({ name: 'shop', scripts: { 'start:prod': 'ENV=prod node web-app/main.js', 'pull:prod': 'node web-app/pull.js' } }),
  'web-app/main.js': 'import cluster from "#nodes/cluster.js"',
  'web-app/env/local.json': '{}',
  'web-app/env/prod.json': JSON.stringify({ domain: 'shop.example', port: 443 }),
  'web-app/env/preprod.json': JSON.stringify({ domain: 'preprod.shop.example' }),
  'docker-compose.prod.app.yml': 'services:\n  app:\n    container_name: shop.example\n',
  'docker-compose.prod.certbot.yml': 'services:\n  certbot:\n    image: certbot/certbot\n',
  'docker-compose.preprod.app.yml': 'services:\n  app:\n    container_name: preprod.shop.example\n',
  'remote-prod-git-pull.sh': handWritten('prod', '203.0.113.10', '  git fetch --all\n  git reset --hard origin/main\n  docker exec shop.example npm run pull:prod'),
  'remote-prod-open-ws-port.sh': handWritten('prod', '203.0.113.10', '  ufw allow 8080'),
  'remote-preprod-git-pull.sh': handWritten('preprod', '203.0.113.20', '  git reset --hard origin/develop\n  docker exec preprod.shop.example npm run pull:preprod'),
  'remote-setup-keys.sh': '#!/bin/bash\necho keys\n'
}, { git: true })

test('Check Project fills environments, servers and scripts from an existing project', async () => {
  const project = await addProject(dir)
  const result = await checkProject(project.id)
  const envs = Object.fromEntries(listEnvironments(project.id).map(e => [e.name, e]))
  assert.deepEqual(Object.keys(envs).sort(), ['preprod', 'prod'], 'local is not a server environment; remote-setup-keys.sh is not one either')

  const prod = envs.prod
  assert.equal(prod.droplet_ip, '203.0.113.10')
  assert.equal(prod.ssh_key_path, '~/.ssh/do_203_0_113_10')
  assert.equal(prod.app_dir, 'Shop')
  assert.equal(prod.container_name, 'shop.example')
  assert.equal(prod.compose_file, 'docker-compose.prod.app.yml')
  assert.equal(prod.certbot_compose_file, 'docker-compose.prod.certbot.yml')
  assert.equal(prod.git_branch, 'main')
  assert.equal(prod.domain, 'shop.example')
  assert.equal(prod.env_file, 'web-app/env/prod.json')
  assert.equal(envs.preprod.git_branch, 'develop')
  assert.equal(envs.preprod.droplet_ip, '203.0.113.20')

  const items = Object.fromEntries(getChecklist(prod.id).items.map(i => [i.key, i]))
  assert.equal(items.droplet.status, 'done')
  assert.equal(items.droplet.guessed, true)
  assert.equal(items.compose.status, 'done')
  assert.equal(items.git.status, 'done')

  const scripts = listScripts(project.id)
  const files = scripts.map(s => s.file).sort()
  assert.deepEqual(files, ['remote-preprod-git-pull.sh', 'remote-prod-git-pull.sh', 'remote-prod-open-ws-port.sh', 'remote-setup-keys.sh'])
  const byFile = Object.fromEntries(scripts.map(s => [s.file, s]))
  assert.equal(byFile['remote-prod-git-pull.sh'].kind, 'default')
  assert.equal(byFile['remote-prod-open-ws-port.sh'].kind, 'custom')
  assert.equal(byFile['remote-prod-open-ws-port.sh'].display_name, 'Open ws port')
  assert.equal(byFile['remote-prod-git-pull.sh'].env_id, prod.id)
  assert.match(result.message, /2 environment/)

  // running it again changes nothing and keeps names you changed
  const { run } = await import('#web-app/db/open.js')
  run('UPDATE scripts SET display_name = ? WHERE file = ?', 'Deploy', 'remote-prod-git-pull.sh')
  await checkProject(project.id)
  assert.equal(listEnvironments(project.id).length, 2)
  assert.equal(listScripts(project.id).find(s => s.file === 'remote-prod-git-pull.sh').display_name, 'Deploy')
})

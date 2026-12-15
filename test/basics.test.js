import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'child_process'

import { parseRepoUrl, parseConf } from '#web-app/lib/detect.js'
import { defaultEnvConfig, withDomain, appRootOf } from '#web-app/lib/envFile.js'
import { diffText } from '#web-app/lib/diff.js'
import { q, remoteCommand } from '#web-app/lib/ssh.js'

test('parseRepoUrl understands ssh, https and ssh:// GitHub URLs', () => {
  for (const url of ['git@github.com:Guseyn/nodes.js.git', 'https://github.com/Guseyn/nodes.js', 'https://github.com/Guseyn/nodes.js.git', 'ssh://git@github.com/Guseyn/nodes.js.git']) {
    const r = parseRepoUrl(url)
    assert.equal(r.path, 'Guseyn/nodes.js', url)
    assert.equal(r.sshUrl, 'git@github.com:Guseyn/nodes.js.git')
  }
  assert.equal(parseRepoUrl('not a url'), null)
})

test('parseConf reads KEY="value" lines and skips comments', () => {
  assert.deepEqual(parseConf('# c\nHOST="1.2.3.4"\nSSH_PORT=22\nEMPTY=""\n#X="y"'), { HOST: '1.2.3.4', SSH_PORT: '22', EMPTY: '' })
})

test('default env config: local uses temp certs, remote uses Let\'s Encrypt paths under the app root', () => {
  assert.equal(appRootOf('web-app/env'), 'web-app')
  const local = defaultEnvConfig('local', 'web-app/env')
  assert.equal(local.port, 4200)
  assert.equal(local.key, './web-app/ssl/key.tmp.pem')
  const prod = defaultEnvConfig('prod', 'web-app/env', { domain: 'example.com' })
  assert.equal(prod.port, 443)
  assert.equal(prod.cert, './web-app/ssl/live/example.com/fullchain.pem')
  assert.deepEqual(prod.proxy, { port: 80 })
})

test('withDomain keeps every other key and their order', () => {
  const before = { port: 443, mine: 'x', domain: '', key: 'k', cert: 'c', db: { host: 'h' } }
  const after = withDomain(before, 'a.com', 'env')
  assert.deepEqual(Object.keys(after).slice(0, 6), ['port', 'mine', 'domain', 'key', 'cert', 'db'])
  assert.equal(after.key, './ssl/live/a.com/privkey.pem')
  assert.equal(after.mine, 'x')
})

test('diffText marks removed and added lines', () => {
  const d = diffText('a\nb\nc\n', 'a\nB\nc\n')
  assert.match(d, /^- b$/m)
  assert.match(d, /^\+ B$/m)
})

test('q() quotes values safely for bash', () => {
  const nasty = `it's "x" $(echo no) \`no\``
  const out = execFileSync('bash', ['-c', `printf %s ${q(nasty)}`]).toString()
  assert.equal(out, nasty)
})

test('remoteCommand sends the script base64-encoded', () => {
  const cmd = remoteCommand('echo "hi $USER"')
  assert.ok(!cmd.includes('echo "hi'))
  assert.match(cmd, /base64/)
})

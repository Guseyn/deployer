import fs from 'fs'
import net from 'net'
import path from 'path'

import { handler, HttpError } from '#web-app/lib/http.js'
import { capture } from '#web-app/lib/exec.js'
import { diffText } from '#web-app/lib/diff.js'
import { testConnection } from '#web-app/lib/ssh.js'
import { verifyDomainPointsTo, DO_NAMESERVERS } from '#web-app/lib/dnsCheck.js'
import { checkCertificate } from '#web-app/lib/tlsCheck.js'
import { withDomain } from '#web-app/lib/envFile.js'
import { parseRepoUrl } from '#web-app/lib/detect.js'
import {
  getProject, getEnvironment, updateEnvironment, serverOf, requireServer, defaultKeyPath,
  readEnvConfig, writeEnvConfig, envFileOf, inApp
} from '#web-app/lib/state.js'
import { getChecklist, setItem, saveItemData } from '#web-app/lib/checklist.js'
import { planScripts, writePlanned } from '#web-app/lib/scriptTemplates.js'
import { planCompose } from '#web-app/lib/composeTemplates.js'
import { syncScriptRows, scriptFileName, DEFAULT_SCRIPTS } from '#web-app/lib/scripts.js'
import { runScriptFile } from '#web-app/lib/runScript.js'
import { startJob } from '#web-app/lib/jobs.js'
import { remoteArgs, runRemote } from '#web-app/lib/ssh.js'
import { get } from '#web-app/db/open.js'
import { envView } from '#web-app/api/envs.js'

// One handler per button in the Setup checklist dialogs.

const IP_PATTERN = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/
const DOMAIN_PATTERN = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*\.[a-z]{2,63}$/
const EMAIL_PATTERN = /^[^@\s'"]+@[^@\s'"]+\.[^@\s'"]+$/

function context(envId) {
  const env = getEnvironment(envId)
  const project = getProject(env.project_id)
  return { env, project, server: serverOf(env, project) }
}

/** The script row for remote-<env>-<action>.sh (it must have been generated) */
function scriptRowFor(project, env, action) {
  const file = inApp(project, scriptFileName(env.name, action))
  syncScriptRows(project)
  const row = get('SELECT * FROM scripts WHERE project_id = ? AND file = ?', project.id, file)
  if (!row) {
    throw new HttpError(400, `${file} doesn't exist yet: write it with Setup → Server details → Regenerate remote scripts (step 1 writes them the first time)`)
  }
  return row
}

/** Is something answering SSH on host:22? Reads the server's banner (no login). */
function sshBanner(host, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port: 22 })
    let data = ''
    const done = (result) => {
      socket.destroy()
      resolve(result)
    }
    socket.setTimeout(timeoutMs, () => done({ ok: false, error: `No answer on port 22 after ${timeoutMs / 1000}s` }))
    socket.on('data', (chunk) => {
      data += chunk.toString()
      if (data.includes('\n')) {
        const banner = data.split('\n')[0].trim()
        done(banner.startsWith('SSH-') ? { ok: true, banner } : { ok: false, error: `Port 22 answered, but not with SSH: ${banner.slice(0, 80)}` })
      }
    })
    socket.on('error', (error) => done({ ok: false, error: error.code === 'ECONNREFUSED' ? 'Connection refused on port 22' : (error.code || error.message) }))
  })
}

function marker(text, name) {
  const lines = text.split('\n').filter(l => l.startsWith(`@@${name} `))
  return lines.length ? lines[lines.length - 1].slice(name.length + 3).trim() : null
}

export default {
  checklist: handler(({ params }) => {
    const { env, project } = context(params.id)
    return envView(project, env)
  }),

  /** Mark an item done / not done by hand */
  mark: handler(({ params, body }) => {
    const { env } = context(params.id)
    if (!['done', 'todo'].includes(body.status)) {
      throw new HttpError(400, 'status: done or todo')
    }
    setItem(env.id, params.item, body.status, { markedByHand: true })
    return getChecklist(env.id)
  }),

  /* ── 1. Droplet ──────────────────────────────────────────────── */
  testDroplet: handler(async ({ params, body }) => {
    const { env } = context(params.id)
    const ip = String(body.ip || env.droplet_ip || '').trim()
    if (!IP_PATTERN.test(ip)) {
      throw new HttpError(400, 'Enter the droplet\'s IPv4 address (like 164.92.81.23)')
    }
    updateEnvironment(env.id, { droplet_ip: ip })
    const result = await sshBanner(ip)
    if (!result.ok) {
      saveItemData(env.id, 'droplet', { ip, lastTest: result })
      throw new HttpError(502, `${ip}: ${result.error}`)
    }
    setItem(env.id, 'droplet', 'done', { ip, lastTest: result })
    return { ok: true, banner: result.banner, ip }
  }),

  /** Plan for the default remote scripts (shown as diffs before writing) */
  scriptsPlan: handler(({ params, queries }) => {
    const { env, project } = context(params.id)
    const actions = queries.actions ? String(queries.actions).split(',') : undefined
    return { files: planScripts(project, env, actions) }
  }),

  scriptsWrite: handler(({ params, body }) => {
    const { env, project } = context(params.id)
    const ip = body.ip ? String(body.ip).trim() : null
    if (ip) {
      if (!IP_PATTERN.test(ip)) throw new HttpError(400, 'Not an IPv4 address')
      updateEnvironment(env.id, { droplet_ip: ip })
    }
    const fresh = getEnvironment(env.id)
    if (!fresh.ssh_key_path && fresh.droplet_ip) {
      updateEnvironment(env.id, { ssh_key_path: defaultKeyPath(fresh.droplet_ip) })
    }
    const files = planScripts(project, getEnvironment(env.id), body.actions)
    const written = writePlanned(project.path, files, body.paths || files.filter(f => f.selected).map(f => f.path))
    syncScriptRows(project)
    if (body.markDroplet !== false) {
      setItem(env.id, 'droplet', 'done', { ip: getEnvironment(env.id).droplet_ip, scripts: written })
    }
    return { written, files: planScripts(project, getEnvironment(env.id), body.actions).map(({ content, diff, ...f }) => f) }
  }),

  /* ── 2. Domain ───────────────────────────────────────────────── */
  /** Saves domain + email; with preview (body.preview or ?preview=1) returns the env file diff without writing */
  saveDomain: handler(({ params, body, queries }) => {
    const { env, project } = context(params.id)
    const preview = Boolean(body.preview) || queries.preview === '1'
    const domain = String(body.domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '')
    const email = String(body.leEmail || '').trim()
    if (!DOMAIN_PATTERN.test(domain)) {
      throw new HttpError(400, 'Enter the domain without www or https (like example.com)')
    }
    if (email && !EMAIL_PATTERN.test(email)) {
      throw new HttpError(400, "That doesn't look like an email address")
    }
    const config = readEnvConfig(project, env)
    const rel = envFileOf(project, env)
    let diff = ''
    if (config) {
      const next = withDomain(config, domain, path.posix.dirname(rel))
      diff = diffText(JSON.stringify(config, null, 2) + '\n', JSON.stringify(next, null, 2) + '\n')
      if (!preview) {
        writeEnvConfig(project, env, next)
      }
    }
    if (!preview) {
      updateEnvironment(env.id, { domain, le_email: email || env.le_email })
      saveItemData(env.id, 'domain', { domain })
    }
    return { domain, envFile: rel, envFileExists: Boolean(config), diff, preview }
  }),

  checkDns: handler(async ({ params }) => {
    const { env } = context(params.id)
    if (!env.domain) {
      throw new HttpError(400, 'Save the domain first')
    }
    const result = await verifyDomainPointsTo(env.domain, env.droplet_ip)
    const r = result.records
    const from = result.source === 'registry' ? '' : ' (public resolvers: the registry did not answer)'
    const lines = [
      {
        ok: result.nsOk,
        label: 'Nameservers are DigitalOcean\'s',
        actual: (r.ns.length ? r.ns.join(', ') : (r.nsError ? `no answer (${r.nsError})` : 'none')) + from,
        expected: DO_NAMESERVERS.join(', '),
        note: result.notes.ns
      },
      {
        ok: result.apexOk,
        label: `${env.domain} → droplet`,
        actual: r.a.length ? r.a.join(', ') : 'no A record',
        expected: env.droplet_ip || '(no droplet IP yet)',
        note: result.notes.apex
      },
      {
        ok: result.wwwOk,
        label: `www.${env.domain} → droplet`,
        actual: [
          r.wwwCname.length ? `CNAME ${r.wwwCname.join(', ')}` : '',
          r.wwwA.length ? r.wwwA.join(', ') : (r.wwwCname.length ? '' : 'no record')
        ].filter(Boolean).join(' → '),
        expected: env.droplet_ip || '(no droplet IP yet)',
        note: result.notes.www
      }
    ]
    const ok = lines.every(l => l.ok)
    setItem(env.id, 'domain', ok ? 'done' : 'todo', { domain: env.domain, lastCheck: { at: new Date().toISOString(), lines } })
    return { ok, lines }
  }),

  /* ── 3. SSH key ──────────────────────────────────────────────── */
  setupSsh: handler(({ params, body }) => {
    const { env, project } = context(params.id)
    if (!env.droplet_ip) {
      throw new HttpError(400, 'Enter the droplet IP first (step 1)')
    }
    const script = scriptRowFor(project, env, 'setup-droplet-ssh')
    const password = String(body.password || '')
    const job = runScriptFile({
      project, env, script,
      secretEnv: password ? { DEPLOYER_SSH_PASSWORD: password } : {},
      after: () => {
        if (!getEnvironment(env.id).ssh_key_path) {
          updateEnvironment(env.id, { ssh_key_path: defaultKeyPath(env.droplet_ip) })
        }
        setItem(env.id, 'ssh', 'done', { keyPath: getEnvironment(env.id).ssh_key_path })
      }
    })
    return { job }
  }),

  testSsh: handler(async ({ params }) => {
    const { env, server } = context(params.id)
    requireServer(server)
    const result = await testConnection(server)
    if (!result.ok) {
      throw new HttpError(502, `Key login failed: ${result.error}`)
    }
    setItem(env.id, 'ssh', 'done', { system: result.system })
    return result
  }),

  /* ── 4. GitHub deploy key ────────────────────────────────────── */
  setupGit: handler(({ params }) => {
    const { env, project, server } = context(params.id)
    requireServer(server)
    const script = scriptRowFor(project, env, 'setup-git')
    const record = (text, extra) => {
      const pubkey = marker(text, 'PUBKEY')
      const checkout = marker(text, 'CHECKOUT')
      return { ...(pubkey ? { pubkey } : {}), ...(checkout ? { checkout } : {}), ...extra }
    }
    const job = runScriptFile({
      project, env, script,
      after: (log, text) => setItem(env.id, 'git', 'done', record(text, { needsKey: false })),
      onError: (log, text) => saveItemData(env.id, 'git', record(text, { needsKey: Boolean(marker(text, 'PUBKEY')) && !marker(text, 'ACCESS') }))
    })
    return { job }
  }),

  /** Adds the server's deploy key to GitHub with the gh CLI (when you're logged in there) */
  ghAddKey: handler(async ({ params }) => {
    const { env, project } = context(params.id)
    const data = getChecklist(env.id).items.find(i => i.key === 'git').data
    if (!data.pubkey) {
      throw new HttpError(400, 'Run the GitHub key script first: it prints the key')
    }
    const repo = parseRepoUrl(project.repo_url)
    if (!repo) {
      throw new HttpError(400, 'The project has no GitHub remote')
    }
    const auth = await capture('gh', ['auth', 'status'], { timeoutMs: 15000 })
    if (auth.code !== 0) {
      throw new HttpError(400, 'gh is not logged in (run `gh auth login` in a terminal), or add the key on GitHub by hand')
    }
    const result = await capture('gh', ['repo', 'deploy-key', 'add', '-', '--repo', repo.path, '--title', `deployer ${env.name} (${env.droplet_ip})`], { input: data.pubkey + '\n', timeoutMs: 30000 })
    if (result.code !== 0 && !/already in use|key is already/i.test(result.stderr)) {
      throw new HttpError(502, `gh: ${result.stderr.trim() || 'failed'}`)
    }
    return { added: true, message: result.code === 0 ? 'Deploy key added (read-only)' : 'The key was already added' }
  }),

  /* ── 5. Docker ───────────────────────────────────────────────── */
  /** Checks Docker and docker compose on the server; installs them with Docker's official script when missing */
  setupDocker: handler(({ params }) => {
    const { env, project, server } = context(params.id)
    requireServer(server)
    const job = startJob({
      projectId: project.id,
      envId: env.id,
      action: 'setup:docker',
      title: `${env.name}: Docker on the server`,
      work: async (log, j) => {
        log(`$ ssh ${server.user || 'root'}@${server.host}: check Docker, install it if missing`)
        await j.exec('ssh', remoteArgs(server, DOCKER_SCRIPT, { asRoot: true }))
        const versions = await runRemote(server, 'docker --version; docker compose version', { timeoutMs: 25000, asRoot: true })
        const [dockerVersion, composeVersion] = versions.stdout.trim().split('\n')
        setItem(env.id, 'docker', 'done', { docker: dockerVersion || '', compose: composeVersion || '', at: new Date().toISOString() })
      }
    })
    return { job }
  }),

  /* ── 6. Compose files ────────────────────────────────────────── */
  composePlan: handler(({ params }) => {
    const { env, project } = context(params.id)
    return composePlanWithScripts(project, env)
  }),

  composeWrite: handler(({ params, body }) => {
    const { env, project } = context(params.id)
    const plan = composePlanWithScripts(project, env)
    const written = writePlanned(project.path, plan.files, body.paths || plan.files.filter(f => f.selected).map(f => f.path))
    // remember the names the scripts use
    const ctxFiles = plan.files.map(f => f.path)
    const appCompose = ctxFiles.find(f => /\.app\.ya?ml$/.test(f))
    const certbotCompose = ctxFiles.find(f => /\.certbot\.ya?ml$/.test(f))
    const containerMatch = appCompose && fs.existsSync(path.join(project.path, appCompose))
      ? fs.readFileSync(path.join(project.path, appCompose), 'utf-8').match(/container_name:\s*([\w.-]+)/)
      : null
    const fresh = getEnvironment(env.id)
    updateEnvironment(env.id, {
      compose_file: fresh.compose_file || appCompose || null,
      certbot_compose_file: fresh.certbot_compose_file || certbotCompose || null,
      container_name: fresh.container_name || (containerMatch ? containerMatch[1] : null)
    })
    if (appCompose && fs.existsSync(path.join(project.path, appCompose))) {
      setItem(env.id, 'compose', 'done', { files: written })
    }
    if (written.some(f => /remote-.*\.sh$/.test(f))) {
      syncScriptRows(project)
    }
    return { written }
  }),

  /* ── 7. First run · 8. Certificate ───────────────────────────── */
  runApp: handler(({ params }) => {
    const { env, project, server } = context(params.id)
    requireServer(server)
    const script = scriptRowFor(project, env, 'run-app')
    const job = runScriptFile({
      project, env, script,
      after: async (log) => {
        setItem(env.id, 'run', 'done', { at: new Date().toISOString() })
        if (env.domain) {
          const cert = await checkCertificate(env.domain)
          log(cert.status === 'unreachable' ? `⚠ https://${env.domain} doesn't answer yet (${cert.error})` : `✓ https://${env.domain} answers (${cert.status} certificate)`)
        }
      }
    })
    return { job }
  }),

  checkApp: handler(async ({ params }) => {
    const { env } = context(params.id)
    const target = env.domain || env.droplet_ip
    if (!target) {
      throw new HttpError(400, 'No domain or IP yet')
    }
    const cert = await checkCertificate(target)
    const ok = cert.status !== 'unreachable'
    if (ok) {
      setItem(env.id, 'run', 'done', { lastCheck: cert })
    }
    return { ok, target, cert }
  }),

  runCertbot: handler(({ params, body }) => {
    const { env, project, server } = context(params.id)
    requireServer(server)
    if (!env.domain || !env.le_email) {
      throw new HttpError(400, "Save the domain and the Let's Encrypt email first (step 2)")
    }
    const script = scriptRowFor(project, env, 'run-certbot')
    const mode = ['generate-wildcard', 'renew'].includes(body.mode) ? body.mode : 'generate'
    const job = runScriptFile({
      project, env, script,
      extraEnv: { CERTBOT_MODE: mode },
      after: async (log) => {
        const cert = await checkCertificate(env.domain)
        log(`Certificate served now: ${cert.status}${cert.issuer ? ` (${cert.issuer}, ${cert.daysLeft} days left)` : ''}`)
        setItem(env.id, 'certificate', cert.status === 'trusted' || cert.status === 'expiring' ? 'done' : 'todo', { lastCheck: cert, mode })
      }
    })
    return { job }
  }),

  checkCertificate: handler(async ({ params }) => {
    const { env } = context(params.id)
    if (!env.domain) {
      throw new HttpError(400, 'No domain yet (step 2)')
    }
    const cert = await checkCertificate(env.domain)
    const ok = cert.status === 'trusted' || cert.status === 'expiring'
    setItem(env.id, 'certificate', ok ? 'done' : 'todo', { lastCheck: cert })
    updateEnvironment(env.id, { cert_valid_to: cert.validTo || null, cert_issuer: cert.issuer || null })
    return { ok, cert }
  }),

  defaults: handler(() => ({ scripts: DEFAULT_SCRIPTS }))
}

/**
 * The compose files, plus the deployer's own scripts that would change with
 * them (they name the compose files: COMPOSE_FILE, certbot-entry.sh). Only
 * status "changed", generated by the deployer: never hand-written or new ones.
 */
function composePlanWithScripts(project, env) {
  const plan = planCompose(project, env)
  if (!env.droplet_ip) {
    return plan
  }
  const scripts = planScripts(project, env)
    .filter(f => f.status === 'changed')
    .map(f => ({ ...f, why: `${f.why ? f.why + ' · ' : ''}a deployer script that runs these files` }))
  return { ...plan, files: [...plan.files, ...scripts] }
}

// Step 5. DigitalOcean's Docker image has Docker already; on a plain Ubuntu
// droplet Docker's convenience script (get.docker.com, the documented way for
// a fresh server) installs Docker Engine with the compose plugin.
const DOCKER_SCRIPT = `
if command -v docker >/dev/null && docker compose version >/dev/null 2>&1; then
  echo "✓ Docker is already installed"
else
  echo "📦 Installing Docker with Docker's script (get.docker.com)…"
  command -v curl >/dev/null || (apt-get update -qq && apt-get install -y -qq curl >/dev/null)
  curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
  sh /tmp/get-docker.sh
  rm -f /tmp/get-docker.sh
fi
systemctl enable --now docker >/dev/null 2>&1 || true
echo "✓ $(docker --version)"
echo "✓ $(docker compose version)"
docker info --format '✓ the Docker daemon runs ({{.ServerVersion}}, {{.NCPU}} CPUs, {{.Driver}} storage)'
`

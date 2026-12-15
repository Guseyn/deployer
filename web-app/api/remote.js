import fs from 'fs'
import path from 'path'

import { handler, HttpError } from '#web-app/lib/http.js'
import { runRemote } from '#web-app/lib/ssh.js'
import { checkCertificate } from '#web-app/lib/tlsCheck.js'
import {
  getProject, getEnvironment, serverOf, requireServer, appRootOfEnv, updateEnvironment
} from '#web-app/lib/state.js'
import {
  logsScript, parseLogs, processesScript, parseProcesses, certificatesScript, parseCertificates
} from '#web-app/lib/collect.js'
import { planScripts, writePlanned } from '#web-app/lib/scriptTemplates.js'
import { planLogMount } from '#web-app/lib/composeTemplates.js'
import { syncScriptRows, scriptFileName } from '#web-app/lib/scripts.js'
import { runScriptFile } from '#web-app/lib/runScript.js'
import { inApp } from '#web-app/lib/state.js'
import { get } from '#web-app/db/open.js'

// Logs / Processes / Certificate pages: one read-only SSH call each.

function context(envId) {
  const env = getEnvironment(envId)
  const project = getProject(env.project_id)
  const server = serverOf(env, project)
  return { env, project, server }
}

async function remote(server, script, timeoutMs = 45000) {
  requireServer(server)
  const result = await runRemote(server, script, { timeoutMs })
  if (result.code !== 0 && !result.stdout.trim()) {
    throw new HttpError(502, `SSH: ${result.stderr.trim().split('\n').pop() || `exit ${result.code}`}`)
  }
  return result.stdout
}

/** Does the app write output.log? (nodes: cluster({ logFile }) in primary.js / main.js) */
function appWritesLogFile(project, env) {
  const root = appRootOfEnv(project, env)
  return ['primary.js', 'main.js'].some(f => {
    const file = path.join(project.path, root, f)
    return fs.existsSync(file) && /logFile/.test(fs.readFileSync(file, 'utf-8'))
  })
}

export default {
  logs: handler(async ({ params, queries }) => {
    const { env, server } = context(params.id)
    const out = await remote(server, logsScript({
      workDir: server.workDir,
      container: env.container_name,
      lines: queries.lines,
      search: queries.search || '',
      errorsOnly: queries.errorsOnly === 'true'
    }))
    return parseLogs(out)
  }),

  /** What "Set up log file" would change: a small script + the compose mount */
  logSetupPlan: handler(({ params }) => {
    const { env, project } = context(params.id)
    const files = planScripts(project, env, ['setup-logs'])
    const mount = planLogMount(project, env)
    if (mount && mount.error) {
      throw new HttpError(400, mount.error)
    }
    if (mount) files.push(mount)
    return {
      files,
      appWritesLogFile: appWritesLogFile(project, env),
      notes: [
        'After this, run "Rebuild and run app" so the container gets the new mount.',
        ...(mount ? ['Commit and push the compose file change: the server gets it with git.'] : [])
      ]
    }
  }),

  logSetup: handler(({ params, body }) => {
    const { env, project, server } = context(params.id)
    requireServer(server)
    const files = planScripts(project, env, ['setup-logs'])
    const mount = planLogMount(project, env)
    if (mount && !mount.error) files.push(mount)
    const written = writePlanned(project.path, files, body.paths || files.filter(f => f.selected).map(f => f.path))
    syncScriptRows(project)
    const file = inApp(project, scriptFileName(env.name, 'setup-logs'))
    const row = get('SELECT * FROM scripts WHERE project_id = ? AND file = ?', project.id, file)
    if (!row) {
      return { written }
    }
    const job = runScriptFile({ project, env, script: row })
    return { written, job }
  }),

  processes: handler(async ({ params }) => {
    const { env, server } = context(params.id)
    const out = await remote(server, processesScript({ workDir: server.workDir, container: env.container_name }))
    return parseProcesses(out)
  }),

  certificates: handler(async ({ params }) => {
    const { env, project, server } = context(params.id)
    const [files, live] = await Promise.all([
      remote(server, certificatesScript({ workDir: server.workDir, appRoot: appRootOfEnv(project, env) })).then(parseCertificates),
      env.domain ? checkCertificate(env.domain) : Promise.resolve(null)
    ])
    const certificates = [...files.certificates]
    if (live) {
      certificates.unshift({
        source: 'live',
        label: `https://${env.domain}`,
        host: env.domain,
        port: 443,
        subject: live.subject || '',
        issuer: live.issuer || '',
        validFrom: live.validFrom || null,
        validTo: live.validTo || null,
        daysLeft: live.daysLeft ?? null,
        status: live.status === 'unreachable' ? 'unreachable' : live.daysLeft < 0 ? 'expired' : live.status,
        isTrusted: Boolean(live.trusted),
        trustError: live.authorizationError || live.error || null,
        subjectAltNames: live.altNames || [],
        error: live.status === 'unreachable' ? live.error : null
      })
      if (live.validTo) {
        updateEnvironment(env.id, { cert_valid_to: live.validTo, cert_issuer: live.issuer || null })
      }
    }
    return { domain: env.domain || null, certificates, missingDir: files.missingDir, renewalCron: files.renewalCron }
  })
}

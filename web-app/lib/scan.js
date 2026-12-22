import fs from 'fs'
import path from 'path'

import { all } from '#web-app/db/open.js'
import { expandHome } from '#web-app/lib/exec.js'
import { listEnvs, ENV_NAME_PATTERN } from '#web-app/lib/envFile.js'
import {
  getProject, refreshProject, createEnvironmentRow, fillEnvironment, getEnvironment,
  envFileOf, readEnvConfig, defaultKeyPath
} from '#web-app/lib/state.js'
import { scriptFilesOf, parseScriptText, syncScriptRows } from '#web-app/lib/scripts.js'
import { guessItem } from '#web-app/lib/checklist.js'

// "Check Project": reads the project's files and fills SQLite (environments, scripts, checklist
// guesses). It never writes into the project and never connects to a server. Values you set in the
// deployer are kept; only empty fields are filled.

const LOCAL_ENVS = new Set(['local', 'e2e', 'test', 'dev'])

/** container_name of the app service in a compose file */
function containerNameIn(text) {
  const m = text.match(/^\s+container_name:\s*["']?([\w.-]+)/m)
  return m ? m[1] : null
}

export function composeFilesByEnv(projectPath) {
  const byEnv = {}
  let names = []
  try {
    names = fs.readdirSync(projectPath)
  } catch {
    return byEnv
  }
  for (const name of names) {
    const m = name.match(/^docker-compose\.([a-z][a-z0-9-]*)\.(app|certbot)\.ya?ml$/)
    if (!m) continue
    const entry = byEnv[m[1]] || (byEnv[m[1]] = {})
    if (m[2] === 'app') {
      entry.composeFile = name
      entry.container = containerNameIn(fs.readFileSync(path.join(projectPath, name), 'utf-8'))
    } else {
      entry.certbotComposeFile = name
    }
  }
  return byEnv
}

export async function checkProject(projectId) {
  await refreshProject(projectId)
  const project = getProject(projectId)
  const found = []

  // What every remote-<env>-*.sh says about its server (first script that says it wins)
  const fromScripts = {}
  for (const f of scriptFilesOf(project)) {
    if (!f.env) continue
    const info = parseScriptText(f.text)
    const entry = fromScripts[f.env] || (fromScripts[f.env] = { scripts: [] })
    entry.scripts.push(f.action)
    for (const [k, v] of Object.entries(info)) {
      if (v !== undefined && v !== false && entry[k] === undefined) entry[k] = v
    }
    if (info.pullsGit) entry.pullsGit = true
  }
  const compose = composeFilesByEnv(project.path)
  const envDir = project.env_dir || 'web-app/env'
  const envFiles = listEnvs(project.path, envDir)

  const names = new Set([
    ...envFiles.filter(n => !LOCAL_ENVS.has(n)),
    ...Object.keys(compose).filter(n => ENV_NAME_PATTERN.test(n) && !LOCAL_ENVS.has(n)),
    // remote-setup-keys.sh is not an environment: an env from scripts needs a server address
    ...Object.keys(fromScripts).filter(n => fromScripts[n].host)
  ])

  for (const name of [...names].sort()) {
    const s = fromScripts[name] || {}
    const c = compose[name] || {}
    const row = createEnvironmentRow(project.id, name)
    const envFile = s.envFile && fs.existsSync(path.join(project.path, s.envFile))
      ? s.envFile
      : (envFiles.includes(name) ? `${envDir}/${name}.json` : null)
    const filled = fillEnvironment(row.id, {
      env_file: envFile,
      droplet_ip: s.host,
      ssh_user: s.sshUser,
      ssh_key_path: s.sshKey,
      app_dir: s.appDir,
      git_branch: s.branch,
      compose_file: c.composeFile || s.composeFile,
      container_name: c.container || s.container,
      certbot_compose_file: c.certbotComposeFile || s.certbotComposeFile,
      le_email: s.leEmail
    })
    const env = getEnvironment(row.id)
    const config = readEnvConfig(project, env)
    fillEnvironment(env.id, { domain: (config && config.domain) || s.domain })

    const fresh = getEnvironment(env.id)
    guessChecklist(project, fresh, s)
    found.push({ env: name, filled: Object.keys(filled) })
  }

  const scripts = syncScriptRows(project)
  return {
    environments: found,
    scripts: scripts.length,
    envDir,
    message: names.size === 0
      ? 'No environments found yet: add one with "+ Environment".'
      : `Found ${names.size} environment(s) and ${scripts.length} script(s).`
  }
}

/** Marks items done (as guesses) when the files show they were done before. */
function guessChecklist(project, env, fromScripts) {
  const keyPath = env.ssh_key_path || defaultKeyPath(env.droplet_ip)
  if (env.droplet_ip) {
    guessItem(env.id, 'droplet', `server ${env.droplet_ip} found in the remote scripts`)
  }
  if (env.droplet_ip && env.domain && (fromScripts.scripts || []).length > 0) {
    guessItem(env.id, 'domain', `${env.domain} is set and the env has deploy scripts`)
  }
  if (keyPath && fs.existsSync(expandHome(keyPath))) {
    guessItem(env.id, 'ssh', `${keyPath} exists`)
  }
  if (fromScripts.pullsGit) {
    guessItem(env.id, 'git', 'the remote scripts pull with git on the server')
  }
  if (env.compose_file && fs.existsSync(path.join(project.path, env.compose_file))) {
    guessItem(env.id, 'compose', `${env.compose_file} exists`)
  }
  if ((fromScripts.scripts || []).some(a => /^run-app|^rerun-app/.test(a))) {
    guessItem(env.id, 'run', 'run/rerun scripts exist for this environment')
    // the app runs in a container there, so Docker is on the server
    guessItem(env.id, 'docker', 'the app runs with docker compose (run/rerun scripts exist)')
  }
  if ((fromScripts.scripts || []).some(a => /certbot/.test(a)) || env.certbot_compose_file) {
    guessItem(env.id, 'certificate', 'a certbot script or compose file exists')
  }
}

export function envSummaries(projectId) {
  return all('SELECT id, name FROM environments WHERE project_id = ? ORDER BY id', Number(projectId))
}

export { envFileOf }

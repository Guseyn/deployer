import fs from 'fs'
import path from 'path'

import { handler, required, HttpError } from '#web-app/lib/http.js'
import { capture, collapseHome } from '#web-app/lib/exec.js'
import { diffText } from '#web-app/lib/diff.js'
import { chooseFileName } from '#web-app/lib/pick.js'
import { defaultEnvConfig, ENV_NAME_PATTERN } from '#web-app/lib/envFile.js'
import {
  getProject, getEnvironment, listEnvironments, createEnvironmentRow, updateEnvironment, removeEnvironment,
  envFileOf, readEnvConfig, serverOf, defaultAppDir, defaultKeyPath
} from '#web-app/lib/state.js'
import { getChecklist } from '#web-app/lib/checklist.js'
import { syncScriptRows } from '#web-app/lib/scripts.js'
import { DEFAULT_BRANCH } from '#web-app/lib/scriptTemplates.js'

const IP_PATTERN = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/

export function envView(project, env) {
  const server = serverOf(env, project)
  return {
    id: env.id,
    projectId: project.id,
    name: env.name,
    envFile: envFileOf(project, env),
    envFileExists: fs.existsSync(path.join(project.path, envFileOf(project, env))),
    ip: env.droplet_ip || '',
    sshUser: env.ssh_user || 'root',
    sshKeyPath: env.ssh_key_path || '',
    defaultKeyPath: defaultKeyPath(env.droplet_ip) || '~/.ssh/do_<ip>',
    keyExists: Boolean(server.keyPath && fs.existsSync(server.keyPath)),
    appDir: env.app_dir || '',
    defaultAppDir: defaultAppDir(project),
    gitBranch: env.git_branch || '',
    defaultBranch: DEFAULT_BRANCH,
    containerName: env.container_name || '',
    composeFile: env.compose_file || '',
    certbotComposeFile: env.certbot_compose_file || '',
    domain: env.domain || '',
    leEmail: env.le_email || '',
    checklist: getChecklist(env.id)
  }
}

/** Env file path relative to the project, refusing anything outside it */
function relativeInProject(project, file) {
  const abs = path.resolve(project.path, file)
  const rel = path.relative(project.path, abs)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new HttpError(400, `The env file must be inside ${collapseHome(project.path)} (the app reads it from there)`)
  }
  return rel.split(path.sep).join('/')
}

async function isIgnored(project, rel) {
  const result = await capture('git', ['check-ignore', '-q', '--', rel], { cwd: project.path })
  return result.code === 0
}

/** The env file + .gitignore change for a new environment */
async function planNewEnv(project, name, file) {
  const rel = relativeInProject(project, file)
  const abs = path.join(project.path, rel)
  const files = []
  const warnings = []
  const exists = fs.existsSync(abs)
  if (exists) {
    warnings.push(`${rel} already exists: it is linked as it is, not overwritten.`)
  } else {
    const content = JSON.stringify(defaultEnvConfig(name, path.posix.dirname(rel)), null, 2) + '\n'
    files.push({ path: rel, status: 'new', why: 'Default nodes config for a server environment', diff: diffText('', content) })
  }
  if (path.posix.basename(rel) !== `${name}.json`) {
    warnings.push(`nodes apps usually read <env dir>/${name}.json (ENV=${name}); this file is named ${path.posix.basename(rel)}.`)
  }
  if (!(await isIgnored(project, rel))) {
    const gitignore = path.join(project.path, '.gitignore')
    const old = fs.existsSync(gitignore) ? fs.readFileSync(gitignore, 'utf-8') : ''
    const next = `${old}${old && !old.endsWith('\n') ? '\n' : ''}${rel}\n`
    files.push({ path: '.gitignore', status: old ? 'changed' : 'new', why: 'Env files hold secrets (database password, keys): keep them out of git', diff: diffText(old, next), content: next })
  }
  return { file: rel, exists, files, warnings }
}

export default {
  list: handler(({ params }) => {
    const project = getProject(params.id)
    return listEnvironments(project.id).map(env => envView(project, env))
  }),

  /** Native "Save as" dialog for the env file, starting in the env dir */
  pickFile: handler(async ({ params, body }) => {
    const project = getProject(params.id)
    const name = String(body.name || '').trim()
    if (!ENV_NAME_PATTERN.test(name)) {
      throw new HttpError(400, 'Name: lowercase letters, digits and dashes, starting with a letter (prod, preprod, staging)')
    }
    const picked = await chooseFileName({
      prompt: `Env file for "${name}"`,
      defaultLocation: path.join(project.path, project.env_dir || 'web-app/env'),
      defaultName: `${name}.json`
    })
    if (!picked) {
      return { cancelled: true }
    }
    return { file: relativeInProject(project, picked), exists: fs.existsSync(picked) }
  }),

  plan: handler(async ({ params, body }) => {
    required(body, 'name', 'file')
    const project = getProject(params.id)
    if (!ENV_NAME_PATTERN.test(body.name)) {
      throw new HttpError(400, 'Invalid environment name')
    }
    return planNewEnv(project, body.name, body.file)
  }),

  create: handler(async ({ params, body }) => {
    required(body, 'name', 'file')
    const project = getProject(params.id)
    const name = String(body.name)
    if (!ENV_NAME_PATTERN.test(name)) {
      throw new HttpError(400, 'Invalid environment name')
    }
    if (listEnvironments(project.id).some(e => e.name === name)) {
      throw new HttpError(409, `Environment "${name}" already exists`)
    }
    const plan = await planNewEnv(project, name, body.file)
    const abs = path.join(project.path, plan.file)
    if (!plan.exists) {
      fs.mkdirSync(path.dirname(abs), { recursive: true })
      fs.writeFileSync(abs, JSON.stringify(defaultEnvConfig(name, path.posix.dirname(plan.file)), null, 2) + '\n', { mode: 0o600 })
    }
    const gitignore = plan.files.find(f => f.path === '.gitignore')
    if (gitignore && body.gitignore !== false) {
      fs.writeFileSync(path.join(project.path, '.gitignore'), gitignore.content)
    }
    const row = createEnvironmentRow(project.id, name)
    updateEnvironment(row.id, { env_file: plan.file })
    syncScriptRows(project)
    return envView(project, getEnvironment(row.id))
  }),

  get: handler(({ params }) => {
    const env = getEnvironment(params.id)
    return envView(getProject(env.project_id), env)
  }),

  /** Server details you can adjust by hand (everything "Check Project" or the dialogs fill) */
  update: handler(({ params, body }) => {
    const env = getEnvironment(params.id)
    const project = getProject(env.project_id)
    const map = {
      ip: 'droplet_ip', sshUser: 'ssh_user', sshKeyPath: 'ssh_key_path', appDir: 'app_dir', gitBranch: 'git_branch',
      containerName: 'container_name', composeFile: 'compose_file', certbotComposeFile: 'certbot_compose_file',
      domain: 'domain', leEmail: 'le_email', envFile: 'env_file'
    }
    const fields = {}
    for (const [key, column] of Object.entries(map)) {
      if (body[key] === undefined) continue
      const value = String(body[key]).trim()
      if (key === 'ip' && value && !IP_PATTERN.test(value)) {
        throw new HttpError(400, 'Not an IPv4 address')
      }
      if (value && !/^[A-Za-z0-9@%+=:,./~_-]+$/.test(value)) {
        throw new HttpError(400, `Unsupported characters in ${key}`)
      }
      fields[column] = key === 'envFile' && value ? relativeInProject(project, value) : (value || null)
    }
    updateEnvironment(env.id, fields)
    return envView(project, getEnvironment(env.id))
  }),

  // Forgets the environment in the deployer; its env file and scripts stay in the project
  remove: handler(({ params }) => {
    const env = getEnvironment(params.id)
    removeEnvironment(env.id)
    return { removed: true }
  }),

  config: handler(({ params }) => {
    const env = getEnvironment(params.id)
    const project = getProject(env.project_id)
    const rel = envFileOf(project, env)
    const abs = path.join(project.path, rel)
    return { file: rel, exists: fs.existsSync(abs), text: fs.existsSync(abs) ? fs.readFileSync(abs, 'utf-8') : '' }
  }),

  saveConfig: handler(({ params, body }) => {
    const env = getEnvironment(params.id)
    const project = getProject(env.project_id)
    const text = String(body.text || '')
    try {
      JSON.parse(text)
    } catch (error) {
      throw new HttpError(400, `Not valid JSON: ${error.message}`)
    }
    const abs = path.join(project.path, envFileOf(project, env))
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, text.endsWith('\n') ? text : text + '\n', { mode: 0o600 })
    return { saved: true, config: readEnvConfig(project, env) }
  })
}

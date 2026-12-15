import fs from 'fs'
import path from 'path'

import { all, get, run, now } from '#web-app/db/open.js'
import { HttpError } from '#web-app/lib/http.js'
import { detectProject } from '#web-app/lib/detect.js'
import { expandHome } from '#web-app/lib/exec.js'

/* ──────────────────────────────────────────────────────────────── */
/* PROJECTS                                                         */
/* ──────────────────────────────────────────────────────────────── */

/**
 * A project row, with:
 *   folder    the folder that was added (projects.path; unique)
 *   path      where the app runs from (package.json, env files, Docker build): folder or a parent
 *   sub       folder relative to path ('' or e.g. 'docs'): per-app files (remote-*.sh) go there
 *   work_dir  path relative to the repository root: where commands run inside the server checkout
 */
function hydrate(row) {
  if (!row) return row
  const root = row.root_path || row.path
  const toPosix = (p) => p.split(path.sep).join('/')
  return {
    ...row,
    folder: row.path,
    path: root,
    sub: toPosix(path.relative(root, row.path)),
    work_dir: row.git_root ? toPosix(path.relative(row.git_root, root)) : ''
  }
}

/** rel inside the app's own folder, relative to where it runs ('remote-prod-x.sh' → 'docs/remote-prod-x.sh') */
export function inApp(project, rel) {
  return project.sub ? `${project.sub}/${rel}` : rel
}

export function listProjects() {
  return all('SELECT * FROM projects ORDER BY COALESCE(display_name, name) COLLATE NOCASE').map(hydrate)
}

export function getProject(id) {
  const project = hydrate(get('SELECT * FROM projects WHERE id = ?', Number(id)))
  if (!project) {
    throw new HttpError(404, 'Project not found')
  }
  return project
}

export async function addProject(folderPath) {
  const detected = await detectProject(folderPath)
  if (!detected.isGit) {
    throw new HttpError(400, `${detected.folder} is not inside a git repository. The server pulls code with git, so the project needs one (git init + a GitHub remote, in this folder or a parent).`)
  }
  const existing = get('SELECT id FROM projects WHERE path = ?', detected.folder)
  if (existing) {
    await refreshProject(existing.id)
    return getProject(existing.id)
  }
  const { lastInsertRowid } = run(
    'INSERT INTO projects (name, path, root_path, git_root, repo_url, branch, env_dir, detected_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    detected.name, detected.folder, detected.path, detected.gitRoot, detected.originUrl, detected.branch, detected.envDir, JSON.stringify(detected), now()
  )
  return getProject(Number(lastInsertRowid))
}

/** Re-reads the project's files (detect.js) and stores what was found. */
export async function refreshProject(id) {
  const project = getProject(id)
  const detected = await detectProject(project.folder)
  run(
    'UPDATE projects SET root_path = ?, git_root = ?, repo_url = ?, branch = ?, env_dir = ?, detected_json = ? WHERE id = ?',
    detected.path, detected.gitRoot, detected.originUrl, detected.branch, detected.envDir, JSON.stringify(detected), project.id
  )
  return detected
}

export function removeProject(id) {
  run('DELETE FROM projects WHERE id = ?', Number(id))
}

export function detectedOf(project) {
  return project.detected_json ? JSON.parse(project.detected_json) : null
}

/* ──────────────────────────────────────────────────────────────── */
/* ENVIRONMENTS                                                     */
/* ──────────────────────────────────────────────────────────────── */
export function listEnvironments(projectId) {
  return all('SELECT * FROM environments WHERE project_id = ? ORDER BY id', Number(projectId))
}

export function getEnvironment(id) {
  const env = get('SELECT * FROM environments WHERE id = ?', Number(id))
  if (!env) {
    throw new HttpError(404, 'Environment not found')
  }
  return env
}

const ENV_COLUMNS = new Set([
  'domain', 'le_email', 'droplet_ip', 'ssh_user', 'ssh_key_path', 'ssh_port', 'app_dir',
  'env_file', 'compose_file', 'container_name', 'certbot_compose_file', 'git_branch',
  'cert_valid_to', 'cert_issuer', 'last_status_json', 'last_checked_at'
])

export function updateEnvironment(id, fields) {
  for (const [column, value] of Object.entries(fields)) {
    if (!ENV_COLUMNS.has(column)) {
      throw new Error(`Unknown environment field: ${column}`)
    }
    run(`UPDATE environments SET ${column} = ? WHERE id = ?`, value ?? null, Number(id))
  }
  return getEnvironment(id)
}

/** Sets only the fields that are empty (what "Check Project" found never overrides your edits). */
export function fillEnvironment(id, fields) {
  const env = getEnvironment(id)
  const filled = {}
  for (const [column, value] of Object.entries(fields)) {
    const empty = env[column] === null || env[column] === '' || env[column] === undefined
    if (value !== null && value !== undefined && value !== '' && empty) {
      filled[column] = value
    }
  }
  if (Object.keys(filled).length > 0) {
    updateEnvironment(id, filled)
  }
  return filled
}

export function createEnvironmentRow(projectId, name) {
  const existing = get('SELECT * FROM environments WHERE project_id = ? AND name = ?', Number(projectId), name)
  if (existing) {
    return existing
  }
  run('INSERT INTO environments (project_id, name, created_at) VALUES (?, ?, ?)', Number(projectId), name, now())
  return get('SELECT * FROM environments WHERE project_id = ? AND name = ?', Number(projectId), name)
}

export function removeEnvironment(id) {
  run('DELETE FROM environments WHERE id = ?', Number(id))
}

/* ──────────────────────────────────────────────────────────────── */
/* SERVER                                                           */
/* ──────────────────────────────────────────────────────────────── */

/**
 * Server checkout folder by default: the repo name, plus the app folder when the repo holds
 * several apps (MuSemantiQ-docs), so each app has its own checkout, branch and restarts.
 */
export function defaultAppDir(project) {
  const repo = path.basename(project.git_root || project.path)
  const rel = project.git_root ? path.relative(project.git_root, project.folder || project.path) : ''
  return rel ? `${repo}-${rel.replace(/[^A-Za-z0-9._-]+/g, '-')}` : repo
}

/** The local key the scripts use by default: ~/.ssh/do_<ip with underscores> (like InstruxMusic) */
export function defaultKeyPath(ip) {
  return ip ? `~/.ssh/do_${ip.replace(/[^0-9A-Za-z]/g, '_')}` : null
}

/**
 * Values every remote action needs; app dir is relative to the SSH user's home unless absolute.
 *   appDir   the repository checkout (git clone / pull)
 *   workDir  where the app runs inside it (compose, output.log, ssl/): appDir + project.work_dir
 */
export function serverOf(env, project) {
  const appDir = env.app_dir || defaultAppDir(project)
  const keyPath = env.ssh_key_path || defaultKeyPath(env.droplet_ip)
  return {
    host: env.droplet_ip,
    user: env.ssh_user || 'root',
    port: env.ssh_port || 22,
    keyPath: keyPath ? expandHome(keyPath) : null,
    appDir,
    workDir: project.work_dir ? path.posix.join(appDir, project.work_dir) : appDir
  }
}

export function requireServer(server) {
  if (!server.host) {
    throw new HttpError(400, 'No server IP yet: do setup step 1 first')
  }
  if (!server.keyPath || !fs.existsSync(server.keyPath)) {
    throw new HttpError(400, `No SSH key at ${server.keyPath || '~/.ssh/do_<ip>'} yet: do setup step 3 first`)
  }
}

/* ──────────────────────────────────────────────────────────────── */
/* ENV FILE                                                         */
/* ──────────────────────────────────────────────────────────────── */

/** Env file of an environment, relative to project.path; the default is <envDir>/<name>.json */
export function envFileOf(project, env) {
  return env.env_file || `${project.env_dir || 'web-app/env'}/${env.name}.json`
}

/** App root (folder holding ssl/, static/ next to env/), e.g. 'web-app' for web-app/env/prod.json */
export function appRootOfEnv(project, env) {
  const dir = path.posix.dirname(path.posix.dirname(envFileOf(project, env)))
  return dir === '.' ? '' : dir
}

export function readEnvConfig(project, env) {
  const file = path.join(project.path, envFileOf(project, env))
  if (!fs.existsSync(file)) {
    return null
  }
  return JSON.parse(fs.readFileSync(file, 'utf-8'))
}

export function writeEnvConfig(project, env, config) {
  const file = path.join(project.path, envFileOf(project, env))
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 })
  return file
}

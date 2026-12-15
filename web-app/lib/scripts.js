import fs from 'fs'
import path from 'path'

import { all, get, run, now } from '#web-app/db/open.js'
import { HttpError } from '#web-app/lib/http.js'

// remote-*.sh scripts of a project become commands in the UI. Their display names live in SQLite
// (scripts table). Hand-written scripts are read to learn the server setup (Check Project).

/** The default set generated for each environment (setup step 1), in this order */
export const DEFAULT_SCRIPTS = [
  { action: 'git-pull', displayName: 'Git pull', what: 'Pull the latest code on the server; static files are live right away' },
  { action: 'rerun-app', displayName: 'Restart app (zero downtime)', what: 'Git pull, then restart the workers one by one' },
  { action: 'run-app', displayName: 'Rebuild and run app', what: 'Git pull, rebuild the image and start the app container' },
  { action: 'run-certbot', displayName: "Issue / renew certificate", what: "Let's Encrypt certificate + daily renewal cron, then restart the app" },
  { action: 'setup-droplet-ssh', displayName: 'Set up droplet SSH key', what: 'Create ~/.ssh/do_<ip> and install it on the droplet (asks for the root password once)' },
  { action: 'setup-git', displayName: 'Set up GitHub deploy key', what: 'Deploy key on the server, then clone or update the repository' }
]

export const SCRIPT_FILE = /^remote-([a-z][a-z0-9]*)-([a-z0-9-]+)\.sh$/

export function scriptFileName(envName, action) {
  return `remote-${envName}-${action}.sh`
}

/** 'run-certbot-wildcard' → 'Run certbot wildcard' */
export function humanize(action) {
  const words = action.replace(/-/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** `# display: Git pull` header written by the deployer */
export function displayNameFromText(text) {
  const m = text.match(/^#\s*display:\s*(.+)$/m)
  return m ? m[1].trim() : null
}

export function isGenerated(text) {
  return /^#\s*generated-by:\s*deployer\b/m.test(text)
}

/**
 * What a remote script tells about the server (InstruxMusic style scripts):
 *   ssh -A -t -i ~/.ssh/do_1_2_3_4 root@1.2.3.4 …   → host, user, key
 *   scp -i KEY web-app/env/prod.json root@1.2.3.4:… → env file
 *   cd InstruxMusic                                 → app dir on the server
 *   docker exec instruxmusic.com …                  → container
 *   docker compose -f docker-compose.prod.app.yml   → compose file (certbot one too)
 *   git reset --hard origin/main                    → branch
 */
export function parseScriptText(text) {
  const info = {}
  const ssh = text.match(/\b(?:ssh|scp)\b[^\n]*?\s-i\s+(\S+)[^\n]*?\s([a-z_][a-z0-9_-]*)@(\d{1,3}(?:\.\d{1,3}){3}|[A-Za-z0-9.-]+\.[a-z]{2,})/)
  if (ssh) {
    info.sshKey = ssh[1].replace(/^["']|["']$/g, '')
    info.sshUser = ssh[2]
    info.host = ssh[3]
  }
  const scp = text.match(/\bscp\b[^\n]*?\s([\w./-]+\.json)\s+[a-z_][a-z0-9_-]*@[^:\s]+:/)
  if (scp) {
    info.envFile = scp[1].replace(/^\.\//, '')
  }
  const cd = text.match(/^\s*cd\s+([^\s;&'"\\$]+)\s*$/m)
  if (cd && cd[1] !== '..' && cd[1] !== '.') {
    info.appDir = cd[1].replace(/^~\//, '')
  }
  const container = text.match(/\bdocker\s+(?:exec|stop|rm|restart)\s+(?:-[a-zA-Z]+\s+)*([A-Za-z0-9][\w.-]+)/)
  if (container && !/^(certbot|stripe-cli)$/.test(container[1])) {
    info.container = container[1]
  }
  const composeFiles = [...text.matchAll(/docker[ -]compose\s+-f\s+(\S+\.ya?ml)/g)].map(m => m[1])
  info.composeFile = composeFiles.find(f => !/certbot/.test(f)) || undefined
  info.certbotComposeFile = composeFiles.find(f => /certbot/.test(f)) || undefined
  // from git commands only (an echo like "Resetting to origin/main..." doesn't count)
  const branch = text.match(/git\s+(?:reset\s+--hard|checkout(?:\s+-B\s+\S+)?|merge|rebase)\s+origin\/([A-Za-z0-9._/-]*[A-Za-z0-9_-])(?=["'\s;)]|$)/m) ||
    text.match(/git\s+pull\s+origin\s+([A-Za-z0-9._/-]*[A-Za-z0-9_-])(?=["'\s;)]|$)/m)
  if (branch) {
    info.branch = branch[1]
  }
  const domain = text.match(/\bDOMAIN=([a-z0-9.-]+\.[a-z]{2,})/i)
  if (domain) {
    info.domain = domain[1]
  }
  const email = text.match(/DOMAIN_EMAIL=([^\s"';\\]+@[^\s"';\\]+)/)
  if (email) {
    info.leEmail = email[1]
  }
  info.pullsGit = /\bgit\s+(fetch|pull|clone)\b/.test(text)
  return info
}

/** remote-*.sh files in the app's folder: [{ file (relative to project.path), name, env, action, text }] */
export function scriptFilesOf(project) {
  const dir = path.join(project.path, project.sub || '')
  let names = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    return []
  }
  return names
    .filter(f => /^remote-.+\.sh$/.test(f))
    .sort()
    .map(name => {
      const m = name.match(SCRIPT_FILE)
      const text = fs.readFileSync(path.join(dir, name), 'utf-8')
      return {
        file: project.sub ? `${project.sub}/${name}` : name,
        name,
        env: m ? m[1] : null,
        action: m ? m[2] : name.replace(/^remote-|\.sh$/g, ''),
        text
      }
    })
}

/* ──────────────────────────────────────────────────────────────── */
/* ROWS                                                             */
/* ──────────────────────────────────────────────────────────────── */

export function listScripts(projectId) {
  return all(
    `SELECT s.*, e.name AS env_name FROM scripts s LEFT JOIN environments e ON e.id = s.env_id
     WHERE s.project_id = ? ORDER BY s.env_id IS NULL, e.name, s.sort, s.display_name COLLATE NOCASE`,
    Number(projectId)
  )
}

export function getScript(id) {
  const row = get('SELECT * FROM scripts WHERE id = ?', Number(id))
  if (!row) {
    throw new HttpError(404, 'Script not found')
  }
  return row
}

/** Adds or updates a script row; keeps a display name you already set unless one is given. */
export function upsertScript({ projectId, envId = null, file, displayName, kind = 'custom', sort = 100, keepName = true }) {
  const existing = get('SELECT * FROM scripts WHERE project_id = ? AND file = ?', Number(projectId), file)
  if (existing) {
    run(
      'UPDATE scripts SET env_id = ?, kind = ?, sort = ?, display_name = ? WHERE id = ?',
      envId, kind, sort, keepName ? existing.display_name : displayName, existing.id
    )
    return getScript(existing.id)
  }
  const { lastInsertRowid } = run(
    'INSERT INTO scripts (project_id, env_id, file, display_name, kind, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    Number(projectId), envId, file, displayName, kind, sort, now()
  )
  return getScript(Number(lastInsertRowid))
}

/** Rows for every remote-*.sh of the project; rows whose file is gone are removed. */
export function syncScriptRows(project) {
  const files = scriptFilesOf(project)
  const envs = all('SELECT id, name FROM environments WHERE project_id = ?', project.id)
  const envId = (name) => (envs.find(e => e.name === name) || {}).id || null
  for (const f of files) {
    const def = DEFAULT_SCRIPTS.findIndex(d => d.action === f.action)
    upsertScript({
      projectId: project.id,
      envId: envId(f.env),
      file: f.file,
      displayName: displayNameFromText(f.text) || (def >= 0 ? DEFAULT_SCRIPTS[def].displayName : humanize(f.action)),
      kind: def >= 0 ? 'default' : 'custom',
      sort: def >= 0 ? def : 100
    })
  }
  // custom scripts added by path may live anywhere in the project; only drop rows whose file is gone
  for (const row of all('SELECT id, file FROM scripts WHERE project_id = ?', project.id)) {
    if (!fs.existsSync(path.join(project.path, row.file))) {
      run('DELETE FROM scripts WHERE id = ?', row.id)
    }
  }
  return listScripts(project.id)
}

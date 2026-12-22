import fs from 'fs'
import path from 'path'

import { handler, required, HttpError } from '#web-app/lib/http.js'
import { all, run } from '#web-app/db/open.js'
import { chooseFile } from '#web-app/lib/pick.js'
import { getProject, getEnvironment } from '#web-app/lib/state.js'
import {
  listScripts, getScript, upsertScript, syncScriptRows, isGenerated, DEFAULT_SCRIPTS
} from '#web-app/lib/scripts.js'
import { runScriptFile } from '#web-app/lib/runScript.js'
import { seoContext } from '#web-app/lib/seo/context.js'
import { notifySearchEngines } from '#web-app/lib/seo/deploy.js'

function scriptView(project, row) {
  const abs = path.join(project.path, row.file)
  const exists = fs.existsSync(abs)
  const text = exists ? fs.readFileSync(abs, 'utf-8') : ''
  const action = path.basename(row.file).replace(/^remote-[a-z0-9]+-|\.sh$/g, '')
  const def = DEFAULT_SCRIPTS.find(d => d.action === action)
  const lastRun = all(
    `SELECT r.started_at, j.status, j.exit_code, j.id AS job_id FROM script_runs r JOIN jobs j ON j.id = r.job_id
     WHERE r.script_id = ? ORDER BY r.id DESC LIMIT 1`, row.id
  )[0] || null
  return {
    id: row.id,
    file: row.file,
    displayName: row.display_name,
    envId: row.env_id,
    envName: row.env_name || null,
    kind: row.kind,
    what: def ? def.what : ((text.match(/^#\s*(?!!|display:|generated-by:)(.+)$/m) || [])[1] || ''),
    generated: isGenerated(text),
    exists,
    lastRun
  }
}

function relativeInProject(project, file) {
  const abs = path.resolve(project.path, file)
  const rel = path.relative(project.path, abs)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new HttpError(400, 'The script must be inside the project folder')
  }
  return rel.split(path.sep).join('/')
}

export default {
  list: handler(({ params, queries }) => {
    const project = getProject(params.id)
    const rows = syncScriptRows(project)
    const envId = queries.env ? Number(queries.env) : null
    return rows
      .filter(r => !envId || r.env_id === envId || r.env_id === null)
      .map(r => scriptView(project, r))
  }),

  /** Finder's "choose file" for adding an existing script */
  pickFile: handler(async ({ params }) => {
    const project = getProject(params.id)
    const picked = await chooseFile({ prompt: 'Choose a script to add as a command', defaultLocation: project.folder })
    if (!picked) {
      return { cancelled: true }
    }
    return { file: relativeInProject(project, picked) }
  }),

  add: handler(({ params, body }) => {
    required(body, 'file', 'displayName')
    const project = getProject(params.id)
    const file = relativeInProject(project, String(body.file))
    if (!fs.existsSync(path.join(project.path, file))) {
      throw new HttpError(404, `${file} doesn't exist`)
    }
    if (!/\.(sh|bash)$/.test(file)) {
      throw new HttpError(400, 'Only shell scripts (.sh) can be added as commands')
    }
    let envId = null
    if (body.envId) {
      const env = getEnvironment(body.envId)
      if (env.project_id !== project.id) throw new HttpError(400, 'Wrong environment')
      envId = env.id
    }
    const row = upsertScript({ projectId: project.id, envId, file, displayName: String(body.displayName).trim().slice(0, 80), kind: 'custom', keepName: false })
    return scriptView(project, { ...row, env_name: envId ? getEnvironment(envId).name : null })
  }),

  rename: handler(({ params, body }) => {
    required(body, 'displayName')
    const row = getScript(params.sid)
    run('UPDATE scripts SET display_name = ? WHERE id = ?', String(body.displayName).trim().slice(0, 80), row.id)
    return { renamed: true }
  }),

  /** Removes the command from the deployer (the file stays). Files named remote-*.sh come back on the next Check Project. */
  remove: handler(({ params }) => {
    const row = getScript(params.sid)
    run('DELETE FROM scripts WHERE id = ?', row.id)
    return { removed: true }
  }),

  run: handler(({ params }) => {
    const row = getScript(params.sid)
    const project = getProject(row.project_id)
    const env = row.env_id ? getEnvironment(row.env_id) : null
    if (/setup-droplet-ssh/.test(row.file)) {
      throw new HttpError(400, 'This one needs the droplet password: run it from Setup → step 3')
    }
    // A deploy (Git pull, Restart app) of an environment with a domain also tells
    // search engines which public pages changed (IndexNow; SEO setup → step 6)
    const deploys = env && env.domain && /-(git-pull|rerun-app)\.sh$/.test(row.file)
    const after = deploys
      ? async (log) => {
        // only for the environment SEO is about (prod by default), never a staging copy
        const seo = seoContext(project.id)
        if (seo.env && seo.env.id === env.id) {
          log('')
          await notifySearchEngines({ project, config: seo.config, origin: seo.origin, log })
        }
      }
      : undefined
    const job = runScriptFile({ project, env, script: row, after })
    return { job }
  }),

  view: handler(({ params }) => {
    const row = getScript(params.sid)
    const project = getProject(row.project_id)
    const abs = path.join(project.path, row.file)
    return { file: row.file, text: fs.existsSync(abs) ? fs.readFileSync(abs, 'utf-8') : '' }
  }),

  runs: handler(({ params, queries }) => {
    const project = getProject(params.id)
    const envId = queries.env ? Number(queries.env) : null
    return all(
      `SELECT r.id, r.display_name, r.file, r.started_at, r.job_id, r.env_id, e.name AS env_name,
              j.status, j.exit_code, j.finished_at
       FROM script_runs r JOIN jobs j ON j.id = r.job_id LEFT JOIN environments e ON e.id = r.env_id
       WHERE r.project_id = ? ${envId ? 'AND (r.env_id = ? OR r.env_id IS NULL)' : ''}
       ORDER BY r.id DESC LIMIT 200`,
      ...(envId ? [project.id, envId] : [project.id])
    )
  })
}

export { listScripts }

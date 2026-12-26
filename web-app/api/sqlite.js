import path from 'path'

import { handler, HttpError } from '#web-app/lib/http.js'
import { readSqlite } from '#web-app/lib/sqlite.js'
import { getSetting, setSetting } from '#web-app/db/open.js'
import { getProject, getEnvironment, serverOf, requireServer, readEnvConfig } from '#web-app/lib/state.js'

// SQLite DB page: read-only tables of the SQLite files in one folder on the server.
// The folder is a setting of the environment, relative to where the app runs unless absolute.

const settingKey = (env) => `sqlite-folder:${env.id}`

function context(envId) {
  const env = getEnvironment(envId)
  const project = getProject(env.project_id)
  return { env, project, server: serverOf(env, project) }
}

/** The folder of db.file in the env file (unison-app: ./web-app/data/unison.sqlite → web-app/data) */
function folderInEnvFile(project, env) {
  let config
  try {
    config = readEnvConfig(project, env)
  } catch {
    return null
  }
  const file = config && config.db && config.db.file
  return typeof file === 'string' && file ? path.posix.dirname(path.posix.normalize(file)) : null
}

function read({ env, server }, args) {
  const folder = getSetting(settingKey(env))
  if (!folder) {
    throw new HttpError(400, 'Save the path to the data folder first')
  }
  requireServer(server)
  return readSqlite(server, { folder, ...args })
}

export default {
  info: handler(({ params }) => {
    const { env, project, server } = context(params.id)
    return { folder: getSetting(settingKey(env)), suggestedFolder: folderInEnvFile(project, env), workDir: server.workDir }
  }),

  /** An empty folder forgets the setting */
  save: handler(({ params, body }) => {
    const { env } = context(params.id)
    const folder = String(body.folder || '').trim()
    if (/[\0-\x1f]/.test(folder)) {
      throw new HttpError(400, 'Unsupported characters in the path')
    }
    setSetting(settingKey(env), folder)
    return { folder: folder || null }
  }),

  tables: handler(({ params, queries }) => read(context(params.id), { file: queries.file })),

  /** Read-only rows of one table: 25 per page, optional filter: column k contains v */
  rows: handler(({ params, queries }) => read(context(params.id), {
    file: queries.file,
    table: params.table,
    page: Math.max(1, Math.trunc(Number(queries.page)) || 1),
    size: Math.min(100, Math.max(5, Math.trunc(Number(queries.size)) || 25)),
    k: queries.k,
    v: queries.v
  }))
}

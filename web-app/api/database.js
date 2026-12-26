import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'

import { handler, required, HttpError } from '#web-app/lib/http.js'
import { diffText } from '#web-app/lib/diff.js'
import { withDatabase, parseDatabaseUrl, ident } from '#web-app/lib/pg.js'
import {
  getProject, getEnvironment, serverOf, requireServer, readEnvConfig, writeEnvConfig, envFileOf, appRootOfEnv
} from '#web-app/lib/state.js'
import { writePlanned } from '#web-app/lib/scriptTemplates.js'

// PostgreSQL DB page. Settings live only in the env file (the app reads them from there);
// the password is never stored in the deployer's SQLite.

const TEMPLATES = fileURLToPath(new URL('../templates/migrations/', import.meta.url))

function context(envId) {
  const env = getEnvironment(envId)
  const project = getProject(env.project_id)
  const server = serverOf(env, project)
  return { env, project, server }
}

function savedDb(project, env) {
  const config = readEnvConfig(project, env)
  return config && config.db ? config.db : null
}

function connect(ctx, db, fn) {
  requireServer(ctx.server)
  return withDatabase(ctx.server, db, ctx.project.path, fn)
}

/** Migrations folder and runner location for a project (InstruxMusic layout) */
function migrationLayout(project, env) {
  const root = appRootOfEnv(project, env)
  const prefix = root ? `${root}/` : ''
  return {
    dir: `${prefix}db/migrations`,
    runner: `${prefix}runners/migrate.js`,
    envDir: path.posix.dirname(envFileOf(project, env))
  }
}

export default {
  info: handler(({ params }) => {
    const { env, project } = context(params.id)
    const db = savedDb(project, env)
    const layout = migrationLayout(project, env)
    return {
      envFile: envFileOf(project, env),
      configured: Boolean(db && db.host),
      db: db ? { user: db.user, host: db.host, port: db.port, database: db.database, sslmode: db.sslmode, capath: db.capath || null, hasPassword: Boolean(db.password) } : null,
      migrations: {
        dir: layout.dir,
        runner: layout.runner,
        runnerExists: fs.existsSync(path.join(project.path, layout.runner)),
        dirExists: fs.existsSync(path.join(project.path, layout.dir))
      }
    }
  }),

  /** Tests a pasted URL (not saved), or the saved settings when no URL is given */
  test: handler(async ({ params, body }) => {
    const ctx = context(params.id)
    const db = body.url ? parseDatabaseUrl(body.url) : savedDb(ctx.project, ctx.env)
    if (!db) {
      throw new HttpError(400, 'Paste a connection URL, or save one to the env file first')
    }
    if (db.sslmode !== 'disable' && body.ca) {
      // a CA pasted in the dialog is only used for this test
      const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'deployer-ca-')), 'ca.crt')
      fs.writeFileSync(tmp, String(body.ca), { mode: 0o600 })
      try {
        return await connect(ctx, { ...db, capath: tmp }, async (client) => ({ ok: true, version: (await client.query('SELECT version()')).rows[0].version }))
      } finally {
        fs.rmSync(path.dirname(tmp), { recursive: true, force: true })
      }
    }
    return connect(ctx, db, async (client) => {
      const version = (await client.query('SELECT version()')).rows[0].version
      const size = (await client.query('SELECT pg_size_pretty(pg_database_size(current_database())) AS size')).rows[0].size
      return { ok: true, version, size }
    })
  }),

  /** Writes the db block (+ the CA file) into the env file; preview (body.preview or ?preview=1) only returns the diff */
  save: handler(({ params, body, queries }) => {
    required(body, 'url')
    const { env, project } = context(params.id)
    const db = parseDatabaseUrl(body.url)
    const config = readEnvConfig(project, env)
    if (!config) {
      throw new HttpError(400, `${envFileOf(project, env)} doesn't exist`)
    }
    const root = appRootOfEnv(project, env)
    const caRel = `${root ? root + '/' : ''}ssl/db-ca-certificate.crt`
    const ca = String(body.ca || '').trim()
    if (ca && !/-----BEGIN CERTIFICATE-----/.test(ca)) {
      throw new HttpError(400, 'The CA certificate should start with -----BEGIN CERTIFICATE-----')
    }
    const next = {
      ...config,
      db: {
        ...db,
        ...(ca || (config.db && config.db.capath) ? { capath: `./${caRel}` } : {})
      }
    }
    const oldText = JSON.stringify(config, null, 2) + '\n'
    const newText = JSON.stringify(next, null, 2) + '\n'
    // the diff hides the password
    const mask = (t) => db.password ? t.split(JSON.stringify(db.password)).join('"••••"') : t
    const result = { envFile: envFileOf(project, env), diff: diffText(mask(oldText), mask(newText)), caFile: ca ? caRel : null }
    if (body.preview || queries.preview === '1') {
      return { ...result, preview: true }
    }
    writeEnvConfig(project, env, next)
    if (ca) {
      fs.mkdirSync(path.dirname(path.join(project.path, caRel)), { recursive: true })
      fs.writeFileSync(path.join(project.path, caRel), ca + '\n')
    }
    return { ...result, saved: true }
  }),

  tables: handler(async ({ params }) => {
    const ctx = context(params.id)
    return connect(ctx, savedDb(ctx.project, ctx.env), async (client) => {
      const tables = (await client.query(`
        SELECT t.table_name AS name,
               COALESCE(s.n_live_tup, 0)::int AS approximate_rows,
               pg_total_relation_size(quote_ident(t.table_schema) || '.' || quote_ident(t.table_name)) AS bytes
        FROM information_schema.tables t
        LEFT JOIN pg_stat_user_tables s ON s.relname = t.table_name AND s.schemaname = t.table_schema
        WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
        ORDER BY t.table_name`)).rows
      const columns = (await client.query(`
        SELECT table_name, column_name, data_type, is_nullable
        FROM information_schema.columns WHERE table_schema = 'public'
        ORDER BY table_name, ordinal_position`)).rows
      return tables.map(t => ({
        name: t.name,
        approximateRows: t.approximate_rows,
        bytes: Number(t.bytes),
        columns: columns.filter(c => c.table_name === t.name).map(c => ({ name: c.column_name, type: c.data_type, nullable: c.is_nullable === 'YES' }))
      }))
    })
  }),

  /** Read-only rows of one table: 25 per page, optional filter column ILIKE value */
  rows: handler(async ({ params, queries }) => {
    const ctx = context(params.id)
    const page = Math.max(1, Number(queries.page) || 1)
    const size = Math.min(100, Math.max(5, Number(queries.size) || 25))
    return connect(ctx, savedDb(ctx.project, ctx.env), async (client) => {
      const cols = (await client.query(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
        [params.table]
      )).rows.map(r => r.column_name)
      if (cols.length === 0) {
        throw new HttpError(404, `No table "${params.table}"`)
      }
      const where = queries.k && queries.v !== undefined && queries.v !== ''
        ? (() => {
            if (!cols.includes(queries.k)) throw new HttpError(400, `No column "${queries.k}"`)
            return { sql: `WHERE ${ident(queries.k)}::text ILIKE $1`, args: [`%${queries.v}%`] }
          })()
        : { sql: '', args: [] }
      const table = `public.${ident(params.table)}`
      const total = (await client.query(`SELECT count(*)::int AS n FROM ${table} ${where.sql}`, where.args)).rows[0].n
      const rows = (await client.query(
        `SELECT * FROM ${table} ${where.sql} LIMIT ${size} OFFSET ${(page - 1) * size}`,
        where.args
      )).rows
      return { table: params.table, columns: cols, rows, total, page, size, pages: Math.max(1, Math.ceil(total / size)) }
    })
  }),

  migrations: handler(async ({ params }) => {
    const ctx = context(params.id)
    const layout = migrationLayout(ctx.project, ctx.env)
    const dir = path.join(ctx.project.path, layout.dir)
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort() : []
    const applied = await connect(ctx, savedDb(ctx.project, ctx.env), async (client) => {
      const exists = (await client.query(`SELECT to_regclass('public.migrations') IS NOT NULL AS ok`)).rows[0].ok
      if (!exists) return null
      const cols = (await client.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'migrations' AND table_schema = 'public'`)).rows.map(r => r.column_name)
      const order = cols.includes('applied_at') ? 'applied_at' : cols.includes('id') ? 'id' : 'name'
      return (await client.query(`SELECT * FROM migrations ORDER BY ${ident(order)}`)).rows
    })
    const appliedNames = new Set((applied || []).map(r => r.name))
    return {
      dir: layout.dir,
      tableExists: applied !== null,
      applied: applied || [],
      files: files.map(f => ({ name: f, applied: appliedNames.has(f) })),
      pending: files.filter(f => !appliedNames.has(f))
    }
  }),

  /** "Init migration system": runner + first migration + npm scripts (+ pg dependency) */
  migrationSystemPlan: handler(({ params }) => {
    const { env, project } = context(params.id)
    return planMigrationSystem(project, env)
  }),

  migrationSystemWrite: handler(({ params, body }) => {
    const { env, project } = context(params.id)
    const plan = planMigrationSystem(project, env)
    const written = writePlanned(project.path, plan.files, body.paths || plan.files.filter(f => f.selected).map(f => f.path))
    return { written, notes: plan.notes }
  })
}

function planMigrationSystem(project, env) {
  const layout = migrationLayout(project, env)
  const files = []
  const add = (rel, content, why) => {
    const abs = path.join(project.path, rel)
    const old = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf-8') : null
    if (old !== null && rel !== 'package.json') {
      files.push({ path: rel, why: `${why} (exists: kept)`, status: 'same', selected: false, content: old, diff: '' })
      return
    }
    files.push({ path: rel, why, status: old === null ? 'new' : 'changed', selected: true, content, diff: diffText(old || '', content) })
  }
  const importPath = `web-app/${path.posix.relative('web-app', layout.runner)}`
  const runner = fs.readFileSync(path.join(TEMPLATES, 'migrate.js'), 'utf-8')
    .replaceAll('{{MIGRATIONS_DIR}}', layout.dir)
    .replaceAll('{{ENV_DIR}}', layout.envDir)
    .replaceAll('{{RUNNER}}', layout.runner)
    .replaceAll('{{IMPORT}}', importPath)
  add(layout.runner, runner, 'Applies the .sql files in order, once each, recorded in the migrations table')
  const dir = path.join(project.path, layout.dir)
  const hasSql = fs.existsSync(dir) && fs.readdirSync(dir).some(f => f.endsWith('.sql'))
  if (!hasSql) {
    add(`${layout.dir}/001_init.sql`, fs.readFileSync(path.join(TEMPLATES, '001_init.sql'), 'utf-8'), 'First migration')
  }
  const notes = [
    `Run it with ENV=${env.name} npm run migrate (from the folder with package.json), or call it from primary.js before the cluster starts:`,
    `import migrate from '#${importPath}'  →  await migrate()`
  ]
  const pkgFile = path.join(project.path, 'package.json')
  if (fs.existsSync(pkgFile) && !project.sub) {
    const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf-8'))
    const next = { ...pkg }
    let changed = false
    if (!(pkg.scripts && pkg.scripts.migrate)) {
      next.scripts = { ...(pkg.scripts || {}), migrate: `node ${layout.runner}` }
      changed = true
    }
    if (!((pkg.dependencies && pkg.dependencies.pg) || (pkg.devDependencies && pkg.devDependencies.pg))) {
      next.dependencies = { ...(pkg.dependencies || {}), pg: '^8.16.3' }
      changed = true
      notes.push('Then run npm install (pg was added to dependencies).')
    }
    if (changed) {
      add('package.json', JSON.stringify(next, null, 2) + '\n', 'npm run migrate (+ the pg driver)')
    }
  }
  return { files, notes, layout }
}

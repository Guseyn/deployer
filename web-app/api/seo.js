import fs from 'fs'
import path from 'path'
import { Resolver } from 'dns/promises'

import { handler, required, HttpError } from '#web-app/lib/http.js'
import { getProject, listEnvironments } from '#web-app/lib/state.js'
import { startJob } from '#web-app/lib/jobs.js'
import { run, now, getSetting } from '#web-app/db/open.js'
import { git } from '#web-app/lib/exec.js'
import { diffText } from '#web-app/lib/diff.js'
import { writePlanned } from '#web-app/lib/scriptTemplates.js'
import { seoContext } from '#web-app/api/keywords.js'
import { seoConfig, seoRow, saveSeoConfig, uniquePages } from '#web-app/lib/seo/pages.js'
import { planSeoFiles, botPolicy, BOTS, prerenderScriptPath } from '#web-app/lib/seo/files.js'
import { runAudit, findPlaywright } from '#web-app/lib/seo/audit.js'
import { readHead, writeHead, jsonLdTemplates } from '#web-app/lib/seo/headTags.js'
import * as IndexNow from '#web-app/lib/seo/indexnow.js'
import { checkOgImage, socialChecks } from '#web-app/lib/seo/social.js'

const context = (id, envId) => seoContext(id, envId)

function needOrigin(origin) {
  if (!origin) {
    throw new HttpError(400, 'This environment has no domain yet: set it in Setup → step 2.')
  }
  return origin
}

function pageFile(project, config, file) {
  const page = config.pages.find(p => p.file === file)
  if (!page) {
    throw new HttpError(404, `Not a page of this project: ${file}`)
  }
  return path.join(project.path, page.file)
}

const resolver = new Resolver()
resolver.setServers(['1.1.1.1', '8.8.8.8'])

async function verificationStatus(domain, config) {
  const out = { google: null, bing: null }
  if (!domain) return out
  if (config.gscToken) {
    const txt = (await resolver.resolveTxt(domain).catch(() => [])).map(r => r.join(''))
    out.google = txt.some(t => t.includes(config.gscToken)) ? 'found' : 'missing'
  }
  if (config.bingToken) {
    const cname = await resolver.resolveCname(`${config.bingToken}.${domain}`).catch(() => [])
    out.bing = cname.some(c => /verify\.bing\.com\.?$/i.test(c)) ? 'found' : 'missing'
  }
  return out
}

function snapshots(project, config) {
  try {
    return JSON.parse(fs.readFileSync(path.join(project.path, config.appRoot, 'seo', 'prerendered', 'manifest.json'), 'utf8'))
  } catch {
    return {}
  }
}

export default {
  get: handler(async ({ params, queries }) => {
    const { project, config, envs, env, origin } = context(params.id, queries.env)
    const row = seoRow(project.id)
    const audit = row.last_audit_json ? JSON.parse(row.last_audit_json) : null
    return {
      project: { id: project.id, name: project.name },
      config,
      envs: envs.map(e => ({ id: e.id, name: e.name, domain: e.domain })),
      envId: env ? env.id : null,
      origin,
      bots: botPolicy(config),
      audit: audit ? { at: audit.at, score: audit.score, origin: audit.origin } : null,
      snapshots: snapshots(project, config),
      playwright: Boolean(findPlaywright(project.path)),
      uniqueUrls: uniquePages(project.path, config.pages).map(p => p.url),
      verification: await verificationStatus(env && env.domain, config),
      gscConnected: Boolean(getSetting('gsc_refresh_token'))
    }
  }),

  save: handler(({ params, body, queries }) => {
    const { project, config } = context(params.id, queries.env)
    const allowed = ['envId', 'siteName', 'summary', 'disallow', 'aiTraining', 'aiAnswer', 'botOverrides', 'llms', 'snapshotForGoogle', 'pages', 'gscToken', 'bingToken']
    const next = { ...config }
    for (const key of allowed) {
      if (body[key] !== undefined) next[key] = body[key]
    }
    if (body.pages) {
      const incoming = new Map(body.pages.map(p => [p.url, p]))
      next.pages = config.pages.map(p => incoming.has(p.url) ? { ...p, ...incoming.get(p.url) } : p)
    }
    for (const key of ['aiTraining', 'aiAnswer']) {
      if (!['allow', 'deny'].includes(next[key])) throw new HttpError(400, `${key}: allow or deny`)
    }
    saveSeoConfig(project.id, next)
    return { ok: true }
  }),

  audit: handler(({ params, body, queries }) => {
    const { project, config, origin } = context(params.id, queries.env)
    needOrigin(origin)
    const urls = config.pages.filter(p => p.include).map(p => p.url)
    const job = startJob({
      projectId: project.id,
      action: 'seo-audit',
      title: `SEO audit of ${origin}${body.rendered ? ' (with rendering)' : ''}`,
      work: async (log) => {
        const result = await runAudit({ origin, urls, projectPath: project.path, rendered: Boolean(body.rendered), log })
        seoRow(project.id)
        run('UPDATE seo SET last_audit_json = ?, last_audit_at = ? WHERE project_id = ?', JSON.stringify(result), now(), project.id)
        log(`\nScore ${result.score}/100 · ${result.site.issues.length} site issue(s)`)
      }
    })
    return { job }
  }),

  lastAudit: handler(({ params, queries }) => {
    const row = seoRow(Number(params.id))
    return row.last_audit_json ? JSON.parse(row.last_audit_json) : null
  }),

  plan: handler(async ({ params, queries }) => {
    const { project, config, origin } = context(params.id, queries.env)
    return planSeoFiles(project, config, needOrigin(origin))
  }),

  write: handler(async ({ params, body, queries }) => {
    required(body, 'paths')
    const { project, config, origin } = context(params.id, queries.env)
    const { files } = await planSeoFiles(project, config, needOrigin(origin))
    const written = writePlanned(project.path, files, body.paths)
    return { written }
  }),

  head: handler(({ params, queries }) => {
    const { project, config, origin } = context(params.id, queries.env)
    const file = pageFile(project, config, queries.file)
    const head = readHead(fs.readFileSync(file, 'utf8'))
    const page = config.pages.find(p => p.file === queries.file)
    return {
      file: queries.file,
      url: page.url,
      head,
      templates: jsonLdTemplates({ siteName: config.siteName, origin: origin || 'https://example.com', title: head.title, description: head.description, url: page.url })
    }
  }),

  /** body.write false → diff preview only */
  saveHead: handler(({ params, body, queries }) => {
    required(body, 'file', 'values')
    const { project, config } = context(params.id, queries.env)
    const file = pageFile(project, config, body.file)
    const before = fs.readFileSync(file, 'utf8')
    let after
    try {
      after = writeHead(before, body.values)
    } catch (error) {
      throw new HttpError(400, error instanceof SyntaxError ? `JSON-LD is not valid JSON: ${error.message}` : error.message)
    }
    if (body.write) {
      if (after !== before) fs.writeFileSync(file, after)
      return { written: after !== before }
    }
    return { changed: after !== before, diff: after === before ? '' : diffText(before, after) }
  }),

  prerender: handler(({ params, body, queries }) => {
    const { project, config, origin } = context(params.id, queries.env)
    const base = body.baseUrl || needOrigin(origin)
    if (!/^https?:\/\/[^\s]+$/.test(base)) throw new HttpError(400, 'Base URL must start with http(s)://')
    const script = prerenderScriptPath(project)
    if (!fs.existsSync(path.join(project.path, script)) || !fs.existsSync(path.join(project.path, config.appRoot, 'seo', 'seo.json'))) {
      throw new HttpError(400, `Write the SEO files first (${script} and seo.json).`)
    }
    if (!findPlaywright(project.path)) throw new HttpError(400, 'Playwright is not installed in this project: npm i -D playwright')
    const job = startJob({
      projectId: project.id,
      action: 'seo-prerender',
      title: `Prerender pages from ${base}`,
      work: (log, j) => j.exec(process.execPath, [script, base], { cwd: project.path })
    })
    return { job }
  }),

  indexnowKey: handler(({ params, queries }) => {
    const { project } = context(params.id, queries.env)
    const key = IndexNow.newKey()
    seoRow(project.id)
    run('UPDATE seo SET indexnow_key = ? WHERE project_id = ?', key, project.id)
    return { key }
  }),

  /** body.mode: 'all' | 'changed' (page files changed since body.since, a commit) */
  indexnowSubmit: handler(async ({ params, body, queries }) => {
    const { project, config, origin } = context(params.id, queries.env)
    needOrigin(origin)
    if (!config.indexnowKey) throw new HttpError(400, 'Create the IndexNow key first, then deploy its file.')
    let urls
    if (body.mode === 'changed') {
      required(body, 'since')
      const out = await git(project.path, 'diff', '--name-only', '--relative', `${body.since}..HEAD`)
      if (out === null) throw new HttpError(400, `Unknown commit ${body.since}`)
      urls = IndexNow.changedUrls(out.split('\n'), uniquePages(project.path, config.pages), origin)
    } else {
      urls = uniquePages(project.path, config.pages).map(p => origin + p.url)
    }
    const result = await IndexNow.submit({ host: new URL(origin).hostname, key: config.indexnowKey, urls })
    return { ...result, urls }
  }),

  /**
   * Saves the verification code and returns the exact DNS record to add at DigitalOcean
   * (Networking → Domains → <domain>), plus whether the internet already sees it.
   */
  verify: handler(async ({ params, body, queries }) => {
    required(body, 'engine', 'token')
    const { project, config, env } = context(params.id, queries.env || body.env)
    if (!env || !env.domain) throw new HttpError(400, 'No domain yet')
    const token = String(body.token).trim()
      .replace(/^google-site-verification=/, '')
      .replace(/^.*content="([^"]+)".*$/s, '$1')
    let record
    if (body.engine === 'google') {
      if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw new HttpError(400, 'Paste the TXT value from Search Console (google-site-verification=…)')
      saveSeoConfig(project.id, { ...config, gscToken: token })
      record = { type: 'TXT', hostname: '@', value: `google-site-verification=${token}`, ttl: 3600 }
    } else if (body.engine === 'bing') {
      if (!/^[A-Za-z0-9]{16,64}$/.test(token)) throw new HttpError(400, 'Paste the CNAME host Bing shows (the long code before .yourdomain)')
      saveSeoConfig(project.id, { ...config, bingToken: token.toLowerCase() })
      record = { type: 'CNAME', hostname: token.toLowerCase(), value: 'verify.bing.com.', ttl: 3600 }
    } else {
      throw new HttpError(400, 'engine: google or bing')
    }
    const status = await verificationStatus(env.domain, { gscToken: body.engine === 'google' ? token : null, bingToken: body.engine === 'bing' ? token.toLowerCase() : null })
    return {
      record,
      found: status[body.engine] === 'found',
      where: `https://cloud.digitalocean.com/networking/domains/${env.domain}`
    }
  }),

  /** Social preview of one page: tag checks + the og:image check */
  social: handler(async ({ params, queries }) => {
    const { project, config, origin } = context(params.id, queries.env)
    const file = pageFile(project, config, queries.file)
    const head = readHead(fs.readFileSync(file, 'utf8'))
    const page = config.pages.find(p => p.file === queries.file)
    const image = await checkOgImage({ projectPath: project.path, appRoot: config.appRoot, origin, imageUrl: head.ogImage })
    return {
      file: queries.file,
      url: origin ? origin + page.url : page.url,
      host: origin ? new URL(origin).hostname : '',
      preview: {
        title: head.ogTitle || head.title,
        description: head.ogDescription || head.description,
        image: image.url || null,
        localImage: image.source && !/^https?:/.test(image.source) ? image.source : null
      },
      checks: socialChecks(head),
      image
    }
  }),

  /** Streams an image from the project's static folder (social preview cards); images only */
  asset: ({ stream, params, queries }) => {
    const types = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' }
    try {
      const project = getProject(params.id)
      const rel = decodeURIComponent(String(queries.path || ''))
      const abs = path.resolve(project.path, rel)
      const type = types[path.extname(abs).toLowerCase()]
      if (!type || !abs.startsWith(project.path + path.sep) || !/(^|\/)static\//.test(rel) || !fs.existsSync(abs)) {
        stream.respond({ ':status': 404 })
        stream.end()
        return
      }
      stream.respond({ ':status': 200, 'content-type': type, 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" })
      stream.end(fs.readFileSync(abs))
    } catch {
      stream.respond({ ':status': 404 })
      stream.end()
    }
  },

  bots: handler(() => BOTS)
}

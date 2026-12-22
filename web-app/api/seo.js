import fs from 'fs'
import path from 'path'
import { Resolver } from 'dns/promises'

import { handler, required, HttpError } from '#web-app/lib/http.js'
import { startJob } from '#web-app/lib/jobs.js'
import { run, now } from '#web-app/db/open.js'
import { writePlanned } from '#web-app/lib/scriptTemplates.js'
import { seoContext } from '#web-app/lib/seo/context.js'
import { seoConfig, seoRow, saveSeoConfig, updateSeoConfig, uniquePages } from '#web-app/lib/seo/pages.js'
import { planSeoFiles, botPolicy, prerenderScriptPath, refreshPageLists } from '#web-app/lib/seo/files.js'
import { runAudit, findPlaywright } from '#web-app/lib/seo/audit.js'
import { seoSetup, planFix, writeFix } from '#web-app/lib/seo/setup.js'
import { deploySeo, installPlaywright } from '#web-app/lib/seo/deploy.js'

const context = (id, envId) => seoContext(id, envId)

function needOrigin(origin) {
  if (!origin) {
    throw new HttpError(400, 'This environment has no domain yet: set it in Setup → step 2.')
  }
  return origin
}

// Google (what Search Console's own check sees), Cloudflare, Quad9: a new record reaches them at
// different times, and one that looked earlier caches "no record" for up to 30 minutes, so the
// record counts as found as soon as any of them returns it.
const resolvers = ['8.8.8.8', '1.1.1.1', '9.9.9.9'].map(server => {
  const resolver = new Resolver({ timeout: 4000, tries: 1 })
  resolver.setServers([server])
  return resolver
})

async function anyResolver(lookup) {
  const answers = await Promise.all(resolvers.map(r => lookup(r).catch(() => [])))
  return answers.flat()
}

async function verificationStatus(domain, config) {
  const out = { google: null, bing: null }
  if (!domain) return out
  if (config.gscToken) {
    const txt = (await anyResolver(r => r.resolveTxt(domain))).map(r => r.join(''))
    out.google = txt.some(t => t.includes(config.gscToken)) ? 'found' : 'missing'
  }
  if (config.bingToken) {
    const cname = await anyResolver(r => r.resolveCname(`${config.bingToken}.${domain}`))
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
      verification: await verificationStatus(env && env.domain, config)
    }
  }),

  save: handler(({ params, body, queries }) => {
    const { project, config } = context(params.id, queries.env)
    const allowed = ['envId', 'siteName', 'summary', 'disallow', 'aiTraining', 'aiAnswer', 'botOverrides', 'llms', 'snapshotForGoogle', 'pages', 'gscToken', 'bingToken', 'autoIndexNow']
    const next = { ...config }
    for (const key of allowed) {
      if (body[key] !== undefined) next[key] = body[key]
    }
    if (body.pages) {
      const incoming = new Map(body.pages.map(p => [p.url, p]))
      next.pages = config.pages.map(p => incoming.has(p.url) ? { ...p, ...incoming.get(p.url) } : p)
      // servedAt: the address the page is really served at (body.pages[].url is the one it has now)
      const overrides = { ...config.urlOverrides }
      for (const p of body.pages.filter(p => p.servedAt !== undefined)) {
        const page = config.pages.find(c => c.url === p.url)
        const servedAt = String(p.servedAt).trim()
        if (!page) continue
        if (servedAt && !/^\/[^\s?#]*$/.test(servedAt)) throw new HttpError(400, `Not a path: ${servedAt}`)
        const fileUrl = page.fileUrl || page.url
        if (!servedAt || servedAt === fileUrl) delete overrides[fileUrl]
        else overrides[fileUrl] = servedAt
        next.pages = next.pages.map(n => n.url === p.url ? { ...n, url: servedAt || fileUrl } : n)
      }
      next.urlOverrides = overrides
    }
    for (const key of ['aiTraining', 'aiAnswer']) {
      if (!['allow', 'deny'].includes(next[key])) throw new HttpError(400, `${key}: allow or deny`)
    }
    // a default nobody set (the site name from the home page title) stays a default
    const saved = seoRow(project.id).config_json ? JSON.parse(seoRow(project.id).config_json) : {}
    if (body.siteName === undefined && !saved.siteName) delete next.siteName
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
      work: async (log, j) => {
        await j.exec(process.execPath, [script, base], { cwd: project.path })
        log('')
        await refreshPageLists(project, seoConfig(project), origin, log)
      }
    })
    return { job }
  }),

  /**
   * Saves the verification code and returns the exact DNS record to add at DigitalOcean
   * (Networking → Domains → <domain>), plus whether the internet already sees it.
   */
  verify: handler(async ({ params, body, queries }) => {
    required(body, 'engine', 'token')
    const { project, env } = context(params.id, queries.env || body.env)
    if (!env || !env.domain) throw new HttpError(400, 'No domain yet')
    const token = String(body.token).trim()
      .replace(/^google-site-verification=/, '')
      .replace(/^.*content="([^"]+)".*$/s, '$1')
    let record
    if (body.engine === 'google') {
      if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw new HttpError(400, 'Paste the TXT value from Search Console (google-site-verification=…)')
      updateSeoConfig(project.id, { gscToken: token })
      record = { type: 'TXT', hostname: '@', value: `google-site-verification=${token}`, ttl: 3600 }
    } else if (body.engine === 'bing') {
      if (!/^[A-Za-z0-9]{16,64}$/.test(token)) throw new HttpError(400, 'Paste the CNAME host Bing shows (the long code before .yourdomain)')
      updateSeoConfig(project.id, { bingToken: token.toLowerCase() })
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

  /** The SEO setup checklist: every step checks itself (files, git, the live site) */
  setup: handler(async ({ params, queries }) => {
    const { project, config, env, origin } = context(params.id, queries.env)
    const row = seoRow(project.id)
    return seoSetup({
      project,
      config,
      env,
      origin,
      audit: row.last_audit_json ? JSON.parse(row.last_audit_json) : null,
      verification: await verificationStatus(env && env.domain, config),
      snapshots: snapshots(project, config)
    })
  }),

  /** step: head | structured. Plans in the shape <term-review> takes. */
  fixPlan: handler(({ params, queries }) => {
    const ctx = context(params.id, queries.env)
    needOrigin(ctx.origin)
    return planFix(params.step, ctx)
  }),

  fixWrite: handler(({ params, body, queries }) => {
    required(body, 'paths')
    const ctx = context(params.id, queries.env)
    needOrigin(ctx.origin)
    return { written: writeFix(params.step, ctx, body.paths) }
  }),

  deploy: handler(async ({ params, queries }) => {
    const ctx = context(params.id, queries.env)
    return { job: await deploySeo(ctx) }
  }),

  playwright: handler(({ params, queries }) => {
    const { project } = context(params.id, queries.env)
    return { job: installPlaywright(project) }
  })
}

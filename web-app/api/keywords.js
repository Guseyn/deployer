import { handler, required, HttpError } from '#web-app/lib/http.js'
import { getProject, listEnvironments } from '#web-app/lib/state.js'
import { startJob } from '#web-app/lib/jobs.js'
import { all, get, run, now } from '#web-app/db/open.js'
import { seoConfig, uniquePages } from '#web-app/lib/seo/pages.js'
import * as GSC from '#web-app/lib/seo/keywords/gsc.js'
import { ideas, autocompleteEnabled } from '#web-app/lib/seo/keywords/suggest.js'
import { onPageCheck, internalLinkSuggestions, opportunities, queryTotals } from '#web-app/lib/seo/keywords/analyze.js'

// Keywords tab of the SEO page: one target keyword per page (plus a few secondary ones),
// autocomplete ideas, an on-page check of what crawlers see, and Search Console data when connected.

/** The SEO page works on one environment's domain: ?env=, else the one saved in the SEO config */
export function seoContext(id, envId) {
  const project = getProject(id)
  const config = seoConfig(project)
  const envs = listEnvironments(project.id)
  const env = envs.find(e => e.id === Number(envId)) ||
    envs.find(e => e.id === config.envId) ||
    envs.find(e => e.name === 'prod' && e.domain) ||
    envs.find(e => e.domain) || null
  return { project, config, envs, env, origin: env && env.domain ? `https://${env.domain}` : null }
}

function keywordRow(id) {
  const row = get('SELECT * FROM keywords WHERE id = ?', id)
  if (!row) throw new HttpError(404, 'Keyword not found')
  return row
}

const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10)

function stats(projectId, query, from, to) {
  return get(`
    SELECT SUM(clicks) AS clicks, SUM(impressions) AS impressions,
           CASE WHEN SUM(impressions) > 0 THEN SUM(position * impressions) / SUM(impressions) ELSE NULL END AS position
    FROM keyword_stats WHERE project_id = ? AND engine = 'google' AND query = ? AND date >= ? AND date < ?`,
  projectId, query.toLowerCase(), from, to)
}

export default {
  list: handler(({ params, queries }) => {
    const { project, config, origin } = seoContext(params.id, queries.env)
    const keywords = all('SELECT * FROM keywords WHERE project_id = ? ORDER BY target_url, role, keyword', project.id).map(k => {
      const cur = stats(project.id, k.keyword, daysAgo(28), daysAgo(-1))
      return { id: k.id, keyword: k.keyword, targetUrl: k.target_url, role: k.role, clicks: cur.clicks || 0, impressions: cur.impressions || 0, position: cur.position }
    })
    const last = get('SELECT MAX(date) AS d, COUNT(*) AS n FROM keyword_stats WHERE project_id = ?', project.id)
    return {
      origin,
      pages: uniquePages(project.path, config.pages).map(p => ({ url: p.url, title: p.title })),
      keywords,
      sources: { gsc: GSC.isConnected(), autocomplete: autocompleteEnabled() },
      data: { lastDate: last.d, rows: last.n }
    }
  }),

  add: handler(({ params, body }) => {
    required(body, 'keyword')
    const project = getProject(params.id)
    const keyword = String(body.keyword).trim().toLowerCase().replace(/\s+/g, ' ')
    if (!keyword || keyword.length > 120) throw new HttpError(400, 'Keyword: 1-120 characters')
    const role = body.role === 'secondary' ? 'secondary' : 'primary'
    run('INSERT OR IGNORE INTO keywords (project_id, keyword, target_url, role, created_at) VALUES (?, ?, ?, ?, ?)', project.id, keyword, body.targetUrl || null, role, now())
    return { ok: true }
  }),

  update: handler(({ params, body }) => {
    const k = keywordRow(params.kid)
    run('UPDATE keywords SET target_url = ?, role = ? WHERE id = ?',
      body.targetUrl !== undefined ? (body.targetUrl || null) : k.target_url,
      body.role === 'secondary' || body.role === 'primary' ? body.role : k.role, k.id)
    return { ok: true }
  }),

  remove: handler(({ params }) => {
    run('DELETE FROM keywords WHERE id = ?', keywordRow(params.kid).id)
    return { ok: true }
  }),

  /** Google + Bing autocomplete expansions of a seed (what people actually type), cached a week */
  ideas: handler(async ({ params, queries }) => {
    const project = getProject(params.id)
    const seed = String(queries.seed || '').trim()
    if (seed.length < 2) throw new HttpError(400, 'Type a seed keyword (2+ letters)')
    if (!autocompleteEnabled()) throw new HttpError(400, 'Autocomplete ideas are turned off in Settings')
    const list = await ideas(project.id, seed, { depth: queries.depth === 'deep' ? 'deep' : 'quick' })
    const known = new Set(all('SELECT keyword FROM keywords WHERE project_id = ?', project.id).map(k => k.keyword))
    const seen = new Set(all('SELECT DISTINCT query FROM keyword_stats WHERE project_id = ? AND date >= ?', project.id, daysAgo(90)).map(r => r.query))
    return { seed, ideas: list.map(i => ({ ...i, tracked: known.has(i.idea), siteAppears: seen.has(i.idea) })) }
  }),

  onPage: handler(({ params, queries }) => {
    const { project, config, origin } = seoContext(params.id, queries.env)
    const pages = new Map(config.pages.map(p => [p.url, p]))
    const keywords = all('SELECT * FROM keywords WHERE project_id = ? AND target_url IS NOT NULL ORDER BY role, keyword', project.id)
    return keywords.filter(k => pages.has(k.target_url)).map(k => ({ id: k.id, role: k.role, ...onPageCheck(project.path, config.appRoot, pages.get(k.target_url), k.keyword, origin) }))
  }),

  links: handler(({ params, queries }) => {
    const { project, config, origin } = seoContext(params.id, queries.env)
    const keywords = all('SELECT * FROM keywords WHERE project_id = ?', project.id)
    return internalLinkSuggestions(project.path, config.appRoot, uniquePages(project.path, config.pages), keywords, origin)
  }),

  opportunities: handler(({ params, queries }) => {
    const project = getProject(params.id)
    const keywords = all('SELECT * FROM keywords WHERE project_id = ?', project.id)
    return opportunities(project.id, keywords, { days: Number(queries.days) || 28 })
  }),

  queries: handler(({ params, queries }) => {
    const project = getProject(params.id)
    return queryTotals(project.id, { days: Number(queries.days) || 28, engine: 'google' }).slice(0, 500)
  }),

  sync: handler(({ params, queries }) => {
    const { project, env } = seoContext(params.id, queries.env)
    if (!GSC.isConnected()) {
      throw new HttpError(400, 'Connect Search Console first (Settings → Google Search Console)')
    }
    if (!env || !env.domain) {
      throw new HttpError(400, 'This environment has no domain yet')
    }
    const job = startJob({
      projectId: project.id,
      action: 'keywords-sync',
      title: `Sync Search Console (${env.domain})`,
      work: (log) => GSC.syncGoogle(project.id, env.domain, { log })
    })
    return { job }
  }),

  connectGsc: handler(() => GSC.startConnect())
}

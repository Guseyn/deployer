import fs from 'fs'
import path from 'path'

import { all } from '#web-app/db/open.js'
import { parseHtml, visibleText } from '#web-app/lib/seo/html.js'
import { snapshotName } from '#web-app/lib/seo/keywords/names.js'

/**
 * Keyword analysis on what crawlers see (the prerendered snapshot when there is one, else the raw
 * page file), and on stored Search Console / Bing rows.
 */

const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const contains = (text, keyword) => ` ${norm(text)} `.includes(` ${norm(keyword)} `)
// all words of the keyword present (any order): a looser match for long keywords
const allWords = (text, keyword) => {
  const t = ` ${norm(text)} `
  return norm(keyword).split(' ').every(w => t.includes(` ${w} `))
}

export function crawlerHtml(projectPath, appRoot, page) {
  const snapshot = path.join(projectPath, appRoot, 'seo', 'prerendered', `${snapshotName(page.url)}.html`)
  if (fs.existsSync(snapshot)) {
    return { html: fs.readFileSync(snapshot, 'utf8'), source: 'snapshot' }
  }
  return { html: fs.readFileSync(path.join(projectPath, page.file), 'utf8'), source: 'file' }
}

/** Where a keyword appears on its target page; each check says how to fix it */
export function onPageCheck(projectPath, appRoot, page, keyword, origin) {
  const { html, source } = crawlerHtml(projectPath, appRoot, page)
  const p = parseHtml(html)
  const text = visibleText(html)
  const first100 = text.split(/\s+/).slice(0, 100).join(' ')
  const words = norm(text).split(' ').filter(Boolean)
  const kwWords = norm(keyword).split(' ').filter(Boolean)
  let occurrences = 0
  for (let i = 0; i + kwWords.length <= words.length; i++) {
    if (kwWords.every((w, j) => words[i + j] === w)) occurrences++
  }
  const density = words.length ? (occurrences * kwWords.length) / words.length : 0
  const titlePos = p.title ? norm(p.title).indexOf(norm(keyword)) : -1
  const slug = page.url.replace(/\.html$/, '').replace(/[-_/]/g, ' ')
  const checks = [
    { key: 'title', label: 'In the title', ok: Boolean(p.title && contains(p.title, keyword)), partial: Boolean(p.title && allWords(p.title, keyword)), hint: 'Put the keyword in <title>, near the start.', where: 'head' },
    { key: 'title-front', label: 'Near the start of the title', ok: titlePos >= 0 && titlePos <= 20, hint: 'Engines weigh the first words of a title more; it\'s also what people scan.', where: 'head' },
    { key: 'h1', label: 'In the <h1>', ok: p.h1.some(h => contains(h, keyword)), partial: p.h1.some(h => allWords(h, keyword)), hint: p.h1.length ? 'Work the keyword into the main heading.' : 'The page has no <h1> crawlers can see.', where: 'body' },
    { key: 'description', label: 'In the meta description', ok: Boolean(p.description && contains(p.description, keyword)), partial: Boolean(p.description && allWords(p.description, keyword)), hint: 'Engines bold matching words in the snippet, which draws clicks.', where: 'head' },
    { key: 'first100', label: 'In the first 100 words', ok: contains(first100, keyword), partial: allWords(first100, keyword), hint: 'Say what the page is about early in the text.', where: 'body' },
    { key: 'h2', label: 'In a subheading (<h2>)', ok: p.h2.some(h => contains(h, keyword) || allWords(h, keyword)), hint: 'Use the keyword or a variation in a section heading.', where: 'body' },
    { key: 'url', label: 'In the URL', ok: allWords(slug, keyword), partial: kwWords.some(w => norm(slug).split(' ').includes(w)), hint: 'Only for new pages: renaming an indexed URL needs a redirect.', where: 'url' },
    { key: 'alt', label: 'In an image alt text', ok: p.images.some(i => i.alt && allWords(i.alt, keyword)), hint: 'Describe a relevant image using the keyword (only if it fits).', where: 'body', optional: true },
    { key: 'density', label: `Not overused (${(density * 100).toFixed(1)}%)`, ok: density <= 0.03, hint: 'Above ~3% reads as stuffing: use variations instead.', where: 'body' }
  ]
  const score = Math.round(checks.filter(c => !c.optional).reduce((s, c) => s + (c.ok ? 1 : c.partial ? 0.5 : 0), 0) / checks.filter(c => !c.optional).length * 100)
  return { url: page.url, file: page.file, source, keyword, occurrences, words: words.length, checks, score, canonical: p.canonical || `${origin || ''}${page.url}` }
}

/** Pages that mention a keyword but don't link to its target page */
export function internalLinkSuggestions(projectPath, appRoot, pages, keywords, origin) {
  const out = []
  const parsed = new Map(pages.map(p => {
    const { html } = crawlerHtml(projectPath, appRoot, p)
    return [p.url, { text: visibleText(html), links: parseHtml(html).links }]
  }))
  for (const k of keywords.filter(k => k.target_url)) {
    for (const p of pages) {
      if (p.url === k.target_url) continue
      const info = parsed.get(p.url)
      if (!info || !contains(info.text, k.keyword)) continue
      const linked = info.links.some(l => {
        try {
          return new URL(l.href, origin || 'https://x').pathname === k.target_url
        } catch {
          return false
        }
      })
      if (!linked) {
        const idx = norm(info.text).indexOf(norm(k.keyword))
        out.push({ from: p.url, fromFile: p.file, to: k.target_url, keyword: k.keyword, context: norm(info.text).slice(Math.max(0, idx - 60), idx + norm(k.keyword).length + 60) })
      }
    }
  }
  return out
}

/* ─── Search data ─────────────────────────────────────────────── */

const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10)

/** Query × page totals for the last `days` days */
export function queryTotals(projectId, { days = 28, engine = 'google' } = {}) {
  return all(`
    SELECT query, page,
           SUM(clicks) AS clicks, SUM(impressions) AS impressions,
           CASE WHEN SUM(impressions) > 0 THEN CAST(SUM(clicks) AS REAL) / SUM(impressions) ELSE 0 END AS ctr,
           CASE WHEN SUM(impressions) > 0 THEN SUM(position * impressions) / SUM(impressions) ELSE NULL END AS position
    FROM keyword_stats
    WHERE project_id = ? AND engine = ? AND date >= ?
    GROUP BY query, page
    ORDER BY impressions DESC`, projectId, engine, daysAgo(days))
}

export function queryTrend(projectId, query, { days = 90 } = {}) {
  return all(`
    SELECT date, engine, SUM(clicks) AS clicks, SUM(impressions) AS impressions,
           CASE WHEN SUM(impressions) > 0 THEN SUM(position * impressions) / SUM(impressions) ELSE NULL END AS position
    FROM keyword_stats WHERE project_id = ? AND query = ? AND date >= ?
    GROUP BY date, engine ORDER BY date`, projectId, query, daysAgo(days))
}

// Typical organic CTR by position (rounded industry averages); only used to spot outliers
const EXPECTED_CTR = [0, 0.28, 0.15, 0.10, 0.07, 0.055, 0.045, 0.035, 0.03, 0.025, 0.02]
const expectedCtr = (pos) => EXPECTED_CTR[Math.min(10, Math.max(1, Math.round(pos)))] * (pos > 10 ? 0.4 : 1)

export function opportunities(projectId, keywords, { days = 28 } = {}) {
  const rows = queryTotals(projectId, { days })
  const byQuery = new Map()
  for (const r of rows) {
    if (!byQuery.has(r.query)) byQuery.set(r.query, [])
    byQuery.get(r.query).push(r)
  }
  const queries = [...byQuery.entries()].map(([query, list]) => {
    const impressions = list.reduce((s, r) => s + r.impressions, 0)
    const clicks = list.reduce((s, r) => s + r.clicks, 0)
    const position = list.reduce((s, r) => s + r.position * r.impressions, 0) / (impressions || 1)
    return { query, impressions, clicks, ctr: impressions ? clicks / impressions : 0, position, pages: list }
  })
  const minImpressions = Math.max(10, percentile(queries.map(q => q.impressions), 0.75))
  const pathOf = (url) => {
    try {
      return new URL(url).pathname
    } catch {
      return url
    }
  }
  const targeted = keywords.map(k => norm(k.keyword))
  const striking = queries
    .filter(q => q.position >= 4.5 && q.position <= 20 && q.impressions >= minImpressions)
    .sort((a, b) => b.impressions - a.impressions).slice(0, 30)
    .map(q => ({ ...q, page: pathOf(q.pages[0].page), why: `Position ${q.position.toFixed(1)} with ${q.impressions} impressions: a better title, more depth on the topic and internal links can move it to page one / top 3.` }))
  const lowCtr = queries
    .filter(q => q.impressions >= Math.max(50, minImpressions) && q.position <= 10 && q.ctr < expectedCtr(q.position) * 0.5)
    .sort((a, b) => b.impressions - a.impressions).slice(0, 30)
    .map(q => ({ ...q, page: pathOf(q.pages[0].page), expected: expectedCtr(q.position), why: `CTR ${(q.ctr * 100).toFixed(1)}% where ~${(expectedCtr(q.position) * 100).toFixed(0)}% is typical at this position: rewrite the title and description so they answer this query.` }))
  const gaps = queries
    .filter(q => q.impressions >= minImpressions && !targeted.some(t => allWords(q.query, t) || allWords(t, q.query)))
    .sort((a, b) => b.impressions - a.impressions).slice(0, 30)
    .map(q => ({ ...q, page: pathOf(q.pages[0].page), why: 'People find the site with this, but no page targets it: map it to a page, or write one for it.' }))
  const cannibal = queries
    .filter(q => q.impressions >= minImpressions && q.pages.filter(p => p.impressions >= q.impressions * 0.15).length >= 2)
    .slice(0, 30)
    .map(q => ({ ...q, competing: q.pages.filter(p => p.impressions >= q.impressions * 0.15).map(p => ({ page: pathOf(p.page), impressions: p.impressions, position: p.position })), why: 'Several pages compete for this query, so none ranks as well as one would: pick one, link the others to it.' }))
  const dupTargets = []
  const seen = new Map()
  for (const k of keywords.filter(k => k.role === 'primary')) {
    const key = norm(k.keyword)
    if (seen.has(key) && seen.get(key) !== k.target_url) dupTargets.push({ keyword: k.keyword, pages: [seen.get(key), k.target_url] })
    seen.set(key, k.target_url)
  }
  const questions = queries
    .filter(q => /^(how|what|why|when|where|which|who|can|does|is|are|should|do)\b/.test(q.query) && q.impressions >= 5)
    .sort((a, b) => b.impressions - a.impressions).slice(0, 30)
    .map(q => ({ ...q, page: pathOf(q.pages[0].page), why: 'A question people ask: answer it in an FAQ block on the page, in the static HTML, with FAQPage JSON-LD. AI assistants quote direct answers.' }))
  return { days, minImpressions, totalQueries: queries.length, striking, lowCtr, gaps, cannibal, dupTargets, questions }
}

function percentile(values, p) {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor((sorted.length - 1) * p)]
}

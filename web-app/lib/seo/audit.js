import path from 'path'
import { createRequire } from 'module'
import { fileURLToPath } from 'url'

import { capture } from '#web-app/lib/exec.js'
import { parseHtml } from '#web-app/lib/seo/html.js'
import { BOTS } from '#web-app/lib/seo/files.js'

// What a crawler that doesn't run JavaScript sends (GPTBot-like). Pages are fetched read-only.
const BOT_UA = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)'
const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'

async function fetchText(url, { ua = BOT_UA, redirect = 'follow', timeoutMs = 20000 } = {}) {
  const started = Date.now()
  try {
    const res = await fetch(url, { redirect, headers: { 'user-agent': ua, accept: 'text/html,*/*' }, signal: AbortSignal.timeout(timeoutMs) })
    const body = redirect === 'manual' ? '' : await res.text()
    return { url, finalUrl: res.url, status: res.status, headers: Object.fromEntries(res.headers), body, ms: Date.now() - started, bytes: Buffer.byteLength(body) }
  } catch (error) {
    return { url, status: 0, error: error.cause ? error.cause.code || error.cause.message : error.message, body: '', headers: {}, ms: Date.now() - started }
  }
}

const issue = (severity, code, message, hint) => ({ severity, code, message, hint })

/** Site-wide: https, www, robots.txt, sitemap.xml, llms.txt */
export async function auditSite(origin) {
  const host = new URL(origin).hostname
  const issues = []
  const [http, www, robots, sitemap, llms] = await Promise.all([
    fetchText(`http://${host}/`, { redirect: 'manual' }),
    fetchText(`https://${host.startsWith('www.') ? host.slice(4) : `www.${host}`}/`, { redirect: 'manual' }),
    fetchText(`${origin}/robots.txt`),
    fetchText(`${origin}/sitemap.xml`),
    fetchText(`${origin}/llms.txt`)
  ])
  if (http.status === 0) issues.push(issue('warn', 'http', `http://${host} doesn't answer (${http.error})`, 'Port 80 should redirect to https (nodes proxy.port does that).'))
  else if (![301, 308].includes(http.status) || !String(http.headers.location || '').startsWith('https://')) issues.push(issue('error', 'http', `http://${host} answers ${http.status} instead of a permanent redirect to https`, 'Set proxy.port: 80 in the env config so nodes redirects http to https.'))
  const wwwTarget = String(www.headers.location || '')
  if (www.status === 0) issues.push(issue('info', 'www', `The www/apex twin doesn't answer (${www.error})`, 'Add the www A record (step 4) and include it in the certificate.'))
  else if (www.status === 200) issues.push(issue('warn', 'www', 'www and non-www both serve the site (duplicate content)', 'Pick one: set canonical links to it; ideally redirect the other one.'))
  else if (www.status >= 300 && www.status < 400 && !wwwTarget.includes(host)) issues.push(issue('warn', 'www', `The www/apex twin redirects elsewhere: ${wwwTarget}`, ''))

  const robotsInfo = { status: robots.status }
  if (robots.status !== 200 || /<html/i.test(robots.body)) {
    issues.push(issue('error', 'robots', `/robots.txt is missing (HTTP ${robots.status})`, 'Write it in SEO setup (robots.txt and sitemap.xml) and deploy.'))
  } else {
    robotsInfo.sitemaps = [...robots.body.matchAll(/^sitemap:\s*(\S+)/gim)].map(m => m[1])
    robotsInfo.blocksAll = /user-agent:\s*\*\s*\n(?:(?!user-agent)[^\n]*\n)*?disallow:\s*\/\s*$/im.test(robots.body + '\n')
    robotsInfo.blocked = [...BOTS.answer, ...BOTS.training].filter(b => new RegExp(`user-agent:\\s*${b.token}\\s*\\n(?:(?!user-agent)[^\\n]*\\n)*?disallow:\\s*/\\s*$`, 'im').test(robots.body + '\n')).map(b => b.token)
    if (robotsInfo.blocksAll) issues.push(issue('error', 'robots', 'robots.txt blocks every crawler (Disallow: / for *)', 'Remove it unless the site should stay out of search.'))
    if (!robotsInfo.sitemaps.length) issues.push(issue('warn', 'robots', 'robots.txt has no Sitemap: line', 'Generated robots.txt includes it.'))
    const blockedAnswer = BOTS.answer.filter(b => robotsInfo.blocked.includes(b.token))
    if (blockedAnswer.length) issues.push(issue('warn', 'robots', `AI search bots are blocked: ${blockedAnswer.map(b => b.token).join(', ')}`, 'Blocking them keeps the site out of ChatGPT / Claude / Perplexity answers. Training bots can be blocked separately.'))
  }
  const sitemapInfo = { status: sitemap.status, urls: [] }
  if (sitemap.status !== 200 || !/<urlset|<sitemapindex/i.test(sitemap.body)) {
    issues.push(issue('error', 'sitemap', `/sitemap.xml is missing (HTTP ${sitemap.status})`, 'Write it in SEO setup (robots.txt and sitemap.xml) and deploy.'))
  } else {
    sitemapInfo.urls = [...sitemap.body.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map(m => m[1])
    const nonPages = sitemapInfo.urls.filter(u => !/\.html?$|\/$|\/[^./]*$/.test(new URL(u, origin).pathname))
    if (nonPages.length) issues.push(issue('info', 'sitemap', `Sitemap lists ${nonPages.length} non-page URL(s) (${nonPages.slice(0, 2).join(', ')})`, 'Sitemaps are for pages; images belong in image sitemaps or nowhere.'))
  }
  const llmsInfo = { status: llms.status, present: llms.status === 200 && !/<html/i.test(llms.body) }
  if (!llmsInfo.present) issues.push(issue('info', 'llms', 'No /llms.txt', 'Optional. Few crawlers read it today; cheap to add.'))
  return { issues, robots: robotsInfo, sitemap: sitemapInfo, llms: llmsInfo }
}

/** One page, from its raw HTML (and the rendered word count, when measured) */
export function auditPage(url, res, origin, rendered) {
  const issues = []
  if (res.status !== 200) {
    issues.push(issue('error', 'status', res.status ? `HTTP ${res.status}` : `No response (${res.error})`, ''))
    return { url, status: res.status, issues, score: 0 }
  }
  const p = parseHtml(res.body)
  const xRobots = res.headers['x-robots-tag'] || ''
  if (/noindex/i.test(`${p.robots || ''} ${xRobots}`)) issues.push(issue('error', 'noindex', 'Page says noindex', 'Remove the robots noindex meta / X-Robots-Tag if it should be found.'))
  if (!p.title) issues.push(issue('error', 'title', 'No <title>', 'Add one in SEO setup (titles, descriptions and previews): what the page is, 50-60 characters.'))
  else if (p.title.length < 25 || p.title.length > 65) issues.push(issue('warn', 'title', `Title is ${p.title.length} characters`, 'Aim for 30-60 so it isn\'t cut in results.'))
  if (!p.description) issues.push(issue('error', 'description', 'No meta description', 'Add one in SEO setup (titles, descriptions and previews): 120-160 characters that make people click.'))
  else if (p.description.length < 70 || p.description.length > 170) issues.push(issue('warn', 'description', `Description is ${p.description.length} characters`, 'Aim for 120-160.'))
  if (!p.canonical) issues.push(issue('warn', 'canonical', 'No canonical link', 'Tells engines the one URL for this page (helps with ?v=, utm and www duplicates).'))
  else if (!p.canonical.startsWith(origin)) issues.push(issue('warn', 'canonical', `Canonical points elsewhere: ${p.canonical}`, ''))
  if (!p.lang) issues.push(issue('warn', 'lang', 'No <html lang>', 'Add lang="en" (or the page language).'))
  if (p.h1.length === 0) issues.push(issue('warn', 'h1', 'No <h1> in the HTML crawlers get', p.ehtmlRendered ? 'The heading may be rendered by EHTML: put it in the static HTML or prerender the page.' : 'Add one heading that says what the page is about.'))
  else if (p.h1.length > 1) issues.push(issue('info', 'h1', `${p.h1.length} <h1> headings`, 'One main heading is clearer.'))
  const og = ['og:title', 'og:description', 'og:image'].filter(k => !p.metas[k])
  if (og.length) issues.push(issue('info', 'og', `Missing ${og.join(', ')}`, 'Used by link previews (Slack, X, LinkedIn, iMessage) and some AI tools.'))
  if (p.jsonLd.length === 0) issues.push(issue('info', 'jsonld', 'No JSON-LD structured data', 'Add it in SEO setup (structured data).'))
  for (const j of p.jsonLd.filter(j => !j.valid)) issues.push(issue('error', 'jsonld', `Invalid JSON-LD: ${j.error}`, ''))
  const noAlt = p.images.filter(i => i.alt === undefined)
  if (noAlt.length) issues.push(issue('warn', 'alt', `${noAlt.length} image(s) without alt`, 'Describe what the image shows (empty alt="" for decoration).'))
  if (p.words < 150) issues.push(issue(p.words < 50 ? 'error' : 'warn', 'thin', `Only ${p.words} words visible without JavaScript`, p.ehtmlRendered ? 'Content is filled in by EHTML: AI crawlers and Bing see almost nothing. Prerender the page or move key text into the HTML.' : 'Thin pages rarely rank: say more about what the page offers.'))
  if (rendered && rendered.words) {
    const ratio = p.words / rendered.words
    if (ratio < 0.5) issues.push(issue('error', 'js-content', `${Math.round(ratio * 100)}% of the text is in the HTML (${p.words} of ${rendered.words} words after JavaScript)`, 'Crawlers that don\'t run JavaScript miss the rest: prerender this page.'))
  }
  if (res.headers['x-prerendered']) issues.push(issue('ok', 'prerendered', 'Crawlers get a prerendered snapshot', ''))
  if (res.ms > 1500) issues.push(issue('warn', 'speed', `Took ${res.ms} ms to load the HTML`, ''))
  if (res.bytes > 400000) issues.push(issue('info', 'weight', `HTML is ${Math.round(res.bytes / 1024)} KB`, ''))
  const internal = p.links.filter(l => l.href.startsWith('/') || l.href.startsWith(origin))
  if (internal.length === 0) issues.push(issue('info', 'links', 'No internal links in the HTML', 'Links help crawlers find the other pages.'))
  const weights = { error: 18, warn: 7, info: 2, ok: 0 }
  const score = Math.max(0, 100 - issues.reduce((s, i) => s + weights[i.severity], 0))
  return {
    url,
    status: res.status,
    ms: res.ms,
    bytes: res.bytes,
    prerendered: Boolean(res.headers['x-prerendered']),
    title: p.title,
    description: p.description,
    canonical: p.canonical,
    h1: p.h1,
    words: p.words,
    renderedWords: rendered ? rendered.words : null,
    jsonLdTypes: p.jsonLd.flatMap(j => j.types || []),
    issues,
    score
  }
}

/* ─── Rendered text (needs Playwright in the audited project) ──── */

const RENDER_SCRIPT = fileURLToPath(new URL('./renderWords.mjs', import.meta.url))

export function findPlaywright(projectPath) {
  for (const base of [projectPath, process.cwd()]) {
    try {
      return createRequire(path.join(base, 'package.json')).resolve('playwright')
    } catch {}
  }
  return null
}

export async function renderedWords(projectPath, urls) {
  const pw = findPlaywright(projectPath)
  if (!pw) return { error: 'Playwright is not installed in this project (npm i -D playwright)' }
  const res = await capture(process.execPath, [RENDER_SCRIPT, pw, ...urls], { timeoutMs: 60000 + urls.length * 30000 })
  try {
    return JSON.parse(res.stdout)
  } catch {
    return { error: (res.stderr || res.stdout).trim().split('\n').slice(-2).join(' ') }
  }
}

export async function runAudit({ origin, urls, projectPath, rendered = false, log = () => {} }) {
  log(`Site checks for ${origin}`)
  const site = await auditSite(origin)
  let renderMap = {}
  if (rendered) {
    log('Rendering pages with JavaScript (Playwright)…')
    const r = await renderedWords(projectPath, urls.map(u => origin + u))
    if (r.error) {
      log(`⚠ ${r.error}`)
      site.renderError = r.error
    } else {
      renderMap = r
    }
  }
  const pages = []
  for (const url of urls) {
    const res = await fetchText(origin + url)
    const page = auditPage(url, res, origin, renderMap[origin + url])
    log(`${String(page.score).padStart(3)}  ${url}  ${page.issues.filter(i => i.severity === 'error').length} errors, ${page.issues.filter(i => i.severity === 'warn').length} warnings`)
    pages.push(page)
  }
  const score = pages.length ? Math.round(pages.reduce((s, p) => s + p.score, 0) / pages.length) : 0
  return { origin, at: new Date().toISOString(), score, site, pages, rendered: rendered && !site.renderError, browserUa: BROWSER_UA }
}

export { fetchText, BOT_UA }

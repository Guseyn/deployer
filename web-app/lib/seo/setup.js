import fs from 'fs'
import path from 'path'

import { git } from '#web-app/lib/exec.js'
import { diffText } from '#web-app/lib/diff.js'
import { run } from '#web-app/db/open.js'
import { decode, parseHtml } from '#web-app/lib/seo/html.js'
import { readHead, writeHead } from '#web-app/lib/seo/headTags.js'
import { seoRow, uniquePages } from '#web-app/lib/seo/pages.js'
import { planSeoFiles, prerenderScriptPath, routingPatch } from '#web-app/lib/seo/files.js'
import { findPlaywright } from '#web-app/lib/seo/audit.js'
import { readManifest, shellPages, sitePages } from '#web-app/lib/seo/snapshots.js'
import { newKey } from '#web-app/lib/seo/indexnow.js'
import { DEFAULT_BRANCH } from '#web-app/lib/scriptTemplates.js'

/*
  The SEO setup checklist of a project: like the deploy Setup, one row per step,
  but nothing is stored about the steps themselves. Each one checks itself every
  time (the project's files, git, the live site), so the list can't go stale.

  Every step has one action that does the work; the dialogs only explain why.
*/

export const STEPS = [
  { key: 'pages', title: 'Public pages', summary: 'Which pages search engines should find' },
  { key: 'head', title: 'Titles, descriptions and previews', summary: 'Tags in every public page, for results and link previews' },
  { key: 'structured', title: 'Structured data', summary: 'Tells search engines and AI what the site is (JSON-LD)' },
  { key: 'files', title: 'robots.txt and sitemap.xml', summary: 'Crawl rules, the page list, llms.txt and the IndexNow key' },
  { key: 'prerender', title: 'Content without JavaScript', summary: 'Filled-in snapshots for crawlers that don\'t run JavaScript' },
  { key: 'deploy', title: 'Deploy', summary: 'Commit, push and restart the app; search engines are told after every deploy' },
  { key: 'google', title: 'Google Search Console', summary: 'Prove you own the domain, so Google shows how the site does' },
  { key: 'bing', title: 'Bing Webmaster Tools', summary: 'Bing also feeds ChatGPT search, Copilot and DuckDuckGo' },
  { key: 'check', title: 'Check the live site', summary: 'Fetches every public page the way a crawler does' }
]

// The fields every public page should have (og:image is a tip: it needs an image)
const REQUIRED = { title: 'title', description: 'description', canonical: 'canonical', lang: 'lang', ogTitle: 'og:title', ogDescription: 'og:description', ogUrl: 'og:url', twitterCard: 'twitter:card' }

// Audit issue codes → the step that fixes them
// (a title or description that is there but too long or short is a hand edit)
function fixedBy(issue) {
  if (['title', 'description'].includes(issue.code) && !/^No /.test(issue.message)) return null
  return FIXED_BY[issue.code] ?? null
}

export const FIXED_BY = {
  http: null, www: null,
  robots: 'files', sitemap: 'files', llms: 'files',
  title: 'head', description: 'head', canonical: 'head', lang: 'head', og: 'head',
  jsonld: 'structured', thin: 'prerender', 'js-content': 'prerender', h1: null,
  noindex: null, alt: null, links: null, speed: null, weight: null, status: null
}

const read = (projectPath, rel) => {
  try {
    return fs.readFileSync(path.join(projectPath, rel), 'utf8')
  } catch {
    return null
  }
}

const cut = (text, max) => {
  if (text.length <= max) return text
  const at = text.lastIndexOf(' ', max - 1)
  return `${text.slice(0, at > max / 2 ? at : max - 1).replace(/[,;:.\s]+$/, '')}…`
}

/** The first real paragraph a crawler can read: the best stand-in for a missing description */
function firstParagraph(html) {
  const body = (html.match(/<body[^>]*>([\s\S]*)<\/body>/i) || [null, ''])[1]
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(template|script|style|svg|noscript)\b[\s\S]*?<\/\1>/gi, ' ')
  for (const m of body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const text = decode(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
    if (text.length >= 60 && !/\$\{/.test(text)) {
      return cut(text, 158)
    }
  }
  return ''
}

const pageUrl = (origin, url) => origin + (url === '/' ? '/' : url)

// A page that serves many addresses (docs.html serves every /docs/... page) can't name one
// of them in its static head: its script, or the snapshot of each page, does that
const PER_PAGE = ['canonical', 'ogUrl']

/** What the head step would add to one page: only missing tags, never a rewrite (except a shell's fixed canonical, which it removes) */
export function proposedHead(html, page, origin, siteName, shell = null) {
  const head = readHead(html)
  const parsed = parseHtml(html)
  const title = head.title || parsed.h1[0] || siteName
  const description = head.description || firstParagraph(html)
  const values = {}
  const fill = (key, value) => {
    if (!head[key] && value && !(shell && PER_PAGE.includes(key))) values[key] = value
  }
  fill('title', title)
  fill('description', description)
  fill('canonical', pageUrl(origin, page.url))
  fill('lang', 'en')
  fill('ogTitle', title)
  fill('ogDescription', description)
  fill('ogUrl', head.canonical || pageUrl(origin, page.url))
  fill('ogType', 'website')
  fill('twitterCard', head.ogImage ? 'summary_large_image' : 'summary')
  const fixed = shell ? PER_PAGE.filter(k => head[k]) : []
  for (const key of fixed) values[key] = ''
  const missing = Object.keys(REQUIRED).filter(k => !head[k] && !(shell && PER_PAGE.includes(k)))
  return { head, values, missing, fixed }
}

const shellNote = (shell) => shell.alias
  ? `opens ${shell.alias}${shell.served ? ` and serves ${shell.served} more page(s)` : ''}`
  : `serves ${shell.served} page(s)`

function homePage(projectPath, pages) {
  const list = uniquePages(projectPath, pages)
  return list.find(p => p.url === '/') || list[0] || null
}

/** WebSite + Organization for the home page, from what the page already says */
export function proposedStructuredData(html, origin, siteName) {
  const head = readHead(html)
  const organization = { '@type': 'Organization', '@id': `${origin}/#organization`, name: siteName, url: `${origin}/` }
  if (head.ogImage) organization.logo = head.ogImage
  const website = { '@type': 'WebSite', '@id': `${origin}/#website`, name: siteName, url: `${origin}/`, publisher: { '@id': `${origin}/#organization` } }
  if (head.description) website.description = head.description
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': [website, organization] }, null, 2)
}

/* ─── Fixes: plans in the shape <term-review> takes, and their writes ─── */

export function planFix(step, { project, config, origin }) {
  const files = []
  const notes = []
  const add = (rel, before, after, why) => {
    if (after === before) return
    files.push({ path: rel, status: 'changed', selected: true, why, diff: diffText(before, after), content: after })
  }
  if (step === 'head') {
    const shells = shellPages(project.path, config)
    const tagName = (k) => REQUIRED[k] || k.replace(/^og/, 'og:').toLowerCase()
    for (const page of uniquePages(project.path, config.pages)) {
      const html = read(project.path, page.file)
      if (html === null) continue
      const shell = shells.get(page.url) || null
      const { values, fixed } = proposedHead(html, page, origin, config.siteName, shell)
      if (!values.description && !readHead(html).description) {
        notes.push(`${page.url}: no paragraph to take a description from. Write one in tools → head tags.`)
      }
      const added = Object.keys(values).filter(k => !fixed.includes(k))
      const why = [
        added.length ? `adds ${added.map(tagName).join(', ')}` : '',
        fixed.length ? `removes ${fixed.map(tagName).join(', ')}: it ${shellNote(shell)}, and one fixed address would make search engines treat them all as one` : ''
      ].filter(Boolean).join('; ')
      add(page.file, html, writeHead(html, values), `${page.url}: ${why}`)
    }
  } else if (step === 'structured') {
    const home = homePage(project.path, config.pages)
    if (!home) {
      notes.push('No public page to add it to.')
    } else {
      const html = read(project.path, home.file)
      add(home.file, html, writeHead(html, { jsonLd: proposedStructuredData(html, origin, config.siteName) }), 'WebSite and Organization, in the home page')
    }
  }
  if (!files.length && !notes.length) {
    notes.push('Nothing is missing.')
  }
  return { files, notes }
}

export function writeFix(step, context, paths) {
  const { files } = planFix(step, context)
  const written = []
  for (const file of files.filter(f => paths.includes(f.path))) {
    fs.writeFileSync(path.join(context.project.path, file.path), file.content)
    written.push(file.path)
  }
  return written
}

/* ─── Live checks ─── */

async function liveStatus(url) {
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'deployer-seo-check' } })
    const text = await res.text()
    return { status: res.status, html: /<html/i.test(text) }
  } catch (error) {
    return { status: 0, error: error.cause ? error.cause.code || error.cause.message : error.message }
  }
}

const liveOk = (r) => r.status === 200 && !r.html

/**
 * /html/docs.html is often served at /docs too: when the live site answers the
 * short address with the same page, that's the address to list.
 */
async function suggestAddresses(pages, origin) {
  const out = {}
  if (!origin) return out
  await Promise.all(pages.filter(p => !p.fileUrl && /^\/html\/.+\.html$/.test(p.url) && p.title).map(async (p) => {
    const short = p.url.replace(/^\/html/, '').replace(/\.html$/, '')
    if (short === '/index') return
    try {
      const res = await fetch(origin + short, { redirect: 'follow', signal: AbortSignal.timeout(5000) })
      if (res.ok && parseHtml(await res.text()).title === p.title) out[p.url] = short
      else if (res.status === 404) out[p.url] = { hidden: short }
    } catch {
      // no suggestion
    }
  }))
  return out
}

/* ─── Git state of what the SEO steps write ─── */

/** Files the steps write that aren't committed and pushed yet */
export async function seoPaths(project, config) {
  const paths = new Set([`${config.appRoot}/seo`, prerenderScriptPath(project)])
  for (const p of uniquePages(project.path, config.pages)) paths.add(p.file)
  const patch = routingPatch(project.path, config.appRoot)
  if (patch.rel) paths.add(patch.rel)
  return [...paths].map(p => path.normalize(p).replace(/^\.\//, ''))
}

export async function gitState(project, config) {
  const paths = await seoPaths(project, config)
  const status = await git(project.path, 'status', '--porcelain', '--untracked-files=all', '--', ...paths)
  const branch = (await git(project.path, 'rev-parse', '--abbrev-ref', 'HEAD') || '').trim()
  const ahead = await git(project.path, 'rev-list', '--count', '@{u}..HEAD')
  return {
    branch,
    // git() trims the output, so the first line may have lost its leading space
    uncommitted: (status || '').split('\n').filter(Boolean).map(l => l.trim().replace(/^\S{1,2}\s+/, '').replace(/^"|"$/g, '')),
    unpushed: ahead === null ? null : Number(ahead.trim()) || 0
  }
}

/* ─── The checklist ─── */

export function ensureIndexNowKey(project, config) {
  if (config.indexnowKey) return config.indexnowKey
  const key = newKey()
  seoRow(project.id)
  run('UPDATE seo SET indexnow_key = ? WHERE project_id = ?', key, project.id)
  config.indexnowKey = key
  return key
}

const line = (ok, label, detail = '') => ({ ok, label, detail })

export async function seoSetup({ project, config, env, origin, audit, verification, snapshots }) {
  ensureIndexNowKey(project, config)
  const row = seoRow(project.id)
  const pages = uniquePages(project.path, config.pages)
  const items = {}

  // 1. pages
  const suggested = await suggestAddresses(config.pages, origin)
  items.pages = {
    status: row.config_json ? 'done' : 'todo',
    state: `${pages.length} public`,
    lines: config.pages.filter(p => p.include).map(p => line(true, p.url, p.title || '')),
    // a second address of the same file (/html/index.html next to /) is listed once
    pages: config.pages.filter(p => !p.include || pages.some(u => u.url === p.url) || !pages.some(u => u.file === p.file)).map(p => ({
      url: p.url,
      fileUrl: p.fileUrl || p.url,
      title: p.title || '',
      include: p.include,
      servedAt: p.fileUrl ? p.url : typeof suggested[p.url] === 'string' ? suggested[p.url] : p.url,
      suggested: Boolean(!p.fileUrl && typeof suggested[p.url] === 'string'),
      hint: suggested[p.url] && suggested[p.url].hidden ? `the live site answers 404 at ${suggested[p.url].hidden}: leave it out if it isn't ready` : ''
    }))
  }

  // 2. head
  const manifest = readManifest(project.path, config.appRoot)
  const shells = shellPages(project.path, config, manifest)
  const headLines = []
  for (const page of pages) {
    const html = read(project.path, page.file)
    if (html === null) continue
    const shell = shells.get(page.url) || null
    const { missing, head, fixed } = proposedHead(html, page, origin || 'https://example.com', config.siteName, shell)
    const problems = [
      missing.length ? `missing ${missing.map(k => REQUIRED[k]).join(', ')}` : '',
      fixed.length ? `it ${shellNote(shell)}, so a fixed canonical points them all at ${head.canonical || head.ogUrl}` : ''
    ].filter(Boolean)
    const fine = shell ? `${shellNote(shell)}; each page's own address is in its snapshot` : (head.ogImage ? '' : 'tip: no og:image, so links show without a picture')
    headLines.push(line(problems.length === 0, page.url, problems.length ? problems.join('; ') : fine))
  }
  const headMissing = headLines.filter(l => !l.ok).length
  items.head = {
    status: !pages.length ? 'todo' : headMissing === 0 ? 'done' : headMissing < headLines.length ? 'partial' : 'todo',
    state: headMissing ? `${headMissing} page(s) missing tags` : 'all pages',
    lines: headLines
  }

  // 3. structured data
  const home = homePage(project.path, config.pages)
  const homeHtml = home ? read(project.path, home.file) : null
  const types = homeHtml ? parseHtml(homeHtml).jsonLd.flatMap(j => j.types || []) : []
  items.structured = {
    status: types.length ? 'done' : 'todo',
    state: types.length ? types.join(', ') : 'none',
    lines: [line(types.length > 0, home ? home.url : 'home page', types.length ? types.join(', ') : 'no JSON-LD')]
  }

  // 4. files
  let plan = { files: [], notes: [] }
  if (origin) {
    plan = await planSeoFiles(project, config, origin)
  }
  const pending = plan.files.filter(f => f.status !== 'same')
  items.files = {
    status: !origin ? 'blocked' : pending.length === 0 ? 'done' : pending.length < plan.files.length ? 'partial' : 'todo',
    state: !origin ? 'needs the domain' : pending.length ? `${pending.length} file(s) to write` : 'written',
    lines: plan.files.map(f => line(f.status === 'same', f.path, f.status === 'same' ? '' : f.status === 'new' ? 'not written yet' : 'out of date')),
    notes: plan.notes
  }

  // 5. prerender
  const playwright = Boolean(findPlaywright(project.path))
  const hasSnapshot = (p) => snapshots[p.url] && (snapshots[p.url].snapshot || snapshots[p.url].alias)
  const rendered = pages.filter(hasSnapshot)
  const found = sitePages(project.path, config, manifest).filter(p => p.found)
  const prerenderLines = pages.map(p => {
    const s = snapshots[p.url]
    if (s && s.alias) return line(true, p.url, `opens ${s.alias}`)
    return line(Boolean(s), p.url, s ? `${s.words} words, rendered ${s.renderedAt.slice(0, 10)}` : 'no snapshot')
  })
  if (found.length) {
    prerenderLines.push(line(true, `${found.length} more page(s)`, `found by following links, e.g. ${found.slice(0, 2).map(p => p.url).join(', ')}`))
  }
  items.prerender = {
    status: rendered.length === pages.length && pages.length ? 'done' : rendered.length ? 'partial' : 'todo',
    state: playwright ? `${rendered.length - rendered.filter(p => snapshots[p.url].alias).length + found.length} pages` : 'needs Playwright',
    lines: prerenderLines,
    playwright
  }

  // 6. deploy
  const g = await gitState(project, config)
  const branch = (env && env.git_branch) || DEFAULT_BRANCH
  let live = {}
  if (origin) {
    const [robots, sitemap, key] = await Promise.all([
      liveStatus(`${origin}/robots.txt`), liveStatus(`${origin}/sitemap.xml`), liveStatus(`${origin}/${config.indexnowKey}.txt`)
    ])
    live = { robots, sitemap, key }
  }
  const liveLines = origin
    ? [
      line(liveOk(live.robots), `${origin}/robots.txt`, liveOk(live.robots) ? '' : `HTTP ${live.robots.status || live.robots.error}`),
      line(liveOk(live.sitemap), `${origin}/sitemap.xml`, liveOk(live.sitemap) ? '' : `HTTP ${live.sitemap.status || live.sitemap.error}`),
      line(liveOk(live.key), 'IndexNow key file', liveOk(live.key) ? 'changed pages are sent after each deploy' : 'not live yet')
    ]
    : []
  const deployLines = [
    line(g.uncommitted.length === 0, 'Committed', g.uncommitted.length ? `${g.uncommitted.length} file(s): ${g.uncommitted.slice(0, 3).join(', ')}${g.uncommitted.length > 3 ? '…' : ''}` : ''),
    line(g.unpushed === 0, 'Pushed', g.unpushed === null ? 'no upstream branch' : g.unpushed ? `${g.unpushed} commit(s) not pushed` : ''),
    ...liveLines
  ]
  const liveAll = liveLines.length > 0 && liveLines.every(l => l.ok)
  items.deploy = {
    status: !origin ? 'blocked' : deployLines.every(l => l.ok) ? 'done' : liveAll ? 'partial' : 'todo',
    state: !origin ? 'needs the domain' : liveAll ? (g.uncommitted.length || g.unpushed ? 'changes to deploy' : 'live') : 'not live yet',
    lines: deployLines,
    branch: g.branch,
    deployBranch: branch,
    wrongBranch: Boolean(g.branch) && g.branch !== branch,
    envName: env ? env.name : null
  }

  // 7, 8. search engines
  const host = origin ? new URL(origin).hostname : ''
  items.google = {
    status: verification.google === 'found' ? 'done' : !origin ? 'blocked' : config.gscToken ? 'partial' : 'todo',
    state: verification.google === 'found' ? 'DNS record found' : config.gscToken ? 'waiting for the DNS record' : 'not set up',
    host,
    token: config.gscToken
  }
  items.bing = {
    status: verification.bing === 'found' ? 'done' : !origin ? 'blocked' : config.bingToken ? 'partial' : 'todo',
    state: verification.bing === 'found' ? 'DNS record found' : config.bingToken ? 'waiting for the DNS record' : 'not set up',
    host,
    token: config.bingToken
  }

  // 9. live check
  const issues = audit
    ? [...audit.site.issues.map(i => ({ ...i, url: 'site' })), ...audit.pages.flatMap(p => p.issues.map(i => ({ ...i, url: p.url })))]
      .filter(i => i.severity === 'error' || i.severity === 'warn')
    : []
  // grouped by what fixes them: a step, or a hand edit
  const groups = []
  for (const i of issues) {
    const step = fixedBy(i)
    const name = step ? `Step ${STEPS.findIndex(s => s.key === step) + 1} · ${STEPS.find(s => s.key === step).title}` : 'By hand'
    let group = groups.find(g => g.name === name)
    if (!group) {
      group = { name, step, errors: 0, warnings: 0, items: [] }
      groups.push(group)
    }
    group[i.severity === 'error' ? 'errors' : 'warnings']++
    group.items.push(`${i.severity === 'error' ? '✗' : '!'} ${i.url === 'site' ? '' : i.url + ': '}${i.message}${step ? '' : i.hint ? ` (${i.hint})` : ''}`)
  }
  groups.sort((a, b) => (a.step ? 0 : 1) - (b.step ? 0 : 1) || b.errors - a.errors)
  items.check = {
    status: !audit ? 'todo' : audit.score >= 85 && !issues.some(i => i.severity === 'error') ? 'done' : 'partial',
    state: audit ? `${audit.score}/100, ${String(audit.at).slice(0, 10)}` : 'not checked yet',
    issues,
    groups: groups.map(g => ({ ...g, items: g.items.slice(0, 12), more: Math.max(0, g.items.length - 12) }))
  }

  const list = STEPS.map((step, i) => ({ ...step, number: i + 1, ...items[step.key] }))
  const done = list.filter(i => i.status === 'done').length
  const next = list.find(i => i.status !== 'done' && i.status !== 'blocked')
  return {
    origin,
    envName: env ? env.name : null,
    items: list,
    done,
    total: list.length,
    percent: Math.round(done / list.length * 100),
    next: next ? next.key : null,
    playwright
  }
}

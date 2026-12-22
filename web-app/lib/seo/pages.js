import fs from 'fs'
import path from 'path'

import { parseHtml } from '#web-app/lib/seo/html.js'
import { appRootOf } from '#web-app/lib/envFile.js'
import { get, run } from '#web-app/db/open.js'

/**
 * Where a project serves pages from, and which of its pages are public.
 * Pages are listed from the HTML files under <appRoot>/static (full documents only:
 * EHTML fragments and templates are skipped), plus the index file served at "/".
 */

const PRIVATE_HINT = /(^|\/)(404|account|admin|super-admin|dashboard|settings|invoice|email|emails|onboarding|templates?|static-templates|partials?|components?|fragments?|lesson-room|test)([-/.]|$)|(sign-?in|log-?in|password|verify|restore|reset|invitation|response|change-|create-|checkout|cart|plan\b)/i

export function appRootFor(project) {
  return appRootOf(project.env_dir) || '.'
}

/** The worker/routes file that calls app({ indexFile, api, ... }) */
export function findAppFile(projectPath, appRoot) {
  for (const rel of [`${appRoot}/worker.js`, `${appRoot}/routes.js`, 'worker.js', 'routes.js']) {
    const file = path.join(projectPath, rel)
    if (fs.existsSync(file) && /indexFile\s*[:,]/.test(fs.readFileSync(file, 'utf8'))) {
      return rel.replace(/^\.\//, '')
    }
  }
  return null
}

/** indexFile path relative to the project, resolved from './web-app/…' or `${STATIC_FOLDER}/…` */
export function findIndexFile(projectPath, appRoot) {
  const rel = findAppFile(projectPath, appRoot)
  if (!rel) return null
  const text = fs.readFileSync(path.join(projectPath, rel), 'utf8')
  const m = text.match(/indexFile\s*:\s*(['"`])([^'"`]+)\1/)
  if (!m) return null
  let value = m[2]
  const vars = [...text.matchAll(/const\s+([A-Z_]+)\s*=\s*(?:path\.join\(([^)]*)\)|(['"`])([^'"`]+)\3)/g)]
  for (const v of vars) {
    const resolved = v[4] || (v[2] || '').split(',').map(s => s.trim().replace(/^['"`]|['"`]$/g, '')).join('/')
    value = value.replace(`\${${v[1]}}`, resolved)
  }
  if (/\$\{/.test(value)) return null
  return path.normalize(value).replace(/^\.\//, '')
}

function htmlFiles(dir, rel = '', out = []) {
  let entries
  try {
    entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) {
      if (!['js', 'css', 'font', 'fonts', 'images', 'node_modules', 'prerendered'].includes(e.name) && !e.name.startsWith('.')) {
        htmlFiles(dir, r, out)
      }
    } else if (e.name.endsWith('.html')) {
      out.push(r)
    }
  }
  return out
}

export function discoverPages(projectPath, appRoot) {
  const staticDir = path.join(projectPath, appRoot, 'static')
  const indexFile = findIndexFile(projectPath, appRoot)
  const pages = []
  for (const rel of htmlFiles(staticDir)) {
    const file = path.join(appRoot, 'static', rel).replace(/^\.\//, '')
    const html = fs.readFileSync(path.join(projectPath, file), 'utf8')
    if (!/<html\b/i.test(html)) {
      continue // fragment / template, not a page
    }
    const parsed = parseHtml(html)
    const isIndex = indexFile && path.normalize(file) === path.normalize(indexFile)
    pages.push({
      url: `/${rel}`,
      file,
      title: parsed.title,
      isIndex: Boolean(isIndex),
      include: !PRIVATE_HINT.test(rel) && !/noindex/i.test(parsed.robots || ''),
      priority: isIndex ? 1 : 0.7
    })
  }
  if (indexFile && fs.existsSync(path.join(projectPath, indexFile))) {
    const index = pages.find(p => p.isIndex)
    pages.unshift({ url: '/', file: indexFile, title: index ? index.title : null, isIndex: true, include: true, priority: 1 })
  }
  return pages.sort((a, b) => Number(b.include) - Number(a.include) || b.priority - a.priority || a.url.localeCompare(b.url))
}

/** Existing sitemap in the project (InstruxMusic keeps one in static/xml/) */
/**
 * Pages for sitemap / llms.txt: one URL per file. When "/" and /html/index-page.html are the
 * same file, the one its canonical link names wins ("/" when there's no canonical).
 */
export function uniquePages(projectPath, pages) {
  const byFile = new Map()
  for (const p of pages.filter(p => p.include)) {
    if (!byFile.has(p.file)) byFile.set(p.file, [])
    byFile.get(p.file).push(p)
  }
  const out = []
  for (const [file, list] of byFile) {
    if (list.length === 1) {
      out.push(list[0])
      continue
    }
    let canonicalPath = null
    try {
      const c = parseHtml(fs.readFileSync(path.join(projectPath, file), 'utf8')).canonical
      canonicalPath = c ? new URL(c, 'https://x').pathname : null
    } catch {}
    out.push(list.find(p => p.url === canonicalPath) || list.find(p => p.url === '/') || list[0])
  }
  return out
}

export function findSitemap(projectPath, appRoot) {
  for (const rel of [`${appRoot}/seo/root/sitemap.xml`, `${appRoot}/static/sitemap.xml`, `${appRoot}/static/xml/sitemap.xml`]) {
    if (fs.existsSync(path.join(projectPath, rel))) {
      const xml = fs.readFileSync(path.join(projectPath, rel), 'utf8')
      return { file: rel.replace(/^\.\//, ''), urls: [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map(m => m[1]) }
    }
  }
  return null
}

/* ─── SEO config per project (SQLite seo.config_json) ─────────── */

export function seoRow(projectId) {
  let row = get('SELECT * FROM seo WHERE project_id = ?', projectId)
  if (!row) {
    run('INSERT INTO seo (project_id) VALUES (?)', projectId)
    row = get('SELECT * FROM seo WHERE project_id = ?', projectId)
  }
  return row
}

export function seoConfig(project) {
  const row = seoRow(project.id)
  const saved = row.config_json ? JSON.parse(row.config_json) : {}
  const appRoot = appRootFor(project)
  // urlOverrides: the address a page is really served at (/html/docs.html → /docs)
  const urlOverrides = saved.urlOverrides || {}
  const discovered = discoverPages(project.path, appRoot)
    .map(p => urlOverrides[p.url] ? { ...p, url: urlOverrides[p.url], fileUrl: p.url } : p)
  // keep the user's choices for known pages, add new ones with defaults
  const savedPages = new Map((saved.pages || []).map(p => [p.url, p]))
  const pages = discovered.map(p => ({ ...p, ...(savedPages.has(p.url) ? { include: savedPages.get(p.url).include, priority: savedPages.get(p.url).priority, changefreq: savedPages.get(p.url).changefreq || '', keyword: savedPages.get(p.url).keyword } : {}) }))
  return {
    envId: saved.envId || row.env_id || null,
    siteName: saved.siteName || siteNameFromTitle(discovered) || project.name,
    summary: saved.summary || '',
    disallow: saved.disallow || ['/api/'],
    aiTraining: saved.aiTraining || 'allow',
    aiAnswer: saved.aiAnswer || 'allow',
    botOverrides: saved.botOverrides || {},
    llms: saved.llms ?? true,
    snapshotForGoogle: saved.snapshotForGoogle ?? false,
    gscToken: saved.gscToken || '',
    bingToken: saved.bingToken || '',
    autoIndexNow: saved.autoIndexNow ?? true,
    indexnowLastCommit: saved.indexnowLastCommit || null,
    urlOverrides,
    indexnowKey: row.indexnow_key || null,
    appRoot,
    pages
  }
}

/** "MuSemantiQ — sheet music, written with words" → "MuSemantiQ": the home page title's first part */
function siteNameFromTitle(pages) {
  const home = pages.find(p => p.url === '/')
  const title = home && home.title ? home.title.split(/\s+[—–|·:-]\s+/)[0].trim() : ''
  return title.length >= 2 && title.length <= 40 ? title : ''
}

export function saveSeoConfig(projectId, config) {
  seoRow(projectId)
  const { appRoot, indexnowKey, ...rest } = config
  const FREQ = ['always', 'hourly', 'daily', 'weekly', 'monthly', 'yearly', 'never']
  rest.pages = (rest.pages || []).map(p => ({ url: p.url, include: Boolean(p.include), priority: Math.min(1, Math.max(0, Number(p.priority) || 0.5)), changefreq: FREQ.includes(p.changefreq) ? p.changefreq : '', keyword: p.keyword || '' }))
  run('UPDATE seo SET config_json = ?, env_id = ? WHERE project_id = ?', JSON.stringify(rest), rest.envId || null, projectId)
}

/** Changes a few stored settings, leaving the defaults nobody set as defaults */
export function updateSeoConfig(projectId, patch) {
  const row = seoRow(projectId)
  const saved = row.config_json ? JSON.parse(row.config_json) : {}
  run('UPDATE seo SET config_json = ? WHERE project_id = ?', JSON.stringify({ ...saved, ...patch }), projectId)
}

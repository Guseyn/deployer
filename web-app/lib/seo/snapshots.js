import fs from 'fs'
import path from 'path'

import { git } from '#web-app/lib/exec.js'
import { uniquePages } from '#web-app/lib/seo/pages.js'

/*
  What the prerender script found on the live site, from
  <appRoot>/seo/prerendered/manifest.json: one entry per address.

    { "/docs/language/octaves": { snapshot, words, title, description, summary, hash, lastmod, file, found: true },
      "/docs": { alias: "/docs/getting-started/what-it-is" } }

  An alias is an address whose own script moves to another one (or whose
  canonical names another one): it's not a page of its own, so it's left out of
  the sitemap. A page with `found` wasn't in the page list: the script got to it
  by following links, and `file` is the listed page that serves it (docs.html
  serves every /docs/... page), when there is one.
*/

export function manifestPath(appRoot) {
  return `${appRoot}/seo/prerendered/manifest.json`
}

export function parseManifest(text) {
  let raw = {}
  try {
    raw = JSON.parse(text) || {}
  } catch {
    raw = {}
  }
  const pages = {}
  const aliases = {}
  for (const [url, entry] of Object.entries(raw)) {
    if (!entry || typeof entry !== 'object') continue
    if (entry.alias) aliases[url] = entry.alias
    else pages[url] = entry
  }
  return { pages, aliases }
}

export function readManifest(projectPath, appRoot) {
  try {
    return parseManifest(fs.readFileSync(path.join(projectPath, manifestPath(appRoot)), 'utf8'))
  } catch {
    return { pages: {}, aliases: {} }
  }
}

/** Listed pages that serve more than one address: aliases, or the file found pages are served from */
export function shellPages(projectPath, config, manifest = readManifest(projectPath, config.appRoot)) {
  const out = new Map()
  for (const page of uniquePages(projectPath, config.pages)) {
    const served = Object.values(manifest.pages).filter(p => p.found && p.file === page.file).length
    if (manifest.aliases[page.url] || served) {
      out.set(page.url, { alias: manifest.aliases[page.url] || null, served })
    }
  }
  return out
}

/**
 * Every page of the site, for the sitemap, llms.txt and IndexNow: the listed
 * pages that aren't aliases, then the ones the prerender script found.
 */
export function sitePages(projectPath, config, manifest = readManifest(projectPath, config.appRoot)) {
  const listed = uniquePages(projectPath, config.pages).filter(p => !manifest.aliases[p.url])
  const seen = new Set(listed.map(p => p.url))
  const found = Object.entries(manifest.pages)
    .filter(([url, p]) => p.found && !seen.has(url))
    .map(([url, p]) => ({ url, found: true, file: p.file || null, title: p.title || '', description: p.summary || p.description || '', lastmod: p.lastmod || null, priority: 0.5 }))
  return [...listed, ...found]
}

/** Found pages whose content changed (or that are new) since a commit, from the manifest at that commit */
export async function changedFoundUrls(projectPath, appRoot, since) {
  const rel = manifestPath(appRoot)
  const before = parseManifest(await git(projectPath, 'show', `${since}:${rel}`) || '{}').pages
  const now = readManifest(projectPath, appRoot).pages
  return Object.entries(now)
    .filter(([url, p]) => p.found && (!before[url] || before[url].hash !== p.hash))
    .map(([url]) => url)
}

/** The addresses to send to IndexNow: every page, or since a commit the ones that changed */
export async function urlsToSubmit(projectPath, config, origin, since = null) {
  const pages = sitePages(projectPath, config)
  if (!since) return pages.map(p => origin + p.url)
  const changed = await git(projectPath, 'diff', '--name-only', '--relative', `${since}..HEAD`)
  if (changed === null) return null
  const files = new Set(changed.split('\n'))
  const urls = new Set(pages.filter(p => !p.found && files.has(p.file)).map(p => p.url))
  for (const url of await changedFoundUrls(projectPath, config.appRoot, since)) urls.add(url)
  return [...urls].map(url => origin + url)
}

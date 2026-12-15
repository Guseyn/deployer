import { all, run, now, getSetting } from '#web-app/db/open.js'

/**
 * Keyword ideas from search autocomplete: what people actually type after a seed.
 * The suggest endpoints are unofficial (they can change or rate-limit), so results are cached
 * for 7 days, requests are spaced out, and this can be turned off in Settings.
 */

const QUESTIONS = ['how', 'what', 'why', 'best', 'vs', 'for', 'without', 'free', 'cheap', 'online']
const LETTERS = 'abcdefghijklmnopqrstuvwxyz'.split('')
const SOURCES = {
  google: (q, hl) => `https://suggestqueries.google.com/complete/search?client=firefox&hl=${hl}&q=${encodeURIComponent(q)}`,
  bing: (q, hl) => `https://api.bing.com/osjson.aspx?market=${hl === 'en' ? 'en-US' : hl}&query=${encodeURIComponent(q)}`
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

async function suggest(source, q, hl) {
  try {
    const res = await fetch(SOURCES[source](q, hl), { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) })
    if (!res.ok) return []
    const data = JSON.parse(new TextDecoder('utf-8').decode(await res.arrayBuffer()))
    return Array.isArray(data[1]) ? data[1].map(String) : []
  } catch {
    return []
  }
}

export function autocompleteEnabled() {
  return getSetting('autocomplete_enabled') !== 'off'
}

/**
 * depth 'quick': the seed + question words. 'deep': also seed + a..z (about 40 requests per source).
 * Returns [{ idea, sources: [...], question: bool }]
 */
export async function ideas(projectId, seed, { depth = 'quick', hl = 'en', log = () => {} } = {}) {
  seed = seed.trim().toLowerCase()
  const cached = all('SELECT idea, source FROM keyword_ideas WHERE project_id = ? AND seed = ? AND fetched_at > ?', projectId, `${seed}|${depth}`, new Date(Date.now() - 7 * 86400000).toISOString())
  let rows = cached
  if (cached.length === 0) {
    if (!autocompleteEnabled()) {
      throw Object.assign(new Error('Autocomplete ideas are turned off in Settings'), { status: 400 })
    }
    const queries = [seed, ...QUESTIONS.map(q => q === 'vs' || q === 'for' || q === 'without' ? `${seed} ${q}` : `${q} ${seed}`)]
    if (depth === 'deep') queries.push(...LETTERS.map(l => `${seed} ${l}`))
    rows = []
    for (const source of Object.keys(SOURCES)) {
      log(`${source}: ${queries.length} lookups`)
      for (const q of queries) {
        for (const idea of await suggest(source, q, hl)) {
          rows.push({ idea: idea.toLowerCase(), source })
        }
        await sleep(150)
      }
    }
    const at = now()
    run('DELETE FROM keyword_ideas WHERE project_id = ? AND seed = ?', projectId, `${seed}|${depth}`)
    for (const r of rows) {
      run('INSERT OR IGNORE INTO keyword_ideas (project_id, seed, idea, source, fetched_at) VALUES (?, ?, ?, ?, ?)', projectId, `${seed}|${depth}`, r.idea, r.source, at)
    }
  }
  const map = new Map()
  for (const r of rows) {
    if (r.idea === seed) continue
    if (!map.has(r.idea)) map.set(r.idea, new Set())
    map.get(r.idea).add(r.source)
  }
  return [...map.entries()]
    .map(([idea, sources]) => ({ idea, sources: [...sources], question: /^(how|what|why|when|where|which|who|can|does|is|are|should)\b/.test(idea) }))
    // found by both engines first: those are the most common searches
    .sort((a, b) => b.sources.length - a.sources.length || a.idea.length - b.idea.length)
}

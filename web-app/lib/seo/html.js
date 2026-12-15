/**
 * Reads an HTML document the way a crawler that doesn't run JavaScript sees it.
 * Regex-based on purpose: no dependencies, and it only needs the head tags and plain text.
 */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', copy: '©', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' }

export function decode(text) {
  return String(text || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m)
}

export function attrs(tag) {
  const out = {}
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g
  const inner = tag.replace(/^<\/?[^\s>]+/, '').replace(/\/?>$/, '')
  let m
  while ((m = re.exec(inner))) {
    out[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '')
  }
  return out
}

const squash = (s) => decode(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()

/** Text a crawler reads: no scripts, styles, templates (EHTML fills those in the browser) or comments */
export function visibleText(html) {
  const body = (html.match(/<body[^>]*>([\s\S]*)<\/body>/i) || [null, html])[1]
  return squash(body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|template|svg|noscript)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|p|div|li|h[1-6]|tr|section|article)\b/gi, ' $&'))
}

export function wordCount(text) {
  return text ? text.split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length : 0
}

export function parseHtml(html) {
  const head = (html.match(/<head[^>]*>([\s\S]*?)<\/head>/i) || [null, ''])[1]
  const noTemplates = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(template|script|style)\b[\s\S]*?<\/\1>/gi, (m, tag) => tag.toLowerCase() === 'script' && /application\/ld\+json/i.test(m) ? m : ' ')
  const metas = {}
  for (const tag of head.match(/<meta\b[^>]*>/gi) || []) {
    const a = attrs(tag)
    const key = (a.name || a.property || a['http-equiv'] || '').toLowerCase()
    if (key && a.content !== undefined) {
      metas[key] = a.content.replace(/\s+/g, ' ').trim()
    }
  }
  const links = []
  for (const m of noTemplates.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const a = attrs(`<a ${m[1]}>`)
    if (a.href) links.push({ href: a.href, text: squash(m[2]), rel: a.rel || '' })
  }
  const canonicalTag = (head.match(/<link\b[^>]*rel=["']?canonical["']?[^>]*>/i) || [null])[0]
  const jsonLd = [...html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map(m => {
    try {
      const data = JSON.parse(m[1])
      const items = Array.isArray(data) ? data : data['@graph'] || [data]
      return { valid: true, types: items.map(i => i['@type']).flat().filter(Boolean), data }
    } catch (error) {
      return { valid: false, error: error.message, raw: m[1].slice(0, 300) }
    }
  })
  const text = visibleText(html)
  return {
    lang: (html.match(/<html\b[^>]*\blang=["']?([^"'\s>]+)/i) || [])[1] || null,
    title: squash((head.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [null, ''])[1]) || null,
    description: metas.description || null,
    robots: metas.robots || null,
    metas,
    canonical: canonicalTag ? attrs(canonicalTag).href : null,
    jsonLd,
    h1: [...noTemplates.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map(m => squash(m[1])),
    h2: [...noTemplates.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)].map(m => squash(m[1])),
    images: (noTemplates.match(/<img\b[^>]*>/gi) || []).map(t => attrs(t)).map(a => ({ src: a.src || '', alt: a.alt })),
    links,
    text,
    words: wordCount(text),
    templates: (html.match(/<template\b/gi) || []).length,
    ehtmlRendered: /<e-json\b|is=["']e-(json|for-each|if|html|reusable)|<e-for-each\b|<e-html\b/i.test(html)
  }
}

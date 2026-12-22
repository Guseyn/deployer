import { attrs, parseHtml } from '#web-app/lib/seo/html.js'

/**
 * Reads and rewrites the SEO tags in a page's static <head>, so crawlers get them without JavaScript.
 * Only the tags below are touched; everything else in the file stays byte-for-byte the same.
 * JSON-LD written here is the block marked data-seo="deployer"; other JSON-LD blocks are left alone.
 */

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const FIELDS = {
  description: { find: /<meta\b[^>]*\bname=["']description["'][^>]*>/i, tag: v => `<meta name="description" content="${esc(v)}">` },
  canonical: { find: /<link\b[^>]*\brel=["']canonical["'][^>]*>/i, tag: v => `<link rel="canonical" href="${esc(v)}">` },
  robots: { find: /<meta\b[^>]*\bname=["']robots["'][^>]*>/i, tag: v => `<meta name="robots" content="${esc(v)}">` },
  ogTitle: { find: /<meta\b[^>]*\bproperty=["']og:title["'][^>]*>/i, tag: v => `<meta property="og:title" content="${esc(v)}">` },
  ogDescription: { find: /<meta\b[^>]*\bproperty=["']og:description["'][^>]*>/i, tag: v => `<meta property="og:description" content="${esc(v)}">` },
  ogImage: { find: /<meta\b[^>]*\bproperty=["']og:image["'][^>]*>/i, tag: v => `<meta property="og:image" content="${esc(v)}">` },
  ogUrl: { find: /<meta\b[^>]*\bproperty=["']og:url["'][^>]*>/i, tag: v => `<meta property="og:url" content="${esc(v)}">` },
  ogType: { find: /<meta\b[^>]*\bproperty=["']og:type["'][^>]*>/i, tag: v => `<meta property="og:type" content="${esc(v)}">` },
  twitterCard: { find: /<meta\b[^>]*\bname=["']twitter:card["'][^>]*>/i, tag: v => `<meta name="twitter:card" content="${esc(v)}">` },
  gscVerification: { find: /<meta\b[^>]*\bname=["']google-site-verification["'][^>]*>/i, tag: v => `<meta name="google-site-verification" content="${esc(v)}">` },
  bingVerification: { find: /<meta\b[^>]*\bname=["']msvalidate\.01["'][^>]*>/i, tag: v => `<meta name="msvalidate.01" content="${esc(v)}">` }
}

// stands in for a removed tag until its line is dropped
const REMOVED = '\u0000deployer-removed\u0000'

const JSONLD_BLOCK = /[ \t]*<script\b[^>]*type=["']application\/ld\+json["'][^>]*data-seo=["']deployer["'][^>]*>[\s\S]*?<\/script>\n?|[ \t]*<script\b[^>]*data-seo=["']deployer["'][^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>\n?/i

export function readHead(html) {
  const p = parseHtml(html)
  const value = (key) => {
    const m = html.match(FIELDS[key].find)
    if (!m) return ''
    const a = attrs(m[0])
    return (a.content ?? a.href ?? '').replace(/\s+/g, ' ').trim()
  }
  const managed = html.match(JSONLD_BLOCK)
  return {
    lang: p.lang || '',
    title: p.title || '',
    ...Object.fromEntries(Object.keys(FIELDS).map(k => [k, value(k)])),
    jsonLd: managed ? managed[0].replace(/^[\s\S]*?>/, '').replace(/<\/script>\s*$/, '').trim() : '',
    otherJsonLd: p.jsonLd.length - (managed ? 1 : 0)
  }
}

/** Returns the new HTML; values that are empty strings remove their tag */
export function writeHead(html, values) {
  // only fields whose value really changes are rewritten, so untouched tags keep their formatting
  const current = readHead(html)
  values = Object.fromEntries(Object.entries(values).filter(([k, v]) => v !== undefined && k in current && String(v).trim() !== String(current[k]).trim()))
  const headMatch = html.match(/<head\b[^>]*>[\s\S]*?<\/head>/i)
  if (!headMatch) {
    throw new Error('No <head> in this file')
  }
  let head = headMatch[0]
  const indent = (head.match(/\n([ \t]+)</) || [null, '  '])[1]
  // new tags go after <meta charset>/<title>/viewport, before stylesheets and scripts
  const insert = (tag) => {
    const anchors = [/<meta\b[^>]*name=["']viewport["'][^>]*>/i, /<\/title>/i, /<meta\b[^>]*charset[^>]*>/i]
    for (const a of anchors) {
      const m = head.match(a)
      if (m) {
        const at = m.index + m[0].length
        head = head.slice(0, at) + `\n${indent}${tag}` + head.slice(at)
        return
      }
    }
    head = head.replace(/<head\b[^>]*>/i, (h) => `${h}\n${indent}${tag}`)
  }
  if (values.title !== undefined) {
    if (/<title\b[^>]*>[\s\S]*?<\/title>/i.test(head)) {
      head = head.replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, values.title ? `<title>${esc(values.title)}</title>` : REMOVED)
    } else if (values.title) {
      insert(`<title>${esc(values.title)}</title>`)
    }
  }
  // inserted in reverse so the final order reads naturally
  for (const key of Object.keys(FIELDS).reverse()) {
    if (values[key] === undefined) continue
    const v = String(values[key]).trim()
    if (FIELDS[key].find.test(head)) {
      head = head.replace(FIELDS[key].find, v ? FIELDS[key].tag(v) : REMOVED)
    } else if (v) {
      insert(FIELDS[key].tag(v))
    }
  }
  // a removed tag takes its line with it; blank lines that were already there stay
  head = head.replace(new RegExp(`\\n[ \\t]*${REMOVED}[ \\t]*(?=\\n)`, 'g'), '').replaceAll(REMOVED, '')
  if (values.jsonLd !== undefined) {
    const text = String(values.jsonLd).trim()
    if (text) {
      JSON.parse(text) // throws on invalid JSON before anything is written
    }
    const block = text ? `${indent}<script type="application/ld+json" data-seo="deployer">\n${text.split('\n').map(l => indent + '  ' + l).join('\n')}\n${indent}</script>\n` : ''
    if (JSONLD_BLOCK.test(head)) {
      head = head.replace(JSONLD_BLOCK, block)
    } else if (block) {
      head = head.replace(/([ \t]*)<\/head>/i, `${block}$1</head>`)
    }
  }
  let out = html.replace(headMatch[0], head)
  if (values.lang !== undefined && values.lang) {
    out = /<html\b[^>]*\blang=/i.test(out)
      ? out.replace(/(<html\b[^>]*\blang=)(["']?)[^"'\s>]*\2/i, `$1"${esc(values.lang)}"`)
      : out.replace(/<html\b/i, `<html lang="${esc(values.lang)}"`)
  }
  return out
}

/** Starting points for the JSON-LD editor */
export function jsonLdTemplates({ siteName, origin, title, description, url, logo }) {
  const pageUrl = origin + (url === '/' ? '/' : url)
  return {
    Organization: { '@context': 'https://schema.org', '@type': 'Organization', name: siteName, url: origin, logo: logo || `${origin}/images/logo.png`, sameAs: [] },
    WebSite: { '@context': 'https://schema.org', '@type': 'WebSite', name: siteName, url: origin },
    SoftwareApplication: { '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: siteName, url: origin, applicationCategory: 'BusinessApplication', operatingSystem: 'Web', description: description || '', offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' } },
    Article: { '@context': 'https://schema.org', '@type': 'Article', headline: title || '', description: description || '', url: pageUrl, datePublished: new Date().toISOString().slice(0, 10), author: { '@type': 'Person', name: '' }, publisher: { '@type': 'Organization', name: siteName } },
    FAQPage: { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: [{ '@type': 'Question', name: 'Question?', acceptedAnswer: { '@type': 'Answer', text: 'Answer.' } }] },
    BreadcrumbList: { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: siteName, item: origin }, { '@type': 'ListItem', position: 2, name: title || '', item: pageUrl }] }
  }
}

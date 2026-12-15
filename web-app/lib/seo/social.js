import fs from 'fs'
import path from 'path'

// Social previews (Facebook, LinkedIn, X, Slack, iMessage...) come from Open Graph tags in the
// static <head>: og:title, og:description, og:image, og:url, plus twitter:card for X.
// This checks the og:image the way those sites will: absolute https URL, size and weight.

/** Width and height from the first bytes of a PNG, JPEG, GIF or WebP file */
export function imageSize(buf) {
  if (buf.length >= 24 && buf.toString('ascii', 1, 4) === 'PNG') {
    return { type: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  }
  if (buf.length >= 10 && buf.toString('ascii', 0, 3) === 'GIF') {
    return { type: 'gif', width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }
  }
  if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16)
    if (chunk === 'VP8X') return { type: 'webp', width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) }
    if (chunk === 'VP8 ') return { type: 'webp', width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
    if (chunk === 'VP8L') {
      const b = buf.readUInt32LE(21)
      return { type: 'webp', width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) }
    }
  }
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue }
      const marker = buf[i + 1]
      const len = buf.readUInt16BE(i + 2)
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { type: 'jpeg', height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
      }
      i += 2 + len
    }
    return { type: 'jpeg', width: null, height: null }
  }
  if (/^\s*<svg|<\?xml/.test(buf.toString('utf8', 0, 100))) {
    return { type: 'svg', width: null, height: null }
  }
  return { type: 'unknown', width: null, height: null }
}

/**
 * Checks og:image. Local images (same site) are read from the project's static folder,
 * so this works before deploying; other URLs are fetched.
 */
export async function checkOgImage({ projectPath, appRoot, origin, imageUrl }) {
  const issues = []
  const fix = []
  if (!imageUrl) {
    return {
      ok: false,
      issues: ['No og:image: links to this page show without a picture on Facebook, LinkedIn, X and in chats'],
      fix: ['Add a 1200×630 PNG or JPEG (under 5 MB) to static/images/ and set og:image to its absolute https URL']
    }
  }
  let url
  try {
    url = new URL(imageUrl, origin || 'https://example.com')
  } catch {
    return { ok: false, issues: [`og:image is not a URL: ${imageUrl}`], fix: ['Use an absolute https URL'] }
  }
  if (!/^https?:\/\//.test(imageUrl)) {
    issues.push('og:image is a relative path: most sites ignore it')
    fix.push(`Use the full URL: ${url.href}`)
  } else if (url.protocol !== 'https:') {
    issues.push('og:image uses http: some sites refuse it')
    fix.push('Use https')
  }

  let buf = null
  let bytes = null
  let source = null
  const sameSite = origin && url.origin === new URL(origin).origin
  if (sameSite || !/^https?:\/\//.test(imageUrl)) {
    const file = path.join(projectPath, appRoot, 'static', decodeURIComponent(url.pathname))
    if (fs.existsSync(file)) {
      buf = fs.readFileSync(file)
      bytes = buf.length
      source = path.relative(projectPath, file)
    } else {
      issues.push(`The image isn't in the project: ${path.relative(projectPath, file)}`)
    }
  } else {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) })
      if (!res.ok) {
        issues.push(`The image URL answers ${res.status}`)
      } else {
        buf = Buffer.from(await res.arrayBuffer())
        bytes = Number(res.headers.get('content-length')) || buf.length
        source = url.href
      }
    } catch (error) {
      issues.push(`Couldn't load the image: ${error.cause?.code || error.message}`)
    }
  }

  let size = null
  if (buf) {
    size = imageSize(buf)
    if (size.type === 'svg') {
      issues.push('SVG images are not shown by Facebook, LinkedIn or X')
      fix.push('Export it as a 1200×630 PNG or JPEG')
    } else if (size.width && size.height) {
      if (size.width < 600 || size.height < 315) {
        issues.push(`Too small (${size.width}×${size.height}): shown as a small thumbnail, or not at all`)
        fix.push('Use at least 1200×630')
      } else if (Math.abs(size.width / size.height - 1.91) > 0.25) {
        issues.push(`Aspect ratio ${size.width}×${size.height} gets cropped (the cards are 1.91:1)`)
        fix.push('Use 1200×630, with the important part in the middle')
      }
    }
    if (bytes > 5 * 1024 * 1024) {
      issues.push(`${(bytes / 1024 / 1024).toFixed(1)} MB: X and some chats skip images over 5 MB`)
      fix.push('Compress it (JPEG quality 80 is usually plenty)')
    }
  }
  return { ok: issues.length === 0, url: url.href, source, bytes, size, issues, fix }
}

/** Checks of the social tags of one page (what's missing and what it means) */
export function socialChecks(head) {
  const items = []
  const add = (ok, label, why) => items.push({ ok, label, why })
  add(Boolean(head.ogTitle || head.title), 'og:title', head.ogTitle ? head.ogTitle : head.title ? `missing; sites fall back to <title> "${head.title}"` : 'missing: previews have no title')
  add(Boolean(head.ogDescription || head.description), 'og:description', head.ogDescription ? `${head.ogDescription.length} characters` : 'missing: previews show no text (or random page text)')
  add(Boolean(head.ogUrl || head.canonical), 'og:url', head.ogUrl || (head.canonical ? 'missing; the canonical URL is used' : 'missing: shares of the same page can be counted separately'))
  add(Boolean(head.ogImage), 'og:image', head.ogImage || 'missing: no picture in previews')
  add(head.twitterCard === 'summary_large_image', 'twitter:card', head.twitterCard ? `${head.twitterCard}${head.twitterCard !== 'summary_large_image' ? ' (summary_large_image shows the big picture)' : ''}` : 'missing: X shows a small card')
  add(Boolean(head.ogType), 'og:type', head.ogType || 'missing: "website" is assumed')
  return items
}

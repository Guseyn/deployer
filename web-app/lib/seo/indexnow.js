import crypto from 'crypto'

/**
 * IndexNow: tells Bing, Yandex, Seznam, Naver and Yep that URLs changed (Google doesn't take part).
 * The key file must be served at https://<host>/<key>.txt (seoRoutes.js does it from seo/root/).
 */

export function newKey() {
  return crypto.randomBytes(16).toString('hex')
}

export async function submit({ host, key, urls }) {
  if (urls.length === 0) {
    return { status: 0, message: 'Nothing to submit' }
  }
  const res = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host, key, keyLocation: `https://${host}/${key}.txt`, urlList: urls.slice(0, 10000) }),
    signal: AbortSignal.timeout(20000)
  })
  const messages = {
    200: 'Accepted',
    202: 'Accepted; the key is being validated',
    400: 'Bad request',
    403: 'Key not valid: deploy the key file first',
    422: 'URLs don\'t belong to the host, or the key doesn\'t match',
    429: 'Too many requests: try later'
  }
  return { status: res.status, message: messages[res.status] || (await res.text()).slice(0, 200) }
}

/** Changed page files between two commits → page URLs */
export function changedUrls(changedFiles, pages, origin) {
  const files = new Set(changedFiles)
  return pages.filter(p => p.include && files.has(p.file)).map(p => origin + p.url)
}

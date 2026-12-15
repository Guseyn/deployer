import body from '#nodes/body.js'

// The deployer runs shell commands, SSH and cloud API calls on your behalf,
// so every mutating request must come from its own pages:
//   1. the server only listens on 127.0.0.1 (env/local.json)
//   2. non-GET requests must carry `x-deployer: 1` (a custom header forces a CORS preflight,
//      which nodes rejects for other origins), and
//   3. if the browser sends Origin, it must be the deployer's own origin.
const ALLOWED_ORIGIN_HOSTS = new Set(['127.0.0.1', 'localhost'])

export function isTrustedRequest(headers, config) {
  const method = headers[':method']
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true
  }
  if (headers['x-deployer'] !== '1') {
    return false
  }
  const origin = headers.origin
  if (origin) {
    try {
      const url = new URL(origin)
      if (!ALLOWED_ORIGIN_HOSTS.has(url.hostname) || Number(url.port) !== Number(config.port)) {
        return false
      }
    } catch {
      return false
    }
  }
  return true
}

export function json(stream, status, payload) {
  if (stream.destroyed || stream.closed) {
    return
  }
  stream.respond({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ':status': status
  })
  stream.end(JSON.stringify(payload ?? null))
}

export async function readJson(stream, maxSizeMb = 5) {
  const buffer = await body(stream, { maxSize: maxSizeMb })
  if (buffer.length === 0) {
    return {}
  }
  return JSON.parse(buffer.toString('utf-8'))
}

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message)
    this.status = status
    this.details = details
  }
}

/**
 * Wraps an endpoint handler: checks the request is trusted, parses JSON body
 * for non-GET requests, and turns thrown errors into JSON responses.
 *
 * handler({ stream, headers, params, queries, config, deps, body }) → value | undefined
 * If the handler returns a value, it's sent as 200 JSON.
 * If it returns undefined, it has responded by itself (e.g. SSE).
 */
export function handler(fn) {
  return async (context) => {
    const { stream, headers, config } = context
    try {
      if (!isTrustedRequest(headers, config)) {
        throw new HttpError(403, 'Request refused: the deployer only accepts requests from its own pages.')
      }
      let requestBody = {}
      const method = headers[':method']
      if (method !== 'GET' && method !== 'HEAD') {
        try {
          requestBody = await readJson(stream)
        } catch {
          throw new HttpError(400, 'Request body must be JSON.')
        }
      }
      // nodes passes params and query values as they appear in the URL
      const decodeAll = (obj) => Object.fromEntries(Object.entries(obj || {}).map(([k, v]) => {
        try {
          return [k, typeof v === 'string' ? decodeURIComponent(v.replace(/\+/g, ' ')) : v]
        } catch {
          return [k, v]
        }
      }))
      const result = await fn({ ...context, params: decodeAll(context.params), queries: decodeAll(context.queries), body: requestBody })
      if (result !== undefined) {
        json(stream, 200, result)
      }
    } catch (error) {
      const status = error.status || 500
      if (status === 500) {
        console.error('[ERR]', error)
      }
      json(stream, status, { error: error.message, details: error.details })
    }
  }
}

export function required(obj, ...keys) {
  for (const key of keys) {
    if (obj[key] === undefined || obj[key] === null || obj[key] === '') {
      throw new HttpError(400, `"${key}" is required.`)
    }
  }
}

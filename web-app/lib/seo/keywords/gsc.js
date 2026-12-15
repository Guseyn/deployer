import http from 'http'
import crypto from 'crypto'

import { getSetting, setSetting, run } from '#web-app/db/open.js'

/**
 * Google Search Console (official API, free): the site's real queries with clicks, impressions,
 * CTR and average position. OAuth with a "Desktop app" client: Google sends the code to a plain
 * http loopback address, so a one-off listener on 127.0.0.1:<random port> receives it (with PKCE).
 */

const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly'
let pending = null // one connect flow at a time

function credentials() {
  const clientId = getSetting('gsc_client_id')
  const clientSecret = getSetting('gsc_client_secret')
  if (!clientId || !clientSecret) {
    throw Object.assign(new Error('Add the Google OAuth client ID and secret in Settings first.'), { status: 400 })
  }
  return { clientId, clientSecret }
}

/** Returns the URL to open; the listener stores the refresh token when Google redirects back */
export async function startConnect() {
  const { clientId, clientSecret } = credentials()
  if (pending) {
    pending.close()
  }
  const state = crypto.randomBytes(16).toString('hex')
  const verifier = crypto.randomBytes(48).toString('base64url')
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname !== '/') {
      res.writeHead(404).end()
      return
    }
    const page = (title, text) => `<!DOCTYPE html><meta charset="utf-8"><title>${title}</title><body style="font-family:system-ui;padding:3rem"><h2>${title}</h2><p>${text}</p></body>`
    if (url.searchParams.get('state') !== state) {
      res.writeHead(400, { 'content-type': 'text/html' }).end(page('Wrong state', 'Start again from the deployer.'))
      return
    }
    if (url.searchParams.get('error')) {
      res.writeHead(400, { 'content-type': 'text/html' }).end(page('Not connected', `Google said: ${url.searchParams.get('error').replace(/[<>&]/g, '')}`))
      close()
      return
    }
    try {
      const tokens = await tokenRequest({
        grant_type: 'authorization_code',
        code: url.searchParams.get('code'),
        redirect_uri: redirectUri,
        client_id: clientId,
        client_secret: clientSecret,
        code_verifier: verifier
      })
      if (!tokens.refresh_token) {
        throw new Error('Google returned no refresh token (remove the deployer\'s access at myaccount.google.com/permissions and connect again)')
      }
      setSetting('gsc_refresh_token', tokens.refresh_token)
      res.writeHead(200, { 'content-type': 'text/html' }).end(page('Search Console connected', 'You can close this tab and go back to the deployer.'))
    } catch (error) {
      res.writeHead(500, { 'content-type': 'text/html' }).end(page('Not connected', String(error.message).replace(/[<>&]/g, '')))
    }
    close()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const redirectUri = `http://127.0.0.1:${server.address().port}`
  const timer = setTimeout(() => close(), 10 * 60 * 1000)
  function close() {
    clearTimeout(timer)
    server.close()
    if (pending && pending.server === server) pending = null
  }
  pending = { server, close }
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256'
  })
  return { url: `https://accounts.google.com/o/oauth2/v2/auth?${params}` }
}

async function tokenRequest(body) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(20000)
  })
  const data = await res.json()
  if (!res.ok) {
    throw new Error(data.error_description || data.error || `HTTP ${res.status}`)
  }
  return data
}

let cachedToken = null
async function accessToken() {
  if (cachedToken && cachedToken.expires > Date.now() + 60000) {
    return cachedToken.token
  }
  const refreshToken = getSetting('gsc_refresh_token')
  if (!refreshToken) {
    throw Object.assign(new Error('Search Console is not connected'), { status: 400 })
  }
  const { clientId, clientSecret } = credentials()
  const data = await tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret })
  cachedToken = { token: data.access_token, expires: Date.now() + data.expires_in * 1000 }
  return cachedToken.token
}

async function api(method, pathname, body) {
  const res = await fetch(`https://www.googleapis.com/webmasters/v3${pathname}`, {
    method,
    headers: { authorization: `Bearer ${await accessToken()}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000)
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(`Search Console: ${data.error ? data.error.message : `HTTP ${res.status}`}`)
  }
  return data
}

export function isConnected() {
  return Boolean(getSetting('gsc_refresh_token') && getSetting('gsc_client_id'))
}

/** The Search Console property for a domain: the domain property, else the https URL-prefix one */
export async function propertyFor(domain) {
  const { siteEntry = [] } = await api('GET', '/sites')
  const bare = domain.replace(/^www\./, '')
  const candidates = [`sc-domain:${bare}`, `https://${domain}/`, `https://www.${bare}/`, `https://${bare}/`]
  const found = candidates.map(c => siteEntry.find(s => s.siteUrl === c && s.permissionLevel !== 'siteUnverifiedUser')).find(Boolean)
  return { property: found ? found.siteUrl : null, available: siteEntry.map(s => s.siteUrl) }
}

/** Rows by date × query × page (Search Console keeps 16 months; data lags 2-3 days) */
export async function queryRows(property, startDate, endDate) {
  const rows = []
  for (let startRow = 0; startRow < 100000; startRow += 25000) {
    const data = await api('POST', `/sites/${encodeURIComponent(property)}/searchAnalytics/query`, {
      startDate,
      endDate,
      dimensions: ['date', 'query', 'page'],
      rowLimit: 25000,
      startRow,
      dataState: 'all'
    })
    const batch = data.rows || []
    for (const r of batch) {
      rows.push({ date: r.keys[0], query: r.keys[1], page: r.keys[2], clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position })
    }
    if (batch.length < 25000) break
  }
  return rows
}

/**
 * Pulls the last `days` of Search Console rows (date × query × page) into keyword_stats.
 * Run on demand from the SEO page (Keywords → "Sync Search Console").
 */
export async function syncGoogle(projectId, domain, { days = 90, log = () => {} } = {}) {
  const { property, available } = await propertyFor(domain)
  if (!property) {
    throw new Error(`No Search Console property for ${domain} in this Google account (found: ${available.join(', ') || 'none'})`)
  }
  const end = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
  const start = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10)
  log(`Search Console ${property}: ${start} … ${end}`)
  const rows = await queryRows(property, start, end)
  run("DELETE FROM keyword_stats WHERE project_id = ? AND engine = 'google' AND date >= ?", projectId, start)
  for (const r of rows) {
    run(
      `INSERT OR REPLACE INTO keyword_stats (date, project_id, engine, query, page, clicks, impressions, ctr, position)
       VALUES (?, ?, 'google', ?, ?, ?, ?, ?, ?)`,
      r.date, projectId, r.query.toLowerCase(), r.page, r.clicks, r.impressions, r.ctr, r.position
    )
  }
  log(`✓ ${rows.length} rows`)
  return { property, rows: rows.length }
}

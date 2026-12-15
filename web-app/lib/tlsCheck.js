import tls from 'tls'

/**
 * Connects to https://<domain> and reads its certificate (without trusting it first),
 * so we can tell: no HTTPS yet / temporary self-signed / Let's Encrypt staging / trusted.
 */
export function checkCertificate(domain, { port = 443, timeoutMs = 6000 } = {}) {
  return new Promise((resolve) => {
    let settled = false
    const done = (result) => {
      if (!settled) {
        settled = true
        resolve({ domain, checkedAt: new Date().toISOString(), ...result })
      }
    }
    const socket = tls.connect({
      host: domain,
      port,
      servername: domain,
      rejectUnauthorized: false,
      timeout: timeoutMs
    }, () => {
      const cert = socket.getPeerCertificate()
      const trusted = socket.authorized
      const authorizationError = socket.authorizationError ? String(socket.authorizationError) : null
      socket.end()
      if (!cert || !cert.valid_to) {
        done({ status: 'none', error: 'No certificate' })
        return
      }
      const validTo = new Date(cert.valid_to)
      const daysLeft = Math.floor((validTo.getTime() - Date.now()) / 86400000)
      const issuer = (cert.issuer && (cert.issuer.O || cert.issuer.CN)) || ''
      const staging = /staging|fake|\(STAGING\)/i.test(`${cert.issuer?.O} ${cert.issuer?.CN}`)
      const altNames = (cert.subjectaltname || '').split(',').map(s => s.trim().replace(/^DNS:/, ''))
      let status = 'trusted'
      if (staging) {
        status = 'staging'
      } else if (!trusted) {
        status = 'untrusted'
      } else if (daysLeft < 14) {
        status = 'expiring'
      }
      done({
        status,
        trusted,
        authorizationError,
        issuer,
        subject: cert.subject && cert.subject.CN,
        altNames,
        validFrom: new Date(cert.valid_from).toISOString(),
        validTo: validTo.toISOString(),
        daysLeft
      })
    })
    socket.on('timeout', () => {
      socket.destroy()
      done({ status: 'unreachable', error: `No answer on port ${port}` })
    })
    socket.on('error', (error) => {
      done({ status: 'unreachable', error: error.code || error.message })
    })
  })
}

/** GET https://<domain><path> from this machine; reports status + time (any HTTP answer counts as reachable). */
export async function httpCheck(url, { timeoutMs = 8000, userAgent } = {}) {
  const started = Date.now()
  try {
    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: userAgent ? { 'user-agent': userAgent } : {}
    })
    const text = await response.text()
    return {
      ok: response.status < 500,
      status: response.status,
      ms: Date.now() - started,
      location: response.headers.get('location'),
      body: text.slice(0, 2000)
    }
  } catch (error) {
    return { ok: false, status: 0, ms: Date.now() - started, error: error.cause?.code || error.message }
  }
}

import { Resolver } from 'dns/promises'

// Lookups go to public resolvers (not the OS cache), so a nameserver change
// shows up as soon as the internet sees it.
const PUBLIC_RESOLVERS = ['1.1.1.1', '8.8.8.8']
export const DO_NAMESERVERS = ['ns1.digitalocean.com', 'ns2.digitalocean.com', 'ns3.digitalocean.com']

function resolver(timeoutMs = 4000) {
  const r = new Resolver({ timeout: timeoutMs, tries: 2 })
  r.setServers(PUBLIC_RESOLVERS)
  return r
}

async function safe(promise) {
  try {
    return await promise
  } catch (error) {
    return { error: error.code || error.message }
  }
}

function list(result) {
  return Array.isArray(result) ? result : []
}

/** Current NS / A / www records of a domain, as the public internet sees them. */
export async function lookupDomain(domain) {
  const r = resolver()
  const [ns, a, wwwA, wwwCname, txt] = await Promise.all([
    safe(r.resolveNs(domain)),
    safe(r.resolve4(domain)),
    safe(r.resolve4(`www.${domain}`)),
    safe(r.resolveCname(`www.${domain}`)),
    safe(r.resolveTxt(domain))
  ])
  return {
    domain,
    ns: list(ns).map(s => s.toLowerCase()).sort(),
    nsError: ns.error || null,
    a: list(a).sort(),
    wwwA: list(wwwA).sort(),
    wwwCname: list(wwwCname),
    txt: list(txt).map(parts => parts.join(''))
  }
}

/**
 * Checks that the domain is served by DigitalOcean DNS and points to the droplet.
 * status: done (all good), partial (some of it), todo (nothing yet).
 */
export async function verifyDomainPointsTo(domain, ip) {
  const records = await lookupDomain(domain)
  const nsOk = records.ns.length > 0 && records.ns.every(n => DO_NAMESERVERS.includes(n))
  const apexOk = Boolean(ip) && records.a.includes(ip)
  const wwwOk = Boolean(ip) && (records.wwwA.includes(ip) || records.wwwCname.some(c => c.replace(/\.$/, '') === domain))
  const checks = [nsOk, apexOk, wwwOk]
  return {
    records,
    nsOk,
    apexOk,
    wwwOk,
    status: checks.every(Boolean) ? 'done' : checks.some(Boolean) ? 'partial' : 'todo'
  }
}

export async function hasTxtRecord(domain, value) {
  const records = await lookupDomain(domain)
  return records.txt.some(t => t.includes(value))
}

import { Resolver } from 'dns/promises'
import { query } from '#web-app/lib/dnsWire.js'

// The check asks the source, not a cache:
//   - the registry (the TLD's servers) says which nameservers the domain has;
//   - those nameservers say where the domain and www point.
// That is what Let's Encrypt sees, and it is right the moment the change is
// made. Public resolvers (1.1.1.1, 8.8.8.8) are asked too, only to say what
// they still have cached: browsers see that until it expires.
const PUBLIC_RESOLVERS = ['1.1.1.1', '8.8.8.8']
export const DO_NAMESERVERS = ['ns1.digitalocean.com', 'ns2.digitalocean.com', 'ns3.digitalocean.com']

function resolver(servers = PUBLIC_RESOLVERS, timeoutMs = 4000) {
  const r = new Resolver({ timeout: timeoutMs, tries: 2 })
  r.setServers(servers)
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

const strip = name => String(name).toLowerCase().replace(/\.$/, '')

async function addressOf(host) {
  const ips = list(await safe(resolver().resolve4(host)))
  return ips[0] || null
}

/**
 * The domain's nameservers as the registry has them: starting at the TLD's
 * servers, follows referrals (co.uk → its own servers) until one names the
 * domain's nameservers. { ns: [...], server } or { ns: [], error }
 */
export async function registryNameservers(domain) {
  const labels = domain.split('.')
  let servers = list(await safe(resolver().resolveNs(labels[labels.length - 1]))).map(strip)
  let lastError = 'no TLD servers'
  for (let hop = 0; hop < 6 && servers.length; hop++) {
    let referral = null
    for (const server of servers.slice(0, 3)) {
      const ip = await addressOf(server)
      if (!ip) {
        continue
      }
      const response = await safe(query(ip, domain, 'NS'))
      if (response.error) {
        lastError = `${server}: ${response.error}`
        continue
      }
      const ns = [...response.answers, ...response.authority].filter(r => r.type === 'NS')
      if (!ns.length) {
        lastError = response.rcode === 3 ? 'the domain is not registered (NXDOMAIN)' : `${server}: no nameservers in the answer`
        break
      }
      referral = ns
      break
    }
    if (!referral) {
      break
    }
    const owner = referral[0].name
    const nameservers = [...new Set(referral.map(r => strip(r.data)))].sort()
    if (owner === domain) {
      return { ns: nameservers, server: servers[0] }
    }
    if (!domain.endsWith('.' + owner)) {
      lastError = `unexpected referral to ${owner}`
      break
    }
    servers = nameservers // a deeper zone (co.uk), ask its servers
  }
  return { ns: [], error: lastError }
}

/** A and www records straight from the domain's own nameservers. */
export async function authoritativeRecords(domain, nameservers) {
  for (const host of nameservers) {
    const ip = await addressOf(host)
    if (!ip) {
      continue
    }
    const apex = await safe(query(ip, domain, 'A'))
    if (apex.error) {
      continue
    }
    const www = await safe(query(ip, `www.${domain}`, 'A'))
    const wwwAnswers = www.error ? [] : www.answers
    const wwwCname = wwwAnswers.filter(r => r.type === 'CNAME').map(r => r.data)
    let wwwA = wwwAnswers.filter(r => r.type === 'A').map(r => r.data)
    const target = wwwCname[wwwCname.length - 1]
    if (target && !wwwA.length) {
      // the CNAME's target wasn't in the answer: ask its own servers (same
      // zone: this one; elsewhere: a public resolver)
      wwwA = target === domain || target.endsWith('.' + domain)
        ? list((await safe(query(ip, target, 'A'))).answers).filter(r => r.type === 'A').map(r => r.data)
        : list(await safe(resolver().resolve4(target)))
    }
    return {
      server: host,
      a: apex.answers.filter(r => r.type === 'A').map(r => r.data).sort(),
      wwwA: [...new Set(wwwA)].sort(),
      wwwCname
    }
  }
  return { server: null, a: [], wwwA: [], wwwCname: [], error: `none of ${nameservers.join(', ')} answered` }
}

/** What each public resolver has now, with how long its answer stays cached. */
async function publicView(domain) {
  return Promise.all(PUBLIC_RESOLVERS.map(async server => {
    const r = resolver([server])
    const [ns, a, wwwA] = await Promise.all([
      safe(r.resolveNs(domain)),
      safe(r.resolve4(domain, { ttl: true })),
      safe(r.resolve4(`www.${domain}`, { ttl: true }))
    ])
    return {
      server,
      ns: list(ns).map(strip).sort(),
      a: list(a).map(x => x.address).sort(),
      aTtl: Math.max(0, ...list(a).map(x => x.ttl)),
      wwwA: list(wwwA).map(x => x.address).sort(),
      wwwTtl: Math.max(0, ...list(wwwA).map(x => x.ttl))
    }
  }))
}

/** Current NS / A / www / TXT records of a domain, as public resolvers see them. */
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

const same = (x, y) => x.length === y.length && x.every((v, i) => v === y[i])
const minutes = seconds => seconds >= 3600 ? `${Math.round(seconds / 3600)} h` : `${Math.max(1, Math.round(seconds / 60))} min`

/** "1.1.1.1 still has …" for each public resolver that differs from the truth, or '' */
function staleNote(views, pick, truth, ttlOf) {
  const stale = views.filter(v => pick(v).length && !same(pick(v), truth))
  return stale.map(v => {
    const ttl = ttlOf ? ttlOf(v) : 0
    return `${v.server} still has ${pick(v).join(', ')}${ttl ? ` for up to ${minutes(ttl)}` : ''}`
  }).join('; ')
}

/**
 * Checks that the domain is served by DigitalOcean DNS and points to the
 * droplet, at the source (registry, then the domain's nameservers). Each
 * part has a note when public resolvers still have an older answer cached.
 * status: done (all good), partial (some of it), todo (nothing yet).
 */
export async function verifyDomainPointsTo(domain, ip) {
  const registry = await registryNameservers(domain)
  let source = 'registry'
  let ns = registry.ns
  let records
  if (ns.length) {
    records = await authoritativeRecords(domain, ns)
  }
  if (!ns.length || records.error) {
    // the source couldn't be reached (UDP 53 blocked?): public resolvers it is
    source = 'public'
    const pub = await lookupDomain(domain)
    ns = ns.length ? ns : pub.ns
    records = { a: pub.a, wwwA: pub.wwwA, wwwCname: pub.wwwCname.map(strip) }
  }
  const views = await publicView(domain)
  const nsOk = ns.length > 0 && ns.every(n => DO_NAMESERVERS.includes(n))
  const apexOk = Boolean(ip) && records.a.includes(ip)
  // wwwA is where www really ends up (a CNAME followed), so a CNAME to the
  // domain is right only once the domain itself points to the droplet
  const wwwOk = Boolean(ip) && records.wwwA.includes(ip)
  const checks = [nsOk, apexOk, wwwOk]
  return {
    source,
    sourceError: registry.error || (records && records.error) || null,
    records: { ns, a: records.a, wwwA: records.wwwA, wwwCname: records.wwwCname, nsError: registry.error || null },
    notes: {
      ns: staleNote(views, v => v.ns, ns),
      apex: staleNote(views, v => v.a, records.a, v => v.aTtl),
      www: staleNote(views, v => v.wwwA, records.wwwA, v => v.wwwTtl)
    },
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

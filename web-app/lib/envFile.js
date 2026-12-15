import fs from 'fs'
import path from 'path'

// Env config files of nodes apps: <envDir>/<env>.json (web-app/env in e-pages and InstruxMusic,
// env/ in e-ui, example/env in nodes.js). We keep key order when writing,
// so a diff of the file only shows what really changed.

export const ENV_DIR_CANDIDATES = ['web-app/env', 'env', 'example/env']
export const ENV_NAME_PATTERN = /^[a-z][a-z0-9-]*$/

/**
 * sub: the app's folder relative to where it runs ('' when they're the same), e.g. 'docs' for
 * a repo whose docs/ app is started from the repo root. The env dir is looked for inside it.
 */
export function findEnvDir(projectPath, sub = '') {
  const join = (dir) => sub ? `${sub}/${dir}` : dir
  for (const dir of ENV_DIR_CANDIDATES) {
    if (fs.existsSync(path.join(projectPath, join(dir)))) {
      return join(dir)
    }
  }
  return join(fs.existsSync(path.join(projectPath, join('web-app'))) ? 'web-app/env' : 'env')
}

// Folder that holds static/, ssl/ etc. next to env/ (web-app for web-app/env, '' for env/)
export function appRootOf(envDir) {
  const parent = path.posix.dirname(envDir)
  return parent === '.' ? '' : parent
}

function prefixed(appRoot, p) {
  return appRoot ? `./${appRoot}/${p}` : `./${p}`
}

export function listEnvs(projectPath, envDir) {
  const dir = path.join(projectPath, envDir)
  if (!fs.existsSync(dir)) {
    return []
  }
  return fs.readdirSync(dir)
    .filter(f => f.endsWith('.json') && !f.endsWith('.example.json'))
    .map(f => f.slice(0, -'.json'.length))
    .filter(name => ENV_NAME_PATTERN.test(name))
    .sort()
}

export function envFilePath(projectPath, envDir, envName) {
  if (!ENV_NAME_PATTERN.test(envName)) {
    throw new Error('Environment name must be lowercase letters, digits and dashes (e.g. prod, preprod)')
  }
  return path.join(projectPath, envDir, `${envName}.json`)
}

export function readEnv(projectPath, envDir, envName) {
  const file = envFilePath(projectPath, envDir, envName)
  if (!fs.existsSync(file)) {
    return null
  }
  return JSON.parse(fs.readFileSync(file, 'utf-8'))
}

export function writeEnv(projectPath, envDir, envName, config) {
  const file = envFilePath(projectPath, envDir, envName)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 })
  return file
}

/**
 * Default config for a new environment, based on e-pages' prod.example.json
 * and the keys InstruxMusic uses. `local` runs on 4200 with the temporary certificate;
 * remote envs listen on 443 (+ proxy on 80 for http → https and ACME challenges).
 */
export function defaultEnvConfig(envName, envDir, { domain = '' } = {}) {
  const appRoot = appRootOf(envDir)
  const tmpKey = prefixed(appRoot, 'ssl/key.tmp.pem')
  const tmpCert = prefixed(appRoot, 'ssl/cert.tmp.pem')
  if (envName === 'local') {
    return {
      port: 4200,
      host: '127.0.0.1',
      domain: '',
      key: tmpKey,
      cert: tmpCert,
      tmpKey,
      tmpCert,
      webroot: appRoot || '.',
      numberOfWorkers: 2,
      useCache: false,
      cacheControl: 'no-cache'
    }
  }
  return {
    port: 443,
    host: '0.0.0.0',
    domain,
    key: domain ? prefixed(appRoot, `ssl/live/${domain}/privkey.pem`) : tmpKey,
    cert: domain ? prefixed(appRoot, `ssl/live/${domain}/fullchain.pem`) : tmpCert,
    tmpKey,
    tmpCert,
    webroot: appRoot || '.',
    proxy: {
      port: 80
    },
    numberOfWorkers: 2,
    useCache: true,
    cacheControl: 'no-cache'
  }
}

/** Sets domain + Let's Encrypt certificate paths, keeping all other keys and their order. */
export function withDomain(config, domain, envDir) {
  const appRoot = appRootOf(envDir)
  const next = { ...config, domain }
  next.key = prefixed(appRoot, `ssl/live/${domain}/privkey.pem`)
  next.cert = prefixed(appRoot, `ssl/live/${domain}/fullchain.pem`)
  if (!next.tmpKey) {
    next.tmpKey = prefixed(appRoot, 'ssl/key.tmp.pem')
  }
  if (!next.tmpCert) {
    next.tmpCert = prefixed(appRoot, 'ssl/cert.tmp.pem')
  }
  if (!next.proxy) {
    next.proxy = { port: 80 }
  }
  return next
}

export function getPath(obj, dotted) {
  return dotted.split('.').reduce((o, k) => (o == null ? o : o[k]), obj)
}

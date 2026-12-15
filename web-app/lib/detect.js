import fs from 'fs'
import path from 'path'

import { git, expandHome } from '#web-app/lib/exec.js'
import { findEnvDir, listEnvs, readEnv, appRootOf } from '#web-app/lib/envFile.js'

// Looks at a project folder and reports what's already set up, so the guide can
// start from where the project is: nothing, a local env only, or a full InstruxMusic-style setup.

function exists(projectPath, rel) {
  return fs.existsSync(path.join(projectPath, rel))
}

function readText(projectPath, rel) {
  try {
    return fs.readFileSync(path.join(projectPath, rel), 'utf-8')
  } catch {
    return null
  }
}

export function parseRepoUrl(url) {
  if (!url) {
    return null
  }
  // git@github.com:owner/repo.git | https://github.com/owner/repo(.git) | ssh://git@github.com/owner/repo.git
  const m = url.match(/^(?:git@|ssh:\/\/git@|https?:\/\/)([^/:]+)[:/]([^/]+)\/(.+?)(?:\.git)?\/?$/)
  if (!m) {
    return null
  }
  return {
    host: m[1],
    owner: m[2],
    repo: m[3],
    path: `${m[2]}/${m[3]}`,
    sshUrl: `git@${m[1]}:${m[2]}/${m[3]}.git`
  }
}

/** Parses deploy/<env>.conf written by e-pages' bootstrap.sh or by the deployer (KEY="value" lines). */
export function parseConf(text) {
  const conf = {}
  for (const line of text.split('\n')) {
    const m = line.match(/^([A-Z_]+)="?(.*?)"?\s*$/)
    if (m && !line.trim().startsWith('#')) {
      conf[m[1]] = m[2]
    }
  }
  return conf
}

/**
 * Reads hand-written remote-<env>-*.sh scripts (InstruxMusic style) to recover
 * the server of each environment: ssh key, user, host and app dir.
 */
export function importRemoteScripts(projectPath) {
  const byEnv = {}
  let files = []
  try {
    files = fs.readdirSync(projectPath)
  } catch {
    return byEnv
  }
  for (const file of files) {
    const m = file.match(/^remote-([a-z][a-z0-9]*)-(.+)\.sh$/)
    if (!m) {
      continue
    }
    const [, envName, action] = m
    const text = readText(projectPath, file) || ''
    const entry = byEnv[envName] || (byEnv[envName] = { scripts: [], usesDeployLib: false })
    entry.scripts.push({ file, action })
    if (text.includes('scripts/deploy-lib.sh')) {
      entry.usesDeployLib = true
    }
    const ssh = text.match(/\bssh\b[^\n]*?\s-i\s+(\S+)[^\n]*?\s([a-z_][a-z0-9_-]*)@([A-Za-z0-9.-]+)/)
    if (ssh && !entry.host) {
      entry.sshKey = ssh[1].replace(/^["']|["']$/g, '')
      entry.sshUser = ssh[2]
      entry.host = ssh[3]
    }
    const cd = text.match(/^\s*cd\s+([^\s;&'"\\]+)/m)
    if (cd && !entry.appDir) {
      entry.appDir = cd[1]
    }
    const domain = text.match(/DOMAIN=([a-z0-9.-]+\.[a-z]{2,})/i)
    if (domain && !entry.domain) {
      entry.domain = domain[1]
    }
    const email = text.match(/DOMAIN_EMAIL=([^\s"';]+@[^\s"';]+)/)
    if (email && !entry.leEmail) {
      entry.leEmail = email[1]
    }
    const compose = text.match(/docker compose -f (docker-compose\.[a-z0-9-]+\.app\.yml)/)
    if (compose && !entry.composeFile) {
      entry.composeFile = compose[1]
    }
  }
  return byEnv
}

function composeFiles(projectPath) {
  try {
    return fs.readdirSync(projectPath)
      .filter(f => /^(docker-)?compose(\.[\w.-]+)?\.ya?ml$/.test(f))
      .sort()
  } catch {
    return []
  }
}

function hasHealthRoute(projectPath, appRoot) {
  const candidates = ['routes.js', 'worker.js'].map(f => path.join(appRoot || '.', f))
  return candidates.some(rel => {
    const text = readText(projectPath, rel)
    return text && /['"`]\/health['"`]/.test(text)
  })
}

/**
 * Where a picked folder sits in its repository:
 *   gitRoot  the repository's top folder
 *   root     where the app runs from: the nearest folder (the picked one or a parent, up to gitRoot)
 *            with a package.json; the picked folder when there's none
 *   sub      picked folder relative to root ('' or e.g. 'docs')
 *   workDir  root relative to gitRoot ('' or e.g. 'apps/site'): where commands run on the server
 */
export async function locateFolder(folder) {
  folder = path.resolve(expandHome(folder))
  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
    throw new Error(`Folder not found: ${folder}`)
  }
  const top = await git(folder, 'rev-parse', '--show-toplevel')
  const gitRoot = top ? fs.realpathSync(top) : null
  const real = fs.realpathSync(folder)
  let root = real
  if (gitRoot) {
    let dir = real
    while (true) {
      if (fs.existsSync(path.join(dir, 'package.json'))) {
        root = dir
        break
      }
      if (dir === gitRoot || dir === path.dirname(dir)) break
      dir = path.dirname(dir)
    }
  }
  return {
    folder: real,
    gitRoot,
    root,
    sub: path.relative(root, real).split(path.sep).join('/'),
    workDir: gitRoot ? path.relative(gitRoot, root).split(path.sep).join('/') : ''
  }
}

/** An npm script that starts this app's main.js (e.g. "docs": "… && node docs/web-app/main.js") */
function startScriptFor(scripts, mainScript) {
  const re = new RegExp(`(^|[\\s;&|])node\\s+(--[^\\s]+\\s+)*(\\./)?${mainScript.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`)
  const entry = Object.entries(scripts).find(([name, cmd]) => re.test(cmd) && !/(^|:)(local|dev|test)$/.test(name))
  return entry ? entry[0] : null
}

export async function detectProject(folderPath) {
  const loc = await locateFolder(folderPath)
  const projectPath = loc.root
  const sub = loc.sub
  const inSub = (rel) => sub ? `${sub}/${rel}` : rel
  const isGit = Boolean(loc.gitRoot)
  const originUrl = isGit ? await git(projectPath, 'remote', 'get-url', 'origin') : null
  const branch = isGit ? await git(projectPath, 'rev-parse', '--abbrev-ref', 'HEAD') : null
  const envDir = findEnvDir(projectPath, sub)
  const appRoot = appRootOf(envDir)
  const envs = listEnvs(projectPath, envDir)

  let pkg = null
  try {
    pkg = JSON.parse(readText(projectPath, 'package.json'))
  } catch {}
  const scripts = (pkg && pkg.scripts) || {}

  const confs = {}
  if (exists(projectPath, inSub('deploy'))) {
    for (const f of fs.readdirSync(path.join(projectPath, inSub('deploy')))) {
      if (f.endsWith('.conf')) {
        confs[f.slice(0, -5)] = parseConf(readText(projectPath, inSub(`deploy/${f}`)))
      }
    }
  }

  const imported = importRemoteScripts(path.join(projectPath, sub))
  // remote-setup-keys.sh and similar helpers aren't environments: keep only entries with a real server
  for (const name of Object.keys(imported)) {
    if (!imported[name].host && !envs.includes(name) && !confs[name]) {
      delete imported[name]
    }
  }
  const envNames = new Set([...envs, ...Object.keys(confs), ...Object.keys(imported)])

  const environments = [...envNames].sort().map(name => {
    const config = envs.includes(name) ? readEnv(projectPath, envDir, name) : null
    const conf = confs[name] || null
    const scriptsInfo = imported[name] || null
    return {
      name,
      hasEnvFile: Boolean(config),
      domain: (config && config.domain) || (conf && conf.DOMAINS && conf.DOMAINS.split(/\s+/)[0]) || (scriptsInfo && scriptsInfo.domain) || '',
      port: config ? config.port : null,
      numberOfWorkers: config ? config.numberOfWorkers ?? null : null,
      hasDb: Boolean(config && config.db),
      conf,
      scripts: scriptsInfo,
      npmScripts: {
        start: Boolean(scripts[`start:${name}`]),
        restart: Boolean(scripts[`restart:${name}`]),
        pull: Boolean(scripts[`pull:${name}`])
      },
      server: conf
        ? { host: conf.HOST, sshUser: conf.SSH_USER, sshKey: conf.SSH_KEY, sshPort: conf.SSH_PORT, appDir: conf.APP_DIR }
        : scriptsInfo && scriptsInfo.host
          ? { host: scriptsInfo.host, sshUser: scriptsInfo.sshUser, sshKey: scriptsInfo.sshKey, appDir: scriptsInfo.appDir }
          : null
    }
  })

  const mainScript = appRoot ? `${appRoot}/main.js` : 'main.js'
  return {
    path: projectPath,
    folder: loc.folder,
    gitRoot: loc.gitRoot,
    sub,
    workDir: loc.workDir,
    name: sub ? `${path.basename(projectPath)}/${sub}` : path.basename(loc.folder),
    startScript: startScriptFor(scripts, mainScript),
    isGit,
    originUrl,
    repo: parseRepoUrl(originUrl),
    branch,
    envDir,
    appRoot,
    isNodesApp: exists(projectPath, inSub('nodes/cluster.js')) || exists(projectPath, 'nodes/cluster.js'),
    hasPackageJson: Boolean(pkg),
    mainScript,
    hasMain: exists(projectPath, appRoot ? `${appRoot}/main.js` : 'main.js'),
    hasRestartScript: exists(projectPath, appRoot ? `${appRoot}/restart.js` : 'restart.js'),
    hasPullScript: exists(projectPath, appRoot ? `${appRoot}/pull.js` : 'pull.js'),
    dockerfile: exists(projectPath, 'Dockerfile'),
    composeFiles: composeFiles(projectPath),
    certbotEntry: exists(projectPath, 'certbot-entry.sh'),
    bootstrapSh: exists(projectPath, 'bootstrap.sh'),
    deployLib: exists(projectPath, 'scripts/deploy-lib.sh'),
    healthRoute: hasHealthRoute(projectPath, appRoot),
    tmpCerts: exists(projectPath, path.join(appRoot || '.', 'ssl/key.tmp.pem')) && exists(projectPath, path.join(appRoot || '.', 'ssl/cert.tmp.pem')),
    gitignore: readText(projectPath, '.gitignore') || '',
    environments
  }
}

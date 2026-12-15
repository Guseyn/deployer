import fs from 'fs'
import path from 'path'
import crypto from 'crypto'

import { capture, git, expandHome } from '#web-app/lib/exec.js'
import { getSetting, DATA_DIR } from '#web-app/db/open.js'

/**
 * Vendored libraries (nodes, EHTML, e-ui, e-dev): where they come from, where copies live
 * in a project, whether a copy is up to date / outdated / edited in the project, and
 * update / reverse copies. Same mappings as scripts/vendor.sh, but copies are found by
 * marker files, so any layout works (web-app/static/js/…, desktop-app/resources/js/…).
 */

const DEPLOYER_ROOT = process.cwd()

export const LIBS = {
  nodes: {
    name: 'nodes',
    repo: 'Guseyn/nodes.js',
    setting: 'nodes_path',
    defaults: ['../nodes.js'],
    marker: /(^|\/)nodes\/cluster\.js$/,
    // what a deploy needs after the update (decided per changed file in suggestAction)
    mappings: (base) => [{ src: 'nodes/', dst: `${base}nodes/` }]
  },
  ehtml: {
    name: 'EHTML',
    repo: 'Guseyn/EHTML',
    setting: 'ehtml_path',
    defaults: ['../EHTML'],
    marker: /(^|\/)js\/ehtml\/main\.js$/,
    mappings: (base) => [{ src: 'src/', dst: `${base}js/ehtml/` }]
  },
  eui: {
    name: 'e-ui',
    repo: 'Guseyn/e-ui',
    setting: 'eui_path',
    defaults: ['../e-ui'],
    marker: /(^|\/)js\/e-ui\/e-dialog\.js$/,
    mappings: (base) => [
      { src: 'static/js/e-ui/', dst: `${base}js/e-ui/` },
      { src: 'static/css/e-ui.css', dst: `${base}css/e-ui.css`, optional: true }
    ]
  },
  'e-dev': {
    name: 'e-dev',
    repo: 'Guseyn/e-dev',
    setting: 'e_dev_path',
    defaults: ['../e-dev', '../e-pages'],
    marker: /(^|\/)js\/e-dev\/loader\.js$/,
    mappings: (base) => [
      { src: 'web-app/static/js/e-dev/', dst: `${base}js/e-dev/` },
      // the dev API sits next to static/: web-app/static/ → web-app/api/e-dev/
      { src: 'web-app/api/e-dev/', dst: `${base.replace(/static\/$/, '')}api/e-dev/`, optional: true }
    ]
  }
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'data', 'downloads', 'dist', 'build', 'coverage', 'out', 'tmp', '.cache', 'test-results', 'playwright-report'])
const TEXT_EXT = /\.(js|mjs|css|html)$/
const CACHE_SUFFIX = /\?v=[0-9a-f]{8}/g

/* ─── Sources ─────────────────────────────────────────────────── */

export function localSourcePath(lib) {
  const def = LIBS[lib]
  const configured = getSetting(def.setting)
  const candidates = configured ? [configured] : def.defaults
  for (const c of candidates) {
    const p = path.resolve(DEPLOYER_ROOT, expandHome(c))
    if (fs.existsSync(path.join(p, def.mappings('')[0].src))) {
      return p
    }
  }
  return path.resolve(DEPLOYER_ROOT, expandHome(candidates[0]))
}

export async function localSourceInfo(lib) {
  const dir = localSourcePath(lib)
  const exists = fs.existsSync(path.join(dir, LIBS[lib].mappings('')[0].src))
  if (!exists) {
    return { lib, kind: 'local', path: dir, exists: false }
  }
  const [sha, branch, date, subject, status, counts, origin] = await Promise.all([
    git(dir, 'rev-parse', 'HEAD'),
    git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'),
    git(dir, 'log', '-1', '--format=%cI'),
    git(dir, 'log', '-1', '--format=%s'),
    git(dir, 'status', '--porcelain'),
    git(dir, 'rev-list', '--left-right', '--count', 'HEAD...@{u}'),
    git(dir, 'remote', 'get-url', 'origin')
  ])
  const [ahead, behind] = counts ? counts.split(/\s+/).map(Number) : [null, null]
  return { lib, kind: 'local', path: dir, exists: true, sha, branch, date, subject, dirty: Boolean(status), ahead, behind, origin: origin ? origin.replace(/^git@github\.com:|^https:\/\/github\.com\//, '').replace(/\.git$/, '') : null }
}

/** git fetch in each local checkout, so ahead/behind against GitHub is current */
export async function fetchSources() {
  const out = {}
  for (const lib of Object.keys(LIBS)) {
    const dir = localSourcePath(lib)
    if (fs.existsSync(path.join(dir, '.git'))) {
      const r = await capture('git', ['fetch', '--quiet'], { cwd: dir, timeoutMs: 30000, env: { GIT_TERMINAL_PROMPT: '0' } })
      out[lib] = r.code === 0 ? 'ok' : r.stderr.trim().split('\n').pop()
    }
  }
  return out
}

/** GitHub default branch HEAD, downloaded once per commit into data/cache/libs */
export async function githubSource(lib, log = () => {}) {
  const { repo } = LIBS[lib]
  const ls = await capture('git', ['ls-remote', `https://github.com/${repo}.git`, 'HEAD'], { timeoutMs: 30000, env: { GIT_TERMINAL_PROMPT: '0' } })
  const sha = ls.code === 0 ? ls.stdout.split(/\s+/)[0] : null
  if (!sha) {
    throw new Error(`Could not read ${repo} HEAD from GitHub: ${ls.stderr.trim()}`)
  }
  const dir = path.join(DATA_DIR, 'cache', 'libs', `${lib}-${sha}`)
  if (!fs.existsSync(path.join(dir, '.complete'))) {
    log(`Downloading ${repo}@${sha.slice(0, 7)}`)
    fs.rmSync(dir, { recursive: true, force: true })
    fs.mkdirSync(dir, { recursive: true })
    const tgz = `${dir}.tgz`
    const dl = await capture('curl', ['-fsSL', `https://codeload.github.com/${repo}/tar.gz/${sha}`, '-o', tgz], { timeoutMs: 120000 })
    if (dl.code !== 0) {
      throw new Error(`Download failed: ${dl.stderr.trim()}`)
    }
    const tar = await capture('tar', ['-xzf', tgz, '-C', dir, '--strip-components=1'])
    fs.rmSync(tgz, { force: true })
    if (tar.code !== 0) {
      throw new Error(`Could not unpack: ${tar.stderr.trim()}`)
    }
    fs.writeFileSync(path.join(dir, '.complete'), sha)
  }
  return { lib, kind: 'github', path: dir, exists: true, sha, branch: 'HEAD', repo }
}

export async function sourceFor(lib, kind, log) {
  return kind === 'github' ? githubSource(lib, log) : localSourceInfo(lib)
}

/* ─── Copies in a project ─────────────────────────────────────── */

function walk(root, rel = '', depth = 0, out = []) {
  if (depth > 7) return out
  let entries
  try {
    entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name) && !e.name.endsWith('.app') && !e.name.startsWith('.')) {
        walk(root, r, depth + 1, out)
      }
    } else {
      out.push(r)
    }
  }
  return out
}

/**
 * [{ lib, base, mappings: [{src, dst, exists}] }], primary copy (shortest path) first per lib.
 * A library's own repository is skipped (e-ui contains static/js/e-ui itself).
 */
export function findCopies(projectPath) {
  const files = walk(projectPath).filter(f => /(cluster|main|e-dialog|loader)\.js$/.test(f))
  const copies = []
  for (const [lib, def] of Object.entries(LIBS)) {
    const sourceDir = localSourcePath(lib)
    if (path.resolve(projectPath) === path.resolve(sourceDir)) {
      continue
    }
    const markers = files.filter(f => def.marker.test(f)).sort((a, b) => a.length - b.length)
    for (const marker of markers) {
      const base = lib === 'nodes'
        ? marker.slice(0, -'nodes/cluster.js'.length)
        : marker.slice(0, marker.lastIndexOf('js/'))
      const mappings = def.mappings(base)
        .map(m => ({ ...m, exists: fs.existsSync(path.join(projectPath, m.dst)) }))
        .filter(m => m.exists || !m.optional)
      copies.push({ lib, base, path: mappings[0].dst, mappings })
    }
  }
  return copies
}

/* ─── Hashing / comparing ─────────────────────────────────────── */

function normalized(file) {
  const buf = fs.readFileSync(file)
  return TEXT_EXT.test(file) ? Buffer.from(buf.toString('utf8').replace(CACHE_SUFFIX, '')) : buf
}

/** git's blob id of the normalized content, so project files compare against `git ls-tree` */
function blobId(buf) {
  return crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex')
}

function filesOf(root, rel) {
  const abs = path.join(root, rel)
  if (!fs.existsSync(abs)) return new Map()
  if (!rel.endsWith('/')) {
    return new Map([[rel, blobId(normalized(abs))]])
  }
  const map = new Map()
  for (const f of walkAll(abs)) {
    if (path.basename(f) === '.DS_Store') continue
    map.set(rel + f, blobId(normalized(path.join(abs, f))))
  }
  return map
}

function walkAll(dir, rel = '', out = []) {
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) walkAll(dir, r, out)
    else out.push(r)
  }
  return out
}

/** blobs of a commit in the source checkout, keyed by the project-side path */
async function baseBlobs(sourceDir, sha, mapping) {
  const res = await capture('git', ['ls-tree', '-r', sha, '--', mapping.src], { cwd: sourceDir })
  if (res.code !== 0) return null
  const map = new Map()
  for (const line of res.stdout.split('\n').filter(Boolean)) {
    const [meta, file] = line.split('\t')
    const blob = meta.split(' ')[2]
    const rel = mapping.src.endsWith('/') ? file.slice(mapping.src.length) : ''
    map.set(mapping.dst + rel, blob)
  }
  return map
}

function diffMaps(project, source) {
  const changed = []
  const added = []
  const removed = []
  for (const [f, h] of source) {
    if (!project.has(f)) added.push(f)
    else if (project.get(f) !== h) changed.push(f)
  }
  for (const f of project.keys()) {
    if (!source.has(f)) removed.push(f)
  }
  return { changed, added, removed, count: changed.length + added.length + removed.length }
}

export function readLock(projectPath) {
  try {
    return JSON.parse(fs.readFileSync(path.join(projectPath, 'vendor.lock.json'), 'utf8'))
  } catch {
    return {}
  }
}

function lockKey(copy, index) {
  return index === 0 ? copy.lib : `${copy.lib}:${copy.path}`
}

/**
 * Status of one copy against a source:
 *   up-to-date   same files as the source
 *   outdated     differs from the source, unchanged since the locked commit (safe to update)
 *   modified     edited in the project since the locked commit (reverse-copy first)
 *   differs      differs, no lock to tell why
 */
export async function compareCopy(projectPath, copy, source, lockEntry) {
  const project = new Map()
  const src = new Map()
  for (const m of copy.mappings) {
    for (const [k, v] of filesOf(projectPath, m.dst)) project.set(k, v)
    for (const [k, v] of filesOf(source.path, m.src)) src.set(m.dst + k.slice(m.src.length), v)
  }
  const diff = diffMaps(project, src)
  let status = diff.count === 0 ? 'up-to-date' : 'differs'
  let edited = null
  const lockSha = lockEntry && lockEntry.sha ? lockEntry.sha.replace(/\+uncommitted$/, '') : null
  if (diff.count > 0 && lockSha && source.kind === 'local' && /^[0-9a-f]{40}$/.test(lockSha)) {
    const known = await capture('git', ['cat-file', '-e', `${lockSha}^{commit}`], { cwd: source.path })
    if (known.code === 0) {
      const base = new Map()
      for (const m of copy.mappings) {
        const blobs = await baseBlobs(source.path, lockSha, m)
        for (const [k, v] of blobs || []) base.set(k, v)
      }
      edited = diffMaps(project, base)
      status = edited.count === 0 ? 'outdated' : 'modified'
    }
  }
  const dirty = await git(projectPath, 'status', '--porcelain', '--', ...copy.mappings.map(m => m.dst))
  return {
    lib: copy.lib,
    name: LIBS[copy.lib].name,
    path: copy.path,
    mappings: copy.mappings.map(m => ({ src: m.src, dst: m.dst })),
    status,
    diff,
    edited,
    lock: lockEntry || null,
    uncommittedInProject: Boolean(dirty),
    source: { kind: source.kind, sha: source.sha, path: source.path, dirty: source.dirty || false }
  }
}

export async function projectLibraries(projectPath, kind = 'local') {
  const copies = findCopies(projectPath)
  const lock = readLock(projectPath)
  const sources = {}
  const result = []
  const seen = {}
  for (const copy of copies) {
    seen[copy.lib] = (seen[copy.lib] ?? -1) + 1
    const index = seen[copy.lib]
    sources[copy.lib] = sources[copy.lib] || await sourceFor(copy.lib, kind)
    const source = sources[copy.lib]
    if (!source.exists) {
      result.push({ lib: copy.lib, name: LIBS[copy.lib].name, path: copy.path, status: 'no-source', source })
      continue
    }
    result.push({ ...(await compareCopy(projectPath, copy, source, lock[lockKey(copy, index)])), primary: index === 0 })
  }
  return result
}

/* ─── Update / reverse ────────────────────────────────────────── */

async function stripCacheVersions(target, job) {
  if (!fs.existsSync(target)) return
  const files = fs.statSync(target).isDirectory()
    ? walkAll(target).filter(f => TEXT_EXT.test(f)).map(f => path.join(target, f))
    : (TEXT_EXT.test(target) ? [target] : [])
  let n = 0
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8')
    const stripped = text.replace(CACHE_SUFFIX, '')
    if (stripped !== text) {
      fs.writeFileSync(f, stripped)
      n++
    }
  }
  if (n) job.log(`  stripped ?v= cache suffixes in ${n} file(s)`)
}

async function copyMapping(fromRoot, fromRel, toRoot, toRel, job) {
  const from = path.join(fromRoot, fromRel)
  const to = path.join(toRoot, toRel)
  if (!fs.existsSync(from)) {
    throw new Error(`Missing: ${from}`)
  }
  if (fromRel.endsWith('/')) {
    fs.mkdirSync(to, { recursive: true })
    await job.exec('rsync', ['-a', '--delete', '--exclude', '.DS_Store', '--itemize-changes', from, to])
  } else {
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.copyFileSync(from, to)
    job.log(`  ${toRel}`)
  }
  await stripCacheVersions(to, job)
}

/** Which deploy action the changed files need (see step 8 hints) */
export function suggestAction(lib, files) {
  if (lib === 'e-dev') {
    return { action: null, why: 'e-dev runs only locally: nothing to deploy' }
  }
  if (lib === 'nodes') {
    return files.some(f => /nodes\/(cluster|runtime|primary|main)[^/]*\.js$/.test(f))
      ? { action: 'run-app', why: 'the primary process code changed (cluster/runtime): full run' }
      : { action: 'rerun-app', why: 'workers load nodes: restart them (zero downtime)' }
  }
  return { action: 'git-pull', why: 'static files only: git pull is enough' }
}

export async function updateCopy(projectPath, copyPath, lib, kind, job) {
  const copies = findCopies(projectPath).filter(c => c.lib === lib)
  const index = copies.findIndex(c => c.path === copyPath)
  if (index < 0) {
    throw new Error(`No ${lib} copy at ${copyPath}`)
  }
  const copy = copies[index]
  const source = await sourceFor(lib, kind, job.log)
  if (!source.exists) {
    throw new Error(`Source not found: ${source.path} (set the path in Settings)`)
  }
  const before = await compareCopy(projectPath, copy, source, readLock(projectPath)[lockKey(copy, index)])
  job.log(`${LIBS[lib].name}: ${source.kind === 'github' ? `github:${source.repo}` : source.path} @ ${(source.sha || '').slice(0, 7)}${source.dirty ? ' (+ uncommitted changes)' : ''} → ${copy.path}`)
  for (const m of copy.mappings) {
    await copyMapping(source.path, m.src, projectPath, m.dst, job)
  }
  const lock = readLock(projectPath)
  const sha = source.sha ? `${source.sha}${source.dirty ? '+uncommitted' : ''}` : null
  lock[lockKey(copy, index)] = {
    source: source.kind === 'github' ? `github:${source.repo}` : `local:${source.path}`,
    ref: source.branch || 'HEAD',
    sha,
    updatedAt: new Date().toISOString()
  }
  fs.writeFileSync(path.join(projectPath, 'vendor.lock.json'), JSON.stringify(lock, null, 2) + '\n')
  job.log('  vendor.lock.json')
  const files = [...before.diff.changed, ...before.diff.added, ...before.diff.removed]
  const suggestion = suggestAction(lib, files)
  job.log(`\n✓ ${files.length} file(s) changed. Next: commit, push, then ${suggestion.action ? `"${suggestion.action}" (${suggestion.why})` : suggestion.why}.`)
  return { files, suggestion }
}

/** project copy → the local checkout (keeps edits made in the project) */
export async function reverseCopy(projectPath, copyPath, lib, job) {
  const copy = findCopies(projectPath).find(c => c.lib === lib && c.path === copyPath)
  if (!copy) {
    throw new Error(`No ${lib} copy at ${copyPath}`)
  }
  const target = localSourcePath(lib)
  if (!fs.existsSync(target)) {
    throw new Error(`Local checkout not found: ${target}`)
  }
  job.log(`${copy.path} → ${target}`)
  for (const m of copy.mappings) {
    await copyMapping(projectPath, m.dst, target, m.src, job)
  }
  await job.exec('git', ['-C', target, 'status', '--short'])
  job.log(`\n✓ Copied back. Review and commit in ${target} (git -C "${target}" diff).`)
}

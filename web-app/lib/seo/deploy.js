import fs from 'fs'
import path from 'path'

import { git } from '#web-app/lib/exec.js'
import { HttpError } from '#web-app/lib/http.js'
import { startJob } from '#web-app/lib/jobs.js'
import { listScripts } from '#web-app/lib/scripts.js'
import { updateSeoConfig } from '#web-app/lib/seo/pages.js'
import { urlsToSubmit } from '#web-app/lib/seo/snapshots.js'
import * as IndexNow from '#web-app/lib/seo/indexnow.js'
import { gitState, seoPaths } from '#web-app/lib/seo/setup.js'
import { seoContext } from '#web-app/lib/seo/context.js'

/*
  The SEO setup's deploy: commits only what the SEO steps wrote (never anything
  else that happens to be changed or staged), pushes, and restarts the app with
  the environment's own "Restart app" script, because seoRoutes.js reads its
  page list when the app starts. Then search engines are told what changed.
*/

const GIT_ENV = { GIT_TERMINAL_PROMPT: '0' }

export function restartScript(project, env) {
  return listScripts(project.id).find(s => s.env_id === env.id && /-rerun-app\.sh$/.test(s.file)) || null
}

export async function deploySeo({ project, config, env, origin }) {
  if (!env || !origin) {
    throw new HttpError(400, 'This environment has no domain yet: set it in Setup → step 2.')
  }
  const script = restartScript(project, env)
  if (!script || !fs.existsSync(path.join(project.path, script.file))) {
    throw new HttpError(400, `No Restart app script for ${env.name}: generate the scripts in Setup → step 1.`)
  }
  const searchEnv = seoContext(project.id) // the environment SEO is about (prod by default)
  const state = await gitState(project, config)
  const branch = env.git_branch || 'main'
  if (state.branch !== branch) {
    throw new HttpError(400, `The project is on branch ${state.branch}, but ${env.name} deploys ${branch}. Switch to ${branch} first.`)
  }
  return startJob({
    projectId: project.id,
    envId: env.id,
    action: 'seo-deploy',
    title: `${env.name}: deploy SEO changes`,
    work: async (log, j) => {
      const candidates = (await seoPaths(project, config)).filter(p => fs.existsSync(path.join(project.path, p)))
      const paths = []
      for (const p of candidates) {
        if (await git(project.path, 'check-ignore', '-q', p) === null) paths.push(p)
        else log(`ℹ ${p} is ignored by .gitignore, so it stays out of the commit`)
      }
      if (paths.length) {
        await j.exec('git', ['add', '--', ...paths], { cwd: project.path })
        const staged = await git(project.path, 'diff', '--cached', '--name-only', '--', ...paths)
        if (staged) {
          log(`Committing ${staged.split('\n').length} file(s):\n${staged}`)
          await j.exec('git', ['commit', '-m', 'SEO: update pages, robots.txt, sitemap.xml and snapshots (deployer)', '--', ...paths], { cwd: project.path })
        } else {
          log('Nothing new to commit.')
        }
      }
      const ahead = await git(project.path, 'rev-list', '--count', '@{u}..HEAD')
      if (ahead === null || Number(ahead) > 0) {
        await j.exec('git', ['push', 'origin', branch], { cwd: project.path, env: GIT_ENV })
      } else {
        log('Already pushed.')
      }
      log(`\n$ ./${script.file}`)
      await j.exec('bash', [path.join(project.path, script.file)], { cwd: project.path, quiet: true, env: { DEPLOYER: '1', TERM: 'dumb' } })
      log('')
      if (searchEnv.env && searchEnv.env.id === env.id) {
        await notifySearchEngines({ project, config, origin, log })
      } else {
        log(`ℹ IndexNow: search engines are told about ${searchEnv.env ? searchEnv.env.name : 'the production environment'} only, not ${env.name}.`)
      }
    }
  })
}

async function liveKey(origin, key) {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const res = await fetch(`${origin}/${key}.txt`, { signal: AbortSignal.timeout(6000) })
      if (res.ok && (await res.text()).trim() === key) return true
    } catch {
      // not answering yet
    }
    await new Promise(resolve => setTimeout(resolve, 5000)) // the app may still be restarting
  }
  return false
}

/**
 * IndexNow after a deploy: the public pages whose files changed since the last
 * submission (all of them the first time). Never fails the deploy it follows.
 */
export async function notifySearchEngines({ project, config, origin, log }) {
  try {
    if (!config.indexnowKey || config.autoIndexNow === false) return
    if (!await liveKey(origin, config.indexnowKey)) {
      log('ℹ IndexNow: the key file isn\'t live yet (SEO setup → step 4 writes it), so search engines weren\'t told.')
      return
    }
    const head = await git(project.path, 'rev-parse', 'HEAD')
    if (config.indexnowLastCommit === head) {
      log('IndexNow: no page changed since the last submission.')
      return
    }
    let urls = await urlsToSubmit(project.path, config, origin, config.indexnowLastCommit || null)
    if (urls === null) urls = await urlsToSubmit(project.path, config, origin)
    if (urls.length) {
      const result = await IndexNow.submit({ host: new URL(origin).hostname, key: config.indexnowKey, urls })
      log(`IndexNow: ${result.status} ${result.message} · ${urls.length} page(s) sent to Bing, Yandex, Seznam, Naver and Yep`)
      if (result.status < 200 || result.status >= 300) return
    } else {
      log('IndexNow: no public page changed.')
    }
    updateSeoConfig(project.id, { indexnowLastCommit: head })
  } catch (error) {
    log(`ℹ IndexNow: ${error.message}`)
  }
}

export function installPlaywright(project) {
  return startJob({
    projectId: project.id,
    action: 'seo-playwright',
    title: 'Install Playwright (for snapshots)',
    work: async (log, j) => {
      await j.exec('npm', ['install', '--save-dev', 'playwright'], { cwd: project.path })
      await j.exec('npx', ['playwright', 'install', 'chromium'], { cwd: project.path })
      log('\nPlaywright is ready. package.json changed: it goes out with the next deploy.')
    }
  })
}

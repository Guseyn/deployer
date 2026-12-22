import { getProject, listEnvironments } from '#web-app/lib/state.js'
import { seoConfig } from '#web-app/lib/seo/pages.js'

/** SEO works on one environment's domain: ?env=, else the one saved in the SEO config, else prod */
export function seoContext(id, envId) {
  const project = getProject(id)
  const config = seoConfig(project)
  const envs = listEnvironments(project.id)
  const env = envs.find(e => e.id === Number(envId)) ||
    envs.find(e => e.id === config.envId) ||
    envs.find(e => e.name === 'prod' && e.domain) ||
    envs.find(e => e.domain) || null
  return { project, config, envs, env, origin: env && env.domain ? `https://${env.domain}` : null }
}

import endpoint from '#nodes/endpoint.js'
import src from '#nodes/src.js'

/* ──────────────────────────────────────────────────────────────── */
/* API (one module per area in web-app/api)                         */
/* ──────────────────────────────────────────────────────────────── */
import getHealth from '#web-app/api/getHealth.js'
import projects from '#web-app/api/projects.js'
import envs from '#web-app/api/envs.js'
import setup from '#web-app/api/setup.js'
import scripts from '#web-app/api/scripts.js'
import remote from '#web-app/api/remote.js'
import database from '#web-app/api/database.js'
import jobs from '#web-app/api/jobs.js'
import settings from '#web-app/api/settings.js'
import libraries from '#web-app/api/libraries.js'
import seo from '#web-app/api/seo.js'
import keywords from '#web-app/api/keywords.js'

const STATIC_FOLDER = './web-app/static'
const NOT_FOUND_PAGE = './web-app/static/html/404.html'

/**
 * All routes of the deployer. Query names must be listed in the pattern (nodes only passes those).
 * Mutating endpoints are guarded in lib/http.js (local origin + x-deployer header).
 *
 * @param {any} config
 */
export default async function routes(config) {
  const api = [
    endpoint('/health', 'GET', getHealth),

    // Settings
    endpoint('/api/settings', 'GET', settings.get),
    endpoint('/api/settings', 'PUT', settings.save),

    // Projects
    endpoint('/api/projects', 'GET', projects.list),
    endpoint('/api/projects', 'POST', projects.add),
    endpoint('/api/pick/folder', 'POST', projects.pickFolder),
    endpoint('/api/projects/:id', 'GET', projects.get),
    endpoint('/api/projects/:id', 'PATCH', projects.rename),
    endpoint('/api/projects/:id', 'DELETE', projects.remove),
    endpoint('/api/projects/:id/check', 'POST', projects.check),

    // Environments
    endpoint('/api/projects/:id/envs', 'GET', envs.list),
    endpoint('/api/projects/:id/envs', 'POST', envs.create),
    endpoint('/api/projects/:id/envs/pick-file', 'POST', envs.pickFile),
    endpoint('/api/projects/:id/envs/plan', 'POST', envs.plan),
    endpoint('/api/envs/:id', 'GET', envs.get),
    endpoint('/api/envs/:id', 'PATCH', envs.update),
    endpoint('/api/envs/:id', 'DELETE', envs.remove),
    endpoint('/api/envs/:id/config', 'GET', envs.config),
    endpoint('/api/envs/:id/config', 'PUT', envs.saveConfig),

    // Setup checklist
    endpoint('/api/envs/:id/setup', 'GET', setup.checklist),
    endpoint('/api/envs/:id/setup/:item/mark', 'POST', setup.mark),
    endpoint('/api/envs/:id/setup/droplet/test', 'POST', setup.testDroplet),
    endpoint('/api/envs/:id/setup/scripts/plan?actions', 'GET', setup.scriptsPlan),
    endpoint('/api/envs/:id/setup/scripts/write', 'POST', setup.scriptsWrite),
    endpoint('/api/envs/:id/setup/domain', 'POST', setup.saveDomain),
    endpoint('/api/envs/:id/setup/dns', 'POST', setup.checkDns),
    endpoint('/api/envs/:id/setup/ssh', 'POST', setup.setupSsh),
    endpoint('/api/envs/:id/setup/ssh/test', 'POST', setup.testSsh),
    endpoint('/api/envs/:id/setup/git', 'POST', setup.setupGit),
    endpoint('/api/envs/:id/setup/git/gh-add', 'POST', setup.ghAddKey),
    endpoint('/api/envs/:id/setup/compose/plan', 'GET', setup.composePlan),
    endpoint('/api/envs/:id/setup/compose/write', 'POST', setup.composeWrite),
    endpoint('/api/envs/:id/setup/run', 'POST', setup.runApp),
    endpoint('/api/envs/:id/setup/run/check', 'POST', setup.checkApp),
    endpoint('/api/envs/:id/setup/certificate', 'POST', setup.runCertbot),
    endpoint('/api/envs/:id/setup/certificate/check', 'POST', setup.checkCertificate),

    // Remote scripts
    endpoint('/api/projects/:id/scripts?env', 'GET', scripts.list),
    endpoint('/api/projects/:id/scripts', 'POST', scripts.add),
    endpoint('/api/projects/:id/scripts/pick-file', 'POST', scripts.pickFile),
    endpoint('/api/projects/:id/script-runs?env', 'GET', scripts.runs),
    endpoint('/api/scripts/:sid', 'GET', scripts.view),
    endpoint('/api/scripts/:sid', 'PATCH', scripts.rename),
    endpoint('/api/scripts/:sid', 'DELETE', scripts.remove),
    endpoint('/api/scripts/:sid/run', 'POST', scripts.run),

    // Logs / Processes / Certificate (over SSH)
    endpoint('/api/envs/:id/logs?lines&search&errorsOnly', 'GET', remote.logs),
    endpoint('/api/envs/:id/logs/setup-plan', 'GET', remote.logSetupPlan),
    endpoint('/api/envs/:id/logs/setup', 'POST', remote.logSetup),
    endpoint('/api/envs/:id/processes', 'GET', remote.processes),
    endpoint('/api/envs/:id/certificates', 'GET', remote.certificates),

    // Database (through an SSH tunnel)
    endpoint('/api/envs/:id/db', 'GET', database.info),
    endpoint('/api/envs/:id/db/test', 'POST', database.test),
    endpoint('/api/envs/:id/db/save', 'POST', database.save),
    endpoint('/api/envs/:id/db/tables', 'GET', database.tables),
    endpoint('/api/envs/:id/db/tables/:table?page&size&k&v', 'GET', database.rows),
    endpoint('/api/envs/:id/db/migrations', 'GET', database.migrations),
    endpoint('/api/envs/:id/db/migration-system', 'GET', database.migrationSystemPlan),
    endpoint('/api/envs/:id/db/migration-system', 'POST', database.migrationSystemWrite),

    // Libraries (nodes, EHTML, e-ui, e-dev); project id 0 = the deployer itself
    endpoint('/api/libraries/sources', 'GET', libraries.sources),
    endpoint('/api/libraries/sources/fetch', 'POST', libraries.fetchSources),
    endpoint('/api/libraries/matrix', 'GET', libraries.matrix),
    endpoint('/api/libraries/update-many', 'POST', libraries.updateMany),
    endpoint('/api/projects/:id/libraries?source', 'GET', libraries.project),
    endpoint('/api/projects/:id/libraries/update', 'POST', libraries.update),
    endpoint('/api/projects/:id/libraries/reverse', 'POST', libraries.reverse),

    // SEO (?env: the environment whose domain the live checks use)
    endpoint('/api/projects/:id/seo?env', 'GET', seo.get),
    endpoint('/api/projects/:id/seo?env', 'PUT', seo.save),
    endpoint('/api/projects/:id/seo/audit?env', 'GET', seo.lastAudit),
    endpoint('/api/projects/:id/seo/audit?env', 'POST', seo.audit),
    endpoint('/api/projects/:id/seo/plan?env', 'GET', seo.plan),
    endpoint('/api/projects/:id/seo/write?env', 'POST', seo.write),
    endpoint('/api/projects/:id/seo/head?file&env', 'GET', seo.head),
    endpoint('/api/projects/:id/seo/head?env', 'PUT', seo.saveHead),
    endpoint('/api/projects/:id/seo/social?file&env', 'GET', seo.social),
    endpoint('/api/projects/:id/seo/asset?path', 'GET', seo.asset),
    endpoint('/api/projects/:id/seo/prerender?env', 'POST', seo.prerender),
    endpoint('/api/projects/:id/seo/indexnow/key?env', 'POST', seo.indexnowKey),
    endpoint('/api/projects/:id/seo/indexnow/submit?env', 'POST', seo.indexnowSubmit),
    endpoint('/api/projects/:id/seo/verify?env', 'POST', seo.verify),

    // Keywords
    endpoint('/api/projects/:id/keywords?env', 'GET', keywords.list),
    endpoint('/api/projects/:id/keywords', 'POST', keywords.add),
    endpoint('/api/keywords/:kid', 'PATCH', keywords.update),
    endpoint('/api/keywords/:kid', 'DELETE', keywords.remove),
    endpoint('/api/projects/:id/keywords/ideas?seed&depth', 'GET', keywords.ideas),
    endpoint('/api/projects/:id/keywords/onpage?env', 'GET', keywords.onPage),
    endpoint('/api/projects/:id/keywords/links?env', 'GET', keywords.links),
    endpoint('/api/projects/:id/keywords/opportunities?days', 'GET', keywords.opportunities),
    endpoint('/api/projects/:id/keywords/queries?days', 'GET', keywords.queries),
    endpoint('/api/projects/:id/keywords/sync?env', 'POST', keywords.sync),
    endpoint('/api/seo/gsc/connect', 'POST', keywords.connectGsc),

    // Jobs
    endpoint('/api/jobs?env&project', 'GET', jobs.list),
    endpoint('/api/jobs/:id', 'GET', jobs.get),
    endpoint('/api/jobs/:id/log', 'GET', jobs.log),
    endpoint('/api/jobs/:id/stream', 'GET', jobs.stream),
    endpoint('/api/jobs/:id/cancel', 'POST', jobs.cancel)
  ]

  // e-dev: Alt + click any element to open its source line (?dev=true)
  if (config.env === 'local') {
    const { default: eDevApi } = await import('#web-app/api/e-dev/routes.js')
    api.push(...eDevApi(config))
  }

  return {
    indexFile: `${STATIC_FOLDER}/html/index.html`,
    api,
    static: [
      src(/^\/(css|js|images|font|md|xml|html)\//, {
        baseFolder: STATIC_FOLDER,
        useGzip: true,
        useCache: config.useCache,
        cacheControl: config.cacheControl,
        fileNotFound: NOT_FOUND_PAGE
      })
    ]
  }
}

import { handler, required, HttpError } from '#web-app/lib/http.js'
import { getProject, listProjects } from '#web-app/lib/state.js'
import { startJob } from '#web-app/lib/jobs.js'
import { run, now } from '#web-app/db/open.js'
import { LIBS, localSourceInfo, fetchSources, projectLibraries, updateCopy, reverseCopy } from '#web-app/lib/vendor.js'
import { collapseHome } from '#web-app/lib/exec.js'

// Project id 0 is the deployer itself, so its own libraries can be kept current too.
const SELF = { id: 0, name: 'deployer (this app)', path: process.cwd() }

// Library copies are looked up in the folder that was added (an app in a repo with several apps
// only sees its own copies, and keeps its own vendor.lock.json)
const dirOf = (project) => project.folder || project.path

function projectOf(id) {
  if (String(id) === '0') {
    return SELF
  }
  return getProject(id)
}

function kindOf(source) {
  if (source && !['local', 'github'].includes(source)) {
    throw new HttpError(400, 'source must be local or github')
  }
  return source || 'local'
}

function remember(projectId, libs) {
  if (!projectId) return
  run('DELETE FROM libraries WHERE project_id = ?', projectId)
  for (const l of libs) {
    run('INSERT INTO libraries (project_id, lib, path_in_project, source, sha, status, summary_json, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      projectId, l.lib, l.path, l.source ? l.source.kind : null, l.source ? l.source.sha : null, l.status,
      JSON.stringify({ diff: l.diff ? l.diff.count : null, edited: l.edited ? l.edited.count : null }), now())
  }
}

function summarize(l) {
  return {
    lib: l.lib,
    name: l.name,
    path: l.path,
    primary: l.primary,
    status: l.status,
    diffCount: l.diff ? l.diff.count : null,
    editedCount: l.edited ? l.edited.count : null,
    uncommittedInProject: l.uncommittedInProject
  }
}

export default {
  sources: handler(async () => {
    const list = await Promise.all(Object.keys(LIBS).map(localSourceInfo))
    return list.map(s => ({ ...s, name: LIBS[s.lib].name, repo: LIBS[s.lib].repo, displayPath: collapseHome(s.path) }))
  }),

  fetchSources: handler(() => fetchSources()),

  project: handler(async ({ params, queries }) => {
    const project = projectOf(params.id)
    const libs = await projectLibraries(dirOf(project), kindOf(queries.source))
    if (kindOf(queries.source) === 'local') {
      remember(project.id, libs)
    }
    return { project: { id: project.id, name: project.name, path: collapseHome(dirOf(project)) }, libraries: libs }
  }),

  matrix: handler(async () => {
    const projects = [SELF, ...listProjects()]
    const rows = []
    for (const p of projects) {
      try {
        const libs = await projectLibraries(dirOf(p), 'local')
        remember(p.id, libs)
        rows.push({ id: p.id, name: p.name, path: collapseHome(dirOf(p)), libraries: libs.map(summarize) })
      } catch (error) {
        rows.push({ id: p.id, name: p.name, path: collapseHome(dirOf(p)), error: error.message, libraries: [] })
      }
    }
    return rows
  }),

  update: handler(({ params, body }) => {
    required(body, 'lib', 'path')
    const project = projectOf(params.id)
    if (!LIBS[body.lib]) {
      throw new HttpError(400, `Unknown library ${body.lib}`)
    }
    const kind = kindOf(body.source)
    const job = startJob({
      projectId: project.id || null,
      action: 'library-update',
      title: `Update ${LIBS[body.lib].name} in ${project.name} (${body.path}) from ${kind}`,
      work: (log, j) => updateCopy(dirOf(project), body.path, body.lib, kind, j)
    })
    return { job }
  }),

  reverse: handler(({ params, body }) => {
    required(body, 'lib', 'path')
    const project = projectOf(params.id)
    if (!LIBS[body.lib]) {
      throw new HttpError(400, `Unknown library ${body.lib}`)
    }
    const job = startJob({
      projectId: project.id || null,
      action: 'library-reverse',
      title: `Copy ${LIBS[body.lib].name} from ${project.name} back to the local checkout`,
      work: (log, j) => reverseCopy(dirOf(project), body.path, body.lib, j)
    })
    return { job }
  }),

  /** One job for many (project, library copy) pairs from the "update all" matrix */
  updateMany: handler(({ body }) => {
    required(body, 'items')
    const kind = kindOf(body.source)
    const items = body.items.map(i => ({ ...i, project: projectOf(i.projectId) }))
    for (const i of items) {
      if (!LIBS[i.lib]) throw new HttpError(400, `Unknown library ${i.lib}`)
    }
    const job = startJob({
      action: 'library-update-many',
      title: `Update ${items.length} library copies from ${kind}`,
      work: async (log, j) => {
        const failed = []
        for (const i of items) {
          log(`\n── ${i.project.name} · ${LIBS[i.lib].name} · ${i.path}`)
          try {
            await updateCopy(dirOf(i.project), i.path, i.lib, kind, j)
          } catch (error) {
            log(`✖ ${error.message}`)
            failed.push(`${i.project.name}/${i.lib}`)
          }
        }
        if (failed.length) {
          throw new Error(`Failed: ${failed.join(', ')}`)
        }
      }
    })
    return { job }
  })
}

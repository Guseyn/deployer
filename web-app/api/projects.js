import os from 'os'
import path from 'path'

import { handler, required, HttpError } from '#web-app/lib/http.js'
import { run, getSetting } from '#web-app/db/open.js'
import { expandHome, collapseHome } from '#web-app/lib/exec.js'
import { chooseFolder } from '#web-app/lib/pick.js'
import {
  listProjects, getProject, addProject, removeProject, listEnvironments, detectedOf, defaultAppDir
} from '#web-app/lib/state.js'
import { checkProject } from '#web-app/lib/scan.js'
import { getChecklist } from '#web-app/lib/checklist.js'

function envSummary(project, env) {
  const checklist = getChecklist(env.id)
  return {
    id: env.id,
    name: env.name,
    domain: env.domain,
    host: env.droplet_ip,
    progress: checklist.percent,
    done: checklist.done,
    total: checklist.total
  }
}

export function projectView(project) {
  const detected = detectedOf(project) || {}
  return {
    id: project.id,
    name: project.display_name || project.name,
    folderName: project.name,
    folder: project.folder,
    displayPath: collapseHome(project.folder),
    runsFrom: project.sub ? collapseHome(project.path) : null,
    sub: project.sub,
    workDir: project.work_dir,
    repoUrl: project.repo_url,
    branch: project.branch,
    envDir: project.env_dir,
    defaultAppDir: defaultAppDir(project),
    isNodesApp: Boolean(detected.isNodesApp),
    environments: listEnvironments(project.id).map(env => envSummary(project, env))
  }
}

export default {
  list: handler(() => listProjects().map(projectView)),

  get: handler(({ params }) => projectView(getProject(params.id))),

  /** Opens Finder's "choose folder" on this Mac; returns { path } or { cancelled } */
  pickFolder: handler(async () => {
    const picked = await chooseFolder({
      prompt: 'Choose the project folder (the repository, or the folder of one app inside it)',
      defaultLocation: expandHome(getSetting('projects_dir') || '') || path.join(os.homedir(), 'my-projects')
    })
    return picked ? { path: picked, displayPath: collapseHome(picked) } : { cancelled: true }
  }),

  /** Adds a folder and runs "Check Project" on it */
  add: handler(async ({ body }) => {
    required(body, 'path')
    const project = await addProject(expandHome(String(body.path).trim()))
    const scan = await checkProject(project.id)
    return { project: projectView(getProject(project.id)), scan }
  }),

  check: handler(async ({ params }) => {
    const scan = await checkProject(params.id)
    return { project: projectView(getProject(params.id)), scan }
  }),

  rename: handler(({ params, body }) => {
    const project = getProject(params.id)
    const name = String(body.name || '').trim()
    if (name.length > 80) {
      throw new HttpError(400, 'Name is too long')
    }
    run('UPDATE projects SET display_name = ? WHERE id = ?', name || null, project.id)
    return projectView(getProject(project.id))
  }),

  // Removes the project from the deployer only (its folder and files stay as they are)
  remove: handler(({ params }) => {
    getProject(params.id)
    removeProject(params.id)
    return { removed: true }
  })
}

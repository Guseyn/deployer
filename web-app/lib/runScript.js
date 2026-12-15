import fs from 'fs'
import path from 'path'

import { run, now } from '#web-app/db/open.js'
import { HttpError } from '#web-app/lib/http.js'
import { startJob, jobRow } from '#web-app/lib/jobs.js'

/**
 * Runs a remote-*.sh script as a job (live log in the UI) and records it in script_runs.
 *   secretEnv: values passed to the script's environment and masked in the log (e.g. a password)
 *   extraEnv: other environment variables (e.g. CERTBOT_MODE)
 *   after(log, outputText): runs when the script succeeded (outputText = the whole job log)
 *   onError(log, outputText, error): runs when it failed
 */
export function runScriptFile({ project, env = null, script, secretEnv = {}, extraEnv = {}, after, onError }) {
  const abs = path.join(project.path, script.file)
  if (!fs.existsSync(abs)) {
    throw new HttpError(404, `${script.file} doesn't exist (generate it first)`)
  }
  const job = startJob({
    projectId: project.id,
    envId: env ? env.id : null,
    action: `script:${script.file}`,
    title: `${env ? env.name + ': ' : ''}${script.display_name}`,
    work: async (log, j) => {
      log(`$ ./${script.file}`)
      const output = () => {
        const row = jobRow(j.id)
        return row && fs.existsSync(row.log_path) ? fs.readFileSync(row.log_path, 'utf-8') : ''
      }
      try {
        await j.exec('bash', [abs], {
          cwd: project.path,
          quiet: true,
          env: { ...extraEnv, ...secretEnv, DEPLOYER: '1', TERM: 'dumb' },
          redact: Object.values(secretEnv)
        })
      } catch (error) {
        if (onError) {
          await onError(log, output(), error)
        }
        throw error
      }
      if (after) {
        await after(log, output())
      }
    }
  })
  run(
    'INSERT INTO script_runs (script_id, project_id, env_id, job_id, display_name, file, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    script.id || null, project.id, env ? env.id : null, job.id, script.display_name, script.file, now()
  )
  return job
}

import fs from 'fs'

import { handler, HttpError } from '#web-app/lib/http.js'
import { jobRow, cancelJob } from '#web-app/lib/jobs.js'
import { openSse, followFile } from '#web-app/lib/sse.js'
import { all } from '#web-app/db/open.js'

export default {
  list: handler(({ queries }) => {
    if (queries.env) {
      return all('SELECT * FROM jobs WHERE env_id = ? ORDER BY id DESC LIMIT 50', Number(queries.env))
    }
    if (queries.project) {
      return all('SELECT * FROM jobs WHERE project_id = ? ORDER BY id DESC LIMIT 50', Number(queries.project))
    }
    return all('SELECT * FROM jobs ORDER BY id DESC LIMIT 50')
  }),

  get: handler(({ params }) => {
    const job = jobRow(params.id)
    if (!job) {
      throw new HttpError(404, 'Job not found')
    }
    return job
  }),

  log: handler(({ params }) => {
    const job = jobRow(params.id)
    if (!job) {
      throw new HttpError(404, 'Job not found')
    }
    return { job, text: fs.existsSync(job.log_path) ? fs.readFileSync(job.log_path, 'utf-8') : '' }
  }),

  // SSE: `log` events with new text, then one `done` event with the final job row
  stream: ({ stream, params }) => {
    const job = jobRow(params.id)
    if (!job) {
      stream.respond({ ':status': 404 })
      stream.end()
      return
    }
    const sse = openSse(stream)
    sse.send('job', job)
    followFile(sse, job.log_path, {
      isDone: () => {
        const current = jobRow(job.id)
        return !current || current.status !== 'running'
      },
      onDone: () => {
        sse.send('done', jobRow(job.id))
        setTimeout(() => sse.close(), 200)
      }
    })
  },

  cancel: handler(({ params }) => {
    return { cancelled: cancelJob(params.id) }
  })
}

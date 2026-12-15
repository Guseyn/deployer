import fs from 'fs'

import runtime from '#nodes/runtime.js'

import migrate from '#web-app/runners/migrate.js'
import { markInterruptedJobs } from '#web-app/lib/jobs.js'

const txtLogo = fs.readFileSync('./web-app/logo.txt', 'utf-8')
const version = JSON.parse(fs.readFileSync('./package.json', 'utf-8')).version

runtime.log(
  `\x1b[33m${txtLogo}\n\n` +
  ` version: ${version}\n` +
  ` local only: https://${runtime.config.host}:${runtime.config.port}\x1b[0m`
)

/* ──────────────────────────────────────────────────────────────── */
/* DATABASE                                                         */
/* ──────────────────────────────────────────────────────────────── */
migrate(runtime.log)

// Jobs that were running when the deployer stopped can't be resumed
markInterruptedJobs()

// Deployer in the terminal: the same EHTML + e-ui, rendered by TermDOM.
//
// This file only boots: it makes sure the deployer server runs, plays the
// browser (TermDOM's window as the global object, plus the web APIs TermDOM
// lacks), loads EHTML, e-ui and the term-* elements, and puts
// terminal/html/shell.html into the document. From there <term-app> drives
// the app. See terminal/README.md.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { TermDOM, installGlobals } from '#termdom/index.js'
import ensureServer from '#term/server.js'
import trustCertificate from '#term/platform/tls.js'
import installWindow from '#term/platform/window.js'
import installStorage from '#term/platform/storage.js'
import installXMLHttpRequest from '#term/platform/xhr.js'
import installEventSource from '#term/platform/event-source.js'
import installNavigationTiming from '#term/platform/performance.js'

process.chdir(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'))

const config = JSON.parse(fs.readFileSync('web-app/env/local.json', 'utf8'))
const origin = `https://${config.host}:${config.port}`

trustCertificate(config.cert)
const server = await ensureServer(origin, {
  onDown: message => globalThis.toast && globalThis.toast('error', message, 8),
  onRestart: message => {
    if (globalThis.toast) {
      globalThis.toast('success', message)
      globalThis.location.reload()
    }
  }
})

const term = new TermDOM({
  url: `${origin}/`,
  scripting: 'enabled',
  failFast: process.env.TERM_FAIL_FAST === '1'
})

// The browser: TermDOM's window as the global object, plus the web APIs
// EHTML and e-ui use that TermDOM does not have.
installGlobals(term)
installWindow()
installStorage('data/terminal-storage.json')
installXMLHttpRequest()
installEventSource()
installNavigationTiming()

// Uncaught errors of the pages go to a file, not over the screen.
function logError(error) {
  const text = error && error.stack ? error.stack : String(error)
  fs.mkdirSync('data', { recursive: true })
  fs.appendFileSync('data/terminal-errors.log', `${new Date().toISOString()} ${text}\n`)
}
window.addEventListener('error', event => {
  event.preventDefault()
  logError(event.error || event.message)
})
window.addEventListener('unhandledrejection', event => {
  event.preventDefault()
  logError(event.reason)
})

// Dynamic imports: they read the globals above when they load.
await import('#ehtml/main')
await import('#e-ui/e-dialog.js')
await import('#e-ui/e-confirm.js')
await import('#e-ui/e-toast.js')
await import('#e-ui/e-kbd.js')
await import('#term/actions.js')
await import('#term/elements/term-app.js')
await import('#term/elements/term-job-log.js')
await import('#term/elements/term-toast.js')
await import('#term/elements/term-arrows.js')
await import('#term/elements/term-back.js')
await import('#term/elements/term-project.js')
await import('#term/elements/term-review.js')
await import('#term/elements/term-auto-refresh.js')
await import('#term/elements/term-spinner.js')
await import('#term/elements/term-details-keys.js')
await import('#term/elements/term-copy.js')


let quitting = false
async function quit(code = 0) {
  if (quitting) {
    return
  }
  quitting = true
  // The server first: dispose() waits on the terminal, which may be gone.
  server.stop()
  await Promise.race([term.dispose(), new Promise(resolve => setTimeout(resolve, 2000))])
  process.exit(code)
}
window.addEventListener('term:quit', () => quit(0))
process.on('SIGTERM', () => quit(0))
process.on('SIGHUP', () => quit(0))

// Fullscreen (the alternate screen) before anything is drawn: a frame drawn
// on the normal screen would stay in the shell's scrollback after quit.
await term.attach()
await document.documentElement.requestFullscreen()

const style = document.createElement('style')
style.textContent = fs.readFileSync('terminal/css/terminal.css', 'utf8')
document.head.appendChild(style)
document.body.innerHTML = fs.readFileSync('terminal/html/shell.html', 'utf8')

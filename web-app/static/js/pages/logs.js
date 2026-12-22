// Logs page: output.log of the app (on the server, or inside the container), like Super Admin → Logs.

let logsTimer = null
let logsLoading = false

window.pageInit = async ({ root }) => {
  root.querySelector('[data-lines]').onchange = () => loadLogs()
  root.querySelector('[data-errors]').onchange = () => loadLogs()
  root.querySelector('[data-search]').onkeydown = (e) => { if (e.key === 'Enter') loadLogs() }
  root.querySelector('[data-auto]').onchange = (e) => {
    clearInterval(logsTimer)
    if (e.target.checked) logsTimer = setInterval(() => loadLogs(null, { quietErrors: true }), 5000)
  }
  await loadLogs()
}

const ERROR_LINE = /\b(error|err!|exception|fatal|unhandled|uncaught|ECONN\w+|EADDRINUSE)\b/i

function renderLines(lines, search) {
  const term = search ? search.toLowerCase() : ''
  return lines.map(line => {
    let html = h(line)
    if (term) {
      const lower = line.toLowerCase()
      let out = ''
      let i = 0
      let j
      while ((j = lower.indexOf(term, i)) !== -1) {
        out += h(line.slice(i, j)) + `<mark>${h(line.slice(j, j + term.length))}</mark>`
        i = j + term.length
      }
      html = out + h(line.slice(i))
    }
    return ERROR_LINE.test(line) ? `<span data-elm="err">${html}</span>` : html
  }).join('\n')
}

async function loadLogs(button, { quietErrors = false } = {}) {
  if (logsLoading) return
  logsLoading = true
  if (button) button.disabled = true
  const root = Shell.root
  const box = root.querySelector('[data-log-box]')
  const meta = root.querySelector('[data-log-meta]')
  const notice = root.querySelector('[data-log-notice]')
  const lines = root.querySelector('[data-lines]').value
  const search = root.querySelector('[data-search]').value.trim()
  const errorsOnly = root.querySelector('[data-errors]').checked
  try {
    const q = `lines=${encodeURIComponent(lines)}&errorsOnly=${errorsOnly}${search ? `&search=${encodeURIComponent(search)}` : ''}`
    const result = await api('GET', `/api/envs/${Shell.env.id}/logs?${q}`)
    const stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 40 || box.textContent === 'Loading…'
    if (!result.exists) {
      meta.textContent = result.container ? `Container ${result.container.name}: ${result.container.status}` : ''
      notice.innerHTML = `
        <div data-notice="warn" style="display:flex;flex-wrap:wrap;gap:var(--e-spacing-md);align-items:center">
          <span style="flex:1">No <code>output.log</code> on the server or in the container. nodes apps write it when <code>primary.js</code> passes <code>logFile</code>; the compose file should mount it so it survives rebuilds.</span>
          <button data-primary onclick="setupLogFile(this)">Set up log file</button>
        </div>`
      box.textContent = result.lines.length ? result.lines.join('\n') : '(nothing to show)'
    } else {
      notice.innerHTML = result.source === 'container'
        ? `<div data-notice>Reading <code>${h(result.file)}</code> inside the container: it's lost on rebuild. <button data-ghost onclick="setupLogFile(this)">Keep it on the server</button></div>`
        : result.source === 'docker'
          ? `<div data-notice>The app writes no <code>output.log</code>, so this is what the container printed (<code>docker logs</code>): it's lost when the container is recreated. nodes apps write <code>output.log</code> when <code>cluster()</code> gets <code>logFile</code>. <button data-ghost onclick="setupLogFile(this)">Set up log file</button></div>`
          : ''
      meta.innerHTML = [
        `<span data-mono>${h(result.source === 'docker' ? `docker logs ${result.file}` : result.file)}</span>`,
        result.sizeInBytes !== undefined ? formatBytes(result.sizeInBytes) : null,
        result.linesCount !== undefined ? `${result.linesCount.toLocaleString()} lines` : null,
        result.modifiedAt ? `modified ${timeAgo(result.modifiedAt)}` : null,
        result.container ? `container ${h(result.container.name)}: ${h(result.container.status)}` : null
      ].filter(Boolean).join(' · ')
      box.innerHTML = result.lines.length ? renderLines(result.lines, search) : (search || errorsOnly ? '(no matching lines)' : '(empty)')
    }
    if (stick) box.scrollTop = box.scrollHeight
  } catch (error) {
    if (!quietErrors) showErrorToast(error.message)
    if (box.textContent === 'Loading…') box.textContent = error.message
  } finally {
    logsLoading = false
    if (button) button.disabled = false
  }
}

function setupLogFile(button) {
  return busy(button, async () => {
    const plan = await apiOrToast('GET', `/api/envs/${Shell.env.id}/logs/setup-plan`)
    if (!plan) return
    const notes = [...plan.notes]
    if (!plan.appWritesLogFile) {
      notes.unshift("primary.js doesn't seem to pass logFile to nodes yet: add logFile: './output.log' to its cluster/runtime options, or the file stays empty.")
    }
    const paths = await reviewChanges({
      title: 'Set up output.log',
      intro: 'A small script creates output.log in the app folder on the server; the compose file mounts it into the container.',
      files: plan.files,
      notes,
      confirmText: 'Write and run'
    })
    if (paths === null) return
    const result = await apiOrToast('POST', `/api/envs/${Shell.env.id}/logs/setup`, { paths })
    if (result && result.job) {
      openJob(result.job.id, { onDone: () => loadLogs() })
    } else if (result) {
      showSuccessToast('Files written')
    }
  })
}

Object.assign(window, { loadLogs, setupLogFile })

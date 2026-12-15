// Shared helpers for deployer pages (plain globals, so EHTML actions can call them).

// URL query params for EHTML expressions, e.g. data-src="${'/api/projects/' + urlParams.id}"
window.urlParams = Object.fromEntries(new URLSearchParams(location.search))

// Every mutating request carries x-deployer: 1 (checked on the server, see web-app/lib/http.js).
window.deployerHeaders = { 'x-deployer': '1' }

async function api(method, url, body) {
  const response = await fetch(url, {
    method,
    headers: method === 'GET' ? {} : { 'content-type': 'application/json', ...window.deployerHeaders },
    body: method === 'GET' || body === undefined ? undefined : JSON.stringify(body)
  })
  let payload = null
  try {
    payload = await response.json()
  } catch {}
  if (!response.ok) {
    const message = (payload && payload.error) || `Request failed (${response.status})`
    const error = new Error(message)
    error.status = response.status
    error.payload = payload
    throw error
  }
  return payload
}

/** Calls api() and shows a toast on error; returns null when it failed. */
async function apiOrToast(method, url, body) {
  try {
    return await api(method, url, body)
  } catch (error) {
    showErrorToast(error.message)
    if (error.status === 409 && error.payload && error.payload.details && error.payload.details.jobId) {
      openJob(error.payload.details.jobId)
    }
    return null
  }
}

function toast(type, message, ms) {
  const elm = document.querySelector(`body > e-toast[data-type="${type}"]`)
  if (elm) {
    elm.open(message, ms)
  } else {
    console.log(`[${type}]`, message)
  }
  return true
}
const showErrorToast = (m, ms) => toast('error', m, ms || 8000)
const showSuccessToast = (m, ms) => toast('success', m, ms)
const showInfoToast = (m, ms) => toast('info', m, ms)

/** Returns Promise<boolean>. */
function confirmAction(message, confirmText = 'Continue', cancelText = 'Cancel') {
  return document.querySelector('e-confirm').call(message, confirmText, cancelText)
}

/** Handles an EHTML response object ({ statusCode, body }): toast on error, returns true when OK. */
function responseOk(res, successMessage) {
  if (res.statusCode >= 200 && res.statusCode < 300) {
    if (successMessage) {
      showSuccessToast(successMessage)
    }
    return true
  }
  showErrorToast((res.body && res.body.error) || `Request failed (${res.statusCode})`)
  if (res.statusCode === 409 && res.body && res.body.details && res.body.details.jobId) {
    openJob(res.body.details.jobId)
  }
  return false
}

function retrigger(selector) {
  const elm = document.querySelector(selector)
  if (elm) {
    elm.trigger()
  }
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

function timeAgo(iso) {
  if (!iso) {
    return 'never'
  }
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} d ago`
}

function copyText(text) {
  navigator.clipboard.writeText(text).then(() => showSuccessToast('Copied', 1500))
  return true
}

/* ──────────────────────────────────────────────────────────────── */
/* JOB LOG DIALOG                                                   */
/* ──────────────────────────────────────────────────────────────── */
// Follows /api/jobs/:id/stream (Server-Sent Events) into the job dialog.
// onDone(job) runs when the job finishes (e.g. to refresh the guide).
let currentJobSource = null

function openJob(jobId, { onDone, quiet = false } = {}) {
  const dialog = document.querySelector('#job-dialog')
  const pre = dialog.querySelector('[data-job-log]')
  const title = dialog.querySelector('[data-job-title]')
  const state = dialog.querySelector('[data-job-state]')
  const cancel = dialog.querySelector('[data-job-cancel]')
  pre.textContent = ''
  title.textContent = 'Job'
  state.textContent = 'running…'
  state.setAttribute('data-state', 'running')
  cancel.style.display = ''
  cancel.onclick = async () => {
    if (await confirmAction('Stop this job? Whatever it already did on the server stays done.', 'Stop job')) {
      await apiOrToast('POST', `/api/jobs/${jobId}/cancel`)
    }
  }
  if (currentJobSource) {
    currentJobSource.close()
  }
  if (!dialog.open) {
    dialog.showModal()
  }
  const source = new EventSource(`/api/jobs/${jobId}/stream`)
  currentJobSource = source
  let stickToBottom = true
  pre.onscroll = () => {
    stickToBottom = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 30
  }
  source.addEventListener('job', (event) => {
    const job = JSON.parse(event.data)
    title.textContent = job.title
  })
  source.addEventListener('log', (event) => {
    pre.textContent += JSON.parse(event.data).text
    if (stickToBottom) {
      pre.scrollTop = pre.scrollHeight
    }
  })
  source.addEventListener('done', (event) => {
    const job = JSON.parse(event.data)
    source.close()
    currentJobSource = null
    state.textContent = job.status
    state.setAttribute('data-state', job.status)
    cancel.style.display = 'none'
    if (quiet) {
      // replaying a finished job's log
    } else if (job.status === 'succeeded') {
      showSuccessToast(`${job.title}: done`)
    } else {
      showErrorToast(`${job.title}: ${job.status}`)
    }
    if (onDone) {
      onDone(job)
    }
  })
  source.onerror = () => {
    // the server closes the stream after `done`; reconnects are handled by EventSource otherwise
  }
  return true
}

/** POSTs to an endpoint that starts a job ({ job }) and opens its log. */
async function runJob(url, body, onDone) {
  const result = await apiOrToast('POST', url, body)
  if (result && result.job) {
    openJob(result.job.id, { onDone })
  }
  return result
}

Object.assign(window, {
  api, apiOrToast, showErrorToast, showSuccessToast, showInfoToast, confirmAction,
  responseOk, retrigger, escapeHtml, timeAgo, copyText, openJob, runJob
})

/* ──────────────────────────────────────────────────────────────── */
/* SHARED PAGE CHROME (toasts, confirm, job dialog)                 */
/* ──────────────────────────────────────────────────────────────── */
// e-ui looks for toasts as direct children of <body>
function injectChrome() {
  const html = `
    <e-confirm></e-confirm>
    <e-toast data-type="success" data-position="top-right" data-hide-after-n-seconds="4" data-close-icon="/images/close-light.svg"></e-toast>
    <e-toast data-type="error" data-position="top-right" data-hide-after-n-seconds="8" data-close-icon="/images/close-light.svg"></e-toast>
    <e-toast data-type="info" data-position="top-right" data-hide-after-n-seconds="4" data-close-icon="/images/close-light.svg"></e-toast>
    <dialog id="job-dialog" is="e-dialog" data-size="large" data-close-icon="/images/close-dark.svg">
      <div is="e-stack" data-gap="md" data-padding="lg">
        <div is="e-row" data-gap="md" data-align-items="center" data-keep-flex-direction-row-in-mobile>
          <h3 is="e-h" data-job-title>Job</h3>
          <span class="job-state" data-job-state data-state="running">running…</span>
          <div is="e-spacer"></div>
          <button data-job-cancel data-primary data-fill="danger">Stop</button>
        </div>
        <pre class="job-log" data-job-log></pre>
      </div>
    </dialog>`
  document.body.insertAdjacentHTML('beforeend', html)
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', injectChrome)
} else {
  injectChrome()
}

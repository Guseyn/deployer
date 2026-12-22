// Actions for EHTML attributes (data-actions-on-response, e-kbd data-action,
// onclick), registered on window the way EHTML registers its own
// (mapToTemplate, redirect, …). They only reach the elements that do the
// work: <term-toast>, <e-confirm>, <term-job-log>, <term-review>,
// <term-project>, <term-app>; plus the request and formatting helpers the
// browser app has too (api, apiOrToast, timeAgo, formatBytes…).

import { execFile } from 'node:child_process'

const deployerHeaders = { 'x-deployer': '1' }

function toast(type, message, seconds) {
  const elm = document.querySelector(`body > term-toast[data-type="${type}"]`)
  if (elm) {
    elm.open(escapeText(message), seconds)
  }
  return true
}

function escapeText(text) {
  return String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

/** An EHTML response ({ statusCode, body }): toast on error, true when OK. */
function responseOk(response, successMessage) {
  if (response.statusCode >= 200 && response.statusCode < 300) {
    if (successMessage) {
      toast('success', successMessage)
    }
    return true
  }
  const body = response.body || {}
  toast('error', body.error || `Request failed (${response.statusCode})`)
  if (response.statusCode === 409 && body.details && body.details.jobId) {
    openJob(body.details.jobId)
  }
  return false
}

function confirmAction(message, confirmText = 'Continue', cancelText = 'Cancel') {
  return document.querySelector('e-confirm').call(message, confirmText, cancelText)
}

/** Follows a job's log in <term-job-log>; onDone(job) runs when it ends. */
function openJob(jobId, onDone) {
  document.querySelector('term-job-log').open(jobId, onDone)
  return true
}

/** Re-runs a reusable <e-json> (reloads its data). */
function retrigger(selector) {
  const elm = document.querySelector(selector)
  if (elm) {
    elm.trigger()
  }
  return true
}

/** Closes the <dialog> that holds `node`. */
function closeDialogOf(node) {
  const dialog = node.closest('dialog')
  if (dialog && dialog.open) {
    dialog.close()
  }
  return true
}

/** fetch with JSON in and out; throws Error(body.error) when not OK. */
async function api(method, url, body) {
  const response = await fetch(new URL(url, document.baseURI), {
    method,
    headers: method === 'GET' ? {} : { 'content-type': 'application/json', ...deployerHeaders },
    body: method === 'GET' || body === undefined ? undefined : JSON.stringify(body)
  })
  let payload = null
  try {
    payload = await response.json()
  } catch {
    // no JSON body
  }
  if (!response.ok) {
    const error = new Error((payload && payload.error) || `Request failed (${response.status})`)
    error.status = response.status
    error.payload = payload
    throw error
  }
  return payload
}

/** api() with an error toast; resolves null when it failed. */
async function apiOrToast(method, url, body) {
  try {
    return await api(method, url, body)
  } catch (error) {
    toast('error', error.message)
    if (error.status === 409 && error.payload && error.payload.details && error.payload.details.jobId) {
      openJob(error.payload.details.jobId)
    }
    return null
  }
}

/** POSTs to a job endpoint and follows the job's log; onDone(job) at the end. */
async function runJob(url, body, onDone) {
  const result = await apiOrToast('POST', url, body)
  if (result && result.job) {
    openJob(result.job.id, onDone)
  }
  return result
}

/** An EHTML response from a job endpoint: follows the job (toast on error). */
function followJob(response, onDone) {
  if (responseOk(response) && response.body && response.body.job) {
    openJob(response.body.job.id, onDone)
  }
  return true
}

/** Asks first, then runJob(). */
async function confirmJob(message, confirmText, url, body, onDone) {
  if (await confirmAction(message, confirmText)) {
    return runJob(url, body, onDone)
  }
  return null
}

function reviewChanges(options) {
  return document.querySelector('term-review').review(options)
}

function planAndWrite(options) {
  return document.querySelector('term-review').planAndWrite(options)
}

/** URL of a project page, keeping the selected environment. */
function projectUrl(page, envId = window.urlParams.env) {
  return `/project/${page}?id=${encodeURIComponent(window.urlParams.id || '')}${envId ? `&env=${encodeURIComponent(envId)}` : ''}`
}

/** Loads the project, its environments and the page again. */
function reloadProject() {
  const elm = document.querySelector('term-project')
  if (elm) {
    elm.reload()
  }
  return true
}

/** Opens the n-th link of the project sidebar (keys 1-9). */
function section(n) {
  const link = document.querySelectorAll('[data-sidebar] a')[n - 1]
  if (link) {
    link.click()
  }
  return true
}

function copyText(text) {
  const child = execFile('pbcopy', error => {
    toast(error ? 'error' : 'success', error ? `Copy failed: ${error.message}` : 'Copied', 2)
  })
  child.stdin.end(String(text))
  return true
}

/** "owner/repo" of a GitHub remote URL (https or ssh), or null */
function githubRepo(url) {
  const m = String(url || '').match(/github\.com[:/]([^/]+\/[^/]+?)(\.git)?$/)
  return m ? m[1] : null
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

function formatBytes(n) {
  if (n === null || n === undefined || isNaN(n)) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = Number(n)
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}

function formatDate(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  return isNaN(d) ? iso : d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

// Status words for pills (EHTML expressions end at the first "}", so the
// lookups live here rather than as object literals in the pages).
const LIBRARY_STATUS = {
  'up-to-date': ['done', 'up to date'],
  outdated: ['partial', 'outdated'],
  modified: ['failed', 'edited in project'],
  differs: ['partial', 'differs'],
  'no-source': ['todo', 'no source']
}
const SEVERITY = { error: ['failed', 'error'], warn: ['partial', 'warning'], info: ['todo', 'tip'] }

function libraryPill(status) {
  return (LIBRARY_STATUS[status] || ['todo'])[0]
}

function libraryLabel(status) {
  return (LIBRARY_STATUS[status] || [null, status])[1]
}

function severityPill(severity) {
  return (SEVERITY[severity] || ['todo'])[0]
}

function severityLabel(severity) {
  return (SEVERITY[severity] || [null, severity])[1]
}

function quit() {
  document.querySelector('term-app').quit()
}

Object.assign(window, {
  deployerHeaders, toast, responseOk, confirmAction, openJob, retrigger, closeDialogOf, quit,
  api, apiOrToast, runJob, followJob, confirmJob, reviewChanges, planAndWrite, projectUrl, reloadProject, section,
  copyText, githubRepo, timeAgo, formatBytes, formatDate, libraryPill, libraryLabel, severityPill, severityLabel
})

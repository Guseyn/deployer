// Project shell: the sidebar layout's data (project, environments), the env bar, "+ Environment",
// "Check Project", and the file-change review dialog every generator uses.
//
// A page defines window.pageInit(ctx) and, if it shows one environment at a time, sets
// <body data-needs-env>. ctx = { project, env, envs, root, reload }.

const PAGES = ['setup', 'scripts', 'logs', 'database', 'sqlite', 'processes', 'certificate', 'seo', 'libraries']

function projectPageUrl(page, envId) {
  const env = envId !== undefined ? envId : urlParams.env
  return `/html/project/${page}.html?id=${encodeURIComponent(urlParams.id || '')}${env ? `&env=${encodeURIComponent(env)}` : ''}`
}

function isSelectedNavLink(link) {
  let href = link.getAttribute('href') || ''
  const m = href.match(/projectPageUrl\('(\w+)'\)/)
  if (m) href = `/html/project/${m[1]}.html`
  return window.location.pathname === href.split('?')[0]
}

const h = escapeHtml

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

/** Colors a unified diff */
function diffHtml(diff) {
  return String(diff || '').split('\n').map(line => {
    const cls = line.startsWith('+') && !line.startsWith('+++') ? 'add'
      : line.startsWith('-') && !line.startsWith('---') ? 'del'
        : line.startsWith('@@') ? 'hunk' : ''
    return cls ? `<span data-elm="${cls}">${h(line)}</span>` : h(line)
  }).join('\n')
}

function waitForElement(selector) {
  return new Promise((resolve) => {
    const found = document.querySelector(selector)
    if (found) return resolve(found)
    const observer = new MutationObserver(() => {
      const elm = document.querySelector(selector)
      if (elm) {
        observer.disconnect()
        resolve(elm)
      }
    })
    observer.observe(document.documentElement, { childList: true, subtree: true })
  })
}

/* ──────────────────────────────────────────────────────────────── */
/* STATE                                                            */
/* ──────────────────────────────────────────────────────────────── */
const Shell = {
  project: null,
  envs: [],
  env: null,
  root: null
}

function envStorageKey() {
  return `deployer:env:${urlParams.id}`
}

function selectEnv(envId, { replace = false } = {}) {
  const env = Shell.envs.find(e => String(e.id) === String(envId)) || null
  Shell.env = env
  if (env) {
    localStorage.setItem(envStorageKey(), String(env.id))
  }
  const url = new URL(location.href)
  if (env) url.searchParams.set('env', env.id)
  else url.searchParams.delete('env')
  history[replace ? 'replaceState' : 'pushState']({}, '', url)
  window.urlParams = Object.fromEntries(url.searchParams)
  // sidebar links keep the env
  document.querySelectorAll('e-sidebar nav a[href^="/html/project/"]').forEach(a => {
    const page = a.getAttribute('href').match(/\/html\/project\/(\w+)\.html/)[1]
    a.setAttribute('href', projectPageUrl(page))
  })
  renderEnvBar()
}

async function loadProject() {
  const [project, envs] = await Promise.all([
    api('GET', `/api/projects/${urlParams.id}`),
    api('GET', `/api/projects/${urlParams.id}/envs`)
  ])
  Shell.project = project
  Shell.envs = envs
  document.title = `${project.name} · ${document.title.split(' · ').pop()}`
  document.querySelectorAll('[data-project-name]').forEach(e => { e.textContent = project.name })
  const where = document.querySelector('[data-project-where]')
  if (where) {
    where.textContent = project.displayPath + (project.runsFrom && project.runsFrom !== project.displayPath ? ` · runs from ${project.runsFrom}` : '')
  }
  const wanted = urlParams.env || localStorage.getItem(envStorageKey())
  const env = envs.find(e => String(e.id) === String(wanted)) || envs[0] || null
  selectEnv(env ? env.id : null, { replace: true })
}

function renderEnvBar() {
  const bar = document.querySelector('#env-bar')
  if (!bar) return
  const needsEnv = document.body.hasAttribute('data-needs-env')
  const chips = Shell.envs.map(e => `
    <button data-env-chip aria-pressed="${Shell.env && Shell.env.id === e.id}" onclick="switchEnv(${e.id})" title="${h(e.envFile)}">
      <span>${h(e.name)}</span>
      ${e.domain ? `<span data-font-size="sm" data-color="muted">${h(e.domain)}</span>` : ''}
      <span data-elm="meter" title="Setup ${e.checklist.done}/${e.checklist.total}"><i style="width:${e.checklist.percent}%"></i></span>
    </button>`).join('')
  bar.innerHTML = `
    <span data-elm="label">${needsEnv ? 'Environment' : 'Environments'}</span>
    ${chips}
    <button data-env-chip="add" onclick="openNewEnv()">+ Environment</button>`
}

async function switchEnv(envId) {
  selectEnv(envId)
  await startPage()
}

/* ──────────────────────────────────────────────────────────────── */
/* PAGE START                                                       */
/* ──────────────────────────────────────────────────────────────── */
async function startPage() {
  const root = Shell.root
  if (document.body.hasAttribute('data-needs-env') && !Shell.env) {
    root.innerHTML = `
      <div data-card data-empty is="e-stack" data-gap="md">
        <h3 is="e-h">No environments yet</h3>
        <p is="e-p">Add one (prod, preprod…) to set up a server for it. If the project already runs somewhere, <b>Check Project</b> finds its env files, compose files and remote scripts.</p>
        <div data-actions style="justify-content:center">
          <button data-primary onclick="openNewEnv()">+ Environment</button>
          <button data-ghost onclick="checkProject(this)">Check Project</button>
        </div>
      </div>`
    return
  }
  if (typeof window.pageInit === 'function') {
    try {
      await window.pageInit({ project: Shell.project, env: Shell.env, envs: Shell.envs, root, reload: reloadShell })
    } catch (error) {
      console.error(error)
      showErrorToast(error.message)
    }
  }
}

/** Reloads project + envs (after a change), keeps the selected env, re-renders the page */
async function reloadShell({ rerender = true } = {}) {
  await loadProject()
  if (rerender) await startPage()
}

/** Refreshes just the env list (setup progress on the chips) */
async function refreshEnvs() {
  Shell.envs = await api('GET', `/api/projects/${urlParams.id}/envs`)
  if (Shell.env) Shell.env = Shell.envs.find(e => e.id === Shell.env.id) || null
  renderEnvBar()
}

async function bootShell() {
  if (!urlParams.id) {
    location.href = '/'
    return
  }
  Shell.root = await waitForElement('#page-content [data-page]')
  try {
    await loadProject()
  } catch (error) {
    Shell.root.innerHTML = `<div data-notice="error">${h(error.message)} · <a href="/">All projects</a></div>`
    return
  }
  await startPage()
}

window.addEventListener('popstate', () => location.reload())

/* ──────────────────────────────────────────────────────────────── */
/* CHECK PROJECT                                                    */
/* ──────────────────────────────────────────────────────────────── */
async function checkProject(button) {
  if (button) button.disabled = true
  try {
    const result = await apiOrToast('POST', `/api/projects/${urlParams.id}/check`)
    if (result) {
      showSuccessToast(result.scan.message || 'Project checked', 6000)
      await reloadShell()
    }
  } finally {
    if (button) button.disabled = false
  }
}

async function renameProject() {
  const dialog = document.querySelector('#rename-project-dialog')
  const input = dialog.querySelector('input')
  input.value = Shell.project.name
  dialog.querySelector('[data-save]').onclick = async () => {
    if (await apiOrToast('PATCH', `/api/projects/${urlParams.id}`, { name: input.value })) {
      dialog.close()
      await reloadShell({ rerender: false })
    }
  }
  dialog.showModal()
  input.select()
}

async function removeProject() {
  const ok = await confirmAction(`Remove "${Shell.project.name}" from the deployer? Its folder, files and servers stay exactly as they are; you can add it again later.`, 'Remove')
  if (ok && await apiOrToast('DELETE', `/api/projects/${urlParams.id}`)) {
    localStorage.removeItem(envStorageKey())
    location.href = '/'
  }
}

/* ──────────────────────────────────────────────────────────────── */
/* NEW ENVIRONMENT                                                  */
/* ──────────────────────────────────────────────────────────────── */
function openNewEnv() {
  const dialog = document.querySelector('#new-env-dialog')
  const name = dialog.querySelector('#new-env-name')
  const file = dialog.querySelector('#new-env-file')
  name.value = Shell.envs.some(e => e.name === 'prod') ? '' : 'prod'
  file.value = name.value ? `${Shell.project.envDir || 'web-app/env'}/${name.value}.json` : ''
  name.oninput = () => {
    file.value = name.value ? `${Shell.project.envDir || 'web-app/env'}/${name.value}.json` : ''
    dialog.querySelector('#new-env-review').innerHTML = ''
  }
  dialog.querySelector('#new-env-review').innerHTML = ''
  dialog.showModal()
  name.focus()
}

async function pickEnvFile() {
  const name = document.querySelector('#new-env-name').value.trim()
  if (!name) {
    showErrorToast('Type the environment name first')
    return
  }
  showInfoToast('A Finder window opened (it may be behind the browser)', 3000)
  const result = await apiOrToast('POST', `/api/projects/${urlParams.id}/envs/pick-file`, { name })
  if (result && !result.cancelled) {
    document.querySelector('#new-env-file').value = result.file
    await previewNewEnv()
  }
}

async function previewNewEnv() {
  const name = document.querySelector('#new-env-name').value.trim()
  const file = document.querySelector('#new-env-file').value.trim()
  const box = document.querySelector('#new-env-review')
  if (!name || !file) {
    showErrorToast('Name and env file are needed')
    return null
  }
  const plan = await apiOrToast('POST', `/api/projects/${urlParams.id}/envs/plan`, { name, file })
  if (!plan) return null
  box.innerHTML = `
    ${plan.warnings.map(w => `<div data-notice="warn">${h(w)}</div>`).join('')}
    <div data-changes>${plan.files.map(f => changeHtml(f, { checkbox: false, open: true })).join('')}</div>`
  return plan
}

async function createEnv(button) {
  const name = document.querySelector('#new-env-name').value.trim()
  const file = document.querySelector('#new-env-file').value.trim()
  if (!document.querySelector('#new-env-review').innerHTML.trim()) {
    const plan = await previewNewEnv()
    if (!plan) return
    showInfoToast('Review the changes, then press Create again', 4000)
    return
  }
  button.disabled = true
  try {
    const env = await apiOrToast('POST', `/api/projects/${urlParams.id}/envs`, { name, file })
    if (env) {
      document.querySelector('#new-env-dialog').close()
      showSuccessToast(`Environment "${env.name}" created`)
      await loadProject()
      selectEnv(env.id)
      await startPage()
    }
  } finally {
    button.disabled = false
  }
}

/* ──────────────────────────────────────────────────────────────── */
/* FILE CHANGE REVIEW                                               */
/* ──────────────────────────────────────────────────────────────── */
const STATUS_LABEL = {
  new: ['todo', 'new file'],
  changed: ['partial', 'changes'],
  same: ['done', 'up to date'],
  yours: ['warn', 'yours: kept unless ticked'],
  'hand-written': ['skipped', 'hand-written: kept'],
  waiting: ['todo', 'later']
}

function changeHtml(f, { checkbox = true, open = false } = {}) {
  const [pill, label] = STATUS_LABEL[f.status] || ['todo', f.status]
  const canWrite = f.status === 'new' || f.status === 'changed' || f.status === 'yours'
  return `
    <details data-change ${open ? 'open' : ''}>
      <summary>
        ${checkbox ? `<input type="checkbox" data-path="${h(f.path)}" ${f.selected && canWrite ? 'checked' : ''} ${canWrite ? '' : 'disabled'} onclick="event.stopPropagation()">` : ''}
        <span data-elm="path">${h(f.path)}</span>
        <span data-pill data-status="${pill}">${h(label)}</span>
        ${f.why ? `<span data-elm="why">${h(f.why)}</span>` : ''}
      </summary>
      ${f.diff ? `<pre data-diff>${diffHtml(f.diff)}</pre>` : (f.content && f.status === 'new' ? `<pre data-diff>${diffHtml(f.content.split('\n').map(l => '+' + l).join('\n'))}</pre>` : '')}
    </details>`
}

/**
 * Shows files (from a plan endpoint) with diffs and checkboxes.
 * Resolves with the selected paths, or null when cancelled / nothing to write.
 */
function reviewChanges({ title, intro, files, notes = [], confirmText = 'Write selected files' }) {
  const dialog = document.querySelector('#review-dialog')
  dialog.querySelector('[data-review-title]').textContent = title || 'Review changes'
  dialog.querySelector('[data-review-intro]').textContent = intro || 'Nothing is written until you confirm. Unchecked files stay as they are.'
  dialog.querySelector('[data-review-notes]').innerHTML = notes.map(n => `<div data-notice>${h(n)}</div>`).join('')
  dialog.querySelector('[data-review-files]').innerHTML = files.length
    ? files.map(f => changeHtml(f, { open: files.length <= 2 && f.status !== 'same' })).join('')
    : '<div data-notice="ok">Nothing to change.</div>'
  const writable = files.some(f => f.status === 'new' || f.status === 'changed' || f.status === 'yours')
  const confirm = dialog.querySelector('[data-review-confirm]')
  confirm.textContent = writable ? confirmText : 'Continue'
  return new Promise((resolve) => {
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    confirm.onclick = () => {
      const paths = [...dialog.querySelectorAll('input[type=checkbox][data-path]:checked')].map(c => c.getAttribute('data-path'))
      finish(paths)
      dialog.close()
    }
    dialog.querySelector('[data-review-cancel]').onclick = () => dialog.close()
    dialog.addEventListener('close', () => finish(null), { once: true })
    dialog.showModal()
  })
}

/** Disables the button while fn runs */
async function busy(button, fn) {
  if (button) button.disabled = true
  try {
    return await fn()
  } finally {
    if (button) button.disabled = false
  }
}

/** Runs a job endpoint and resolves with the finished job (the log dialog stays open) */
function runJobAndWait(url, body) {
  return new Promise((resolve) => {
    runJob(url, body, (job) => resolve(job)).then((result) => {
      if (!result) resolve(null)
    })
  })
}

Object.assign(window, {
  PAGES, Shell, projectPageUrl, isSelectedNavLink, formatBytes, formatDate, diffHtml, waitForElement,
  switchEnv, checkProject, renameProject, removeProject, openNewEnv, pickEnvFile, previewNewEnv, createEnv, reviewChanges, changeHtml,
  reloadShell, refreshEnvs, runJobAndWait, busy
})

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootShell)
} else {
  bootShell()
}

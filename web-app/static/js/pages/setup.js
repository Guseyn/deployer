// Setup page: the 7-item checklist of the selected environment. Each item's dialog calls
// /api/envs/:id/setup/... endpoints; on success it shows a toast, closes, and marks the item.

let setupEnv = null // envView from /api/envs/:id/setup

window.pageInit = async ({ env, project, root }) => {
  root.querySelectorAll('[data-env-name]').forEach(e => { e.textContent = env.name })
  await loadSetup()
}

async function loadSetup() {
  setupEnv = await api('GET', `/api/envs/${Shell.env.id}/setup`)
  renderChecklist()
  refreshEnvs()
}

function itemOf(key) {
  return setupEnv.checklist.items.find(i => i.key === key)
}

function itemState(item) {
  const d = item.data || {}
  const facts = {
    droplet: setupEnv.ip,
    domain: setupEnv.domain,
    ssh: setupEnv.sshKeyPath || (item.status === 'done' ? setupEnv.defaultKeyPath : ''),
    git: d.checkout ? d.checkout : '',
    docker: d.docker ? d.docker.replace(/^Docker version /, 'Docker ').replace(/,.*$/, '') : '',
    compose: setupEnv.composeFile,
    run: '',
    certificate: d.lastCheck && d.lastCheck.daysLeft !== undefined && d.lastCheck.daysLeft !== null ? `${d.lastCheck.daysLeft} days left` : ''
  }[item.key]
  if (item.status === 'done') {
    return `${facts ? facts + ' · ' : ''}${item.guessed ? 'found in the project' : item.data.markedByHand ? 'marked by hand' : 'done ' + timeAgo(item.updatedAt)}`
  }
  return facts ? `${facts} · to do` : 'to do'
}

function renderChecklist() {
  const c = setupEnv.checklist
  document.querySelector('[data-progress-text]').textContent = `${c.done} of ${c.total} done`
  document.querySelector('[data-progress-bar]').style.width = `${c.percent}%`
  document.querySelector('[data-checklist]').innerHTML = c.items.map(item => `
    <button data-check-row data-status="${item.status}" onclick="openItem('${item.key}')">
      <span data-num>${item.status === 'done' ? '✓' : item.number}</span>
      <span data-elm="text">
        <span data-elm="title">${h(item.title)}</span>
        <span data-elm="summary">${h(item.summary)}</span>
      </span>
      <span data-elm="state">${h(itemState(item))}</span>
    </button>`).join('')
}

/* ── dialog plumbing ─────────────────────────────────────────────── */
function dlg(key) {
  return document.querySelector(`#dlg-${key}`)
}

function field(key, name) {
  return dlg(key).querySelector(`[data-field="${name}"]`)
}

function setResult(key, html) {
  dlg(key).querySelector('[data-result]').innerHTML = html
}

function fillCommon(dialog) {
  const domain = setupEnv.domain || 'example.com'
  dialog.querySelectorAll('[data-domain]').forEach(e => { e.textContent = domain })
  dialog.querySelectorAll('[data-domain-plain]').forEach(e => { e.textContent = domain })
  dialog.querySelectorAll('[data-ip]').forEach(e => { e.textContent = setupEnv.ip || 'its IP' })
  dialog.querySelectorAll('[data-key-path]').forEach(e => { e.textContent = setupEnv.sshKeyPath || setupEnv.defaultKeyPath })
  dialog.querySelectorAll('[data-app-dir]').forEach(e => { e.textContent = setupEnv.appDir || setupEnv.defaultAppDir })
  dialog.querySelectorAll('[data-branch]').forEach(e => { e.textContent = setupEnv.gitBranch || setupEnv.defaultBranch })
  dialog.querySelectorAll('[data-env-name]').forEach(e => { e.textContent = setupEnv.name })
  dialog.querySelectorAll('[data-env-hostname]').forEach(e => { e.textContent = `${Shell.project.folderName.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}-${setupEnv.name}` })
}

function renderMark(key) {
  const item = itemOf(key)
  const box = dlg(key).querySelector('[data-mark]')
  box.innerHTML = item.status === 'done'
    ? `<span data-pill data-status="done">done</span><span data-color="muted">${h(itemState(item))}</span><button data-ghost onclick="markItem('${key}', 'todo')">Mark as not done</button>`
    : `<span data-color="muted">Did this another way?</span><button data-ghost onclick="markItem('${key}', 'done')">Mark as done</button>`
}

function openItem(key) {
  const dialog = dlg(key)
  fillCommon(dialog)
  setResult(key, '')
  renderMark(key)
  const item = itemOf(key)
  if (key === 'droplet') field('droplet', 'ip').value = setupEnv.ip
  if (key === 'domain') {
    field('domain', 'domain').value = setupEnv.domain
    field('domain', 'leEmail').value = setupEnv.leEmail
    if (item.data.lastCheck) setResult('domain', dnsLinesHtml(item.data.lastCheck.lines))
  }
  if (key === 'ssh') field('ssh', 'password').value = ''
  if (key === 'git') renderGitKey()
  if (key === 'certificate' && item.data.mode) field('certificate', 'mode').value = item.data.mode
  dialog.showModal()
}

async function markItem(key, status) {
  const result = await apiOrToast('POST', `/api/envs/${Shell.env.id}/setup/${key}/mark`, { status })
  if (result) {
    await loadSetup()
    renderMark(key)
  }
}

async function succeed(key, message) {
  showSuccessToast(message)
  dlg(key).close()
  await loadSetup()
}

/* ── 1. Droplet ──────────────────────────────────────────────────── */
async function saveIpIfChanged() {
  const ip = field('droplet', 'ip').value.trim()
  if (!ip) {
    showErrorToast('Paste the droplet IP first')
    return null
  }
  if (ip !== setupEnv.ip) {
    const updated = await apiOrToast('PATCH', `/api/envs/${Shell.env.id}`, { ip })
    if (!updated) return null
  }
  return ip
}

function testDroplet(button) {
  return busy(button, async () => {
    const ip = field('droplet', 'ip').value.trim()
    try {
      const result = await api('POST', `/api/envs/${Shell.env.id}/setup/droplet/test`, { ip })
      await succeed('droplet', `${result.ip} answers SSH (${result.banner})`)
    } catch (error) {
      setResult('droplet', `<div data-notice="error">${h(error.message)}. A new droplet needs a minute or two to boot.</div>`)
      showErrorToast(error.message)
    }
  })
}

async function generateScriptsFlow({ actions, markDroplet = true, intro } = {}) {
  const query = actions ? `?actions=${encodeURIComponent(actions.join(','))}` : ''
  const plan = await apiOrToast('GET', `/api/envs/${Shell.env.id}/setup/scripts/plan${query}`)
  if (!plan) return null
  const paths = await reviewChanges({
    title: 'Remote scripts',
    intro: intro || 'Self-contained scripts (scp of the env file + ssh with the key) for this environment. Hand-written scripts with the same name are never replaced.',
    files: plan.files,
    confirmText: 'Write scripts'
  })
  if (paths === null) return null
  return apiOrToast('POST', `/api/envs/${Shell.env.id}/setup/scripts/write`, { paths, actions, markDroplet })
}

function generateScripts(button) {
  return busy(button, async () => {
    if (!(await saveIpIfChanged())) return
    const result = await generateScriptsFlow()
    if (result) {
      await succeed('droplet', result.written.length ? `${result.written.length} script(s) written` : 'Scripts are up to date')
    }
  })
}

/* ── 2. Domain ───────────────────────────────────────────────────── */
function dnsLinesHtml(lines) {
  return `<div data-check-lines>${lines.map(l => `
    <div>
      <span data-elm="${l.ok ? 'ok' : 'bad'}">${l.ok ? '✓' : '✗'}</span>
      <span>${h(l.label)}</span>
      <span data-elm="detail">now: ${h(l.actual)}${l.ok ? '' : ` · expected: ${h(l.expected)}`}</span>
      ${l.note ? `<span data-elm="detail">cached: ${h(l.note)}</span>` : ''}
    </div>`).join('')}</div>`
}

function saveDomain(button) {
  return busy(button, async () => {
    const body = { domain: field('domain', 'domain').value, leEmail: field('domain', 'leEmail').value }
    const preview = await apiOrToast('POST', `/api/envs/${Shell.env.id}/setup/domain`, { ...body, preview: true })
    if (!preview) return
    if (preview.envFileExists && preview.diff) {
      const paths = await reviewChanges({
        title: 'Env file',
        intro: `The domain also goes into ${preview.envFile} (host and certificate paths the app uses).`,
        files: [{ path: preview.envFile, status: 'changed', selected: true, diff: preview.diff, why: 'domain + certificate paths' }],
        confirmText: 'Save'
      })
      if (paths === null) return
    }
    const saved = await apiOrToast('POST', `/api/envs/${Shell.env.id}/setup/domain`, body)
    if (saved) {
      showSuccessToast(`Domain saved: ${saved.domain}`)
      await loadSetup()
      fillCommon(dlg('domain'))
      // the certificate script needs the domain and email: write (or update) it now
      if (setupEnv.ip && setupEnv.leEmail) {
        const plan = await apiOrToast('GET', `/api/envs/${Shell.env.id}/setup/scripts/plan?actions=run-certbot`)
        if (plan && plan.files.some(f => f.status === 'new' || f.status === 'changed')) {
          const written = await generateScriptsFlow({ actions: ['run-certbot'], markDroplet: false, intro: 'The certificate script (step 8) uses the domain and email.' })
          if (written) showSuccessToast('Certificate script written')
        }
      }
    }
  })
}

function checkDns(button) {
  return busy(button, async () => {
    const typed = field('domain', 'domain').value.trim()
    if (typed && typed !== setupEnv.domain) {
      showErrorToast('Save the domain first')
      return
    }
    const result = await apiOrToast('POST', `/api/envs/${Shell.env.id}/setup/dns`)
    if (!result) return
    setResult('domain', dnsLinesHtml(result.lines))
    if (result.ok) {
      await succeed('domain', 'DNS points to the droplet')
    } else {
      showErrorToast('Not there yet: see the lines marked ✗ (nameserver changes can take a while)')
      await loadSetup()
      renderMark('domain')
    }
  })
}

/* ── 3. SSH ──────────────────────────────────────────────────────── */
function setupSsh(button) {
  return busy(button, async () => {
    const input = field('ssh', 'password')
    const password = input.value
    input.value = ''
    const result = await apiOrToast('POST', `/api/envs/${Shell.env.id}/setup/ssh`, { password })
    if (!result || !result.job) return
    dlg('ssh').close()
    openJob(result.job.id, {
      onDone: async (job) => {
        await loadSetup()
        if (job.status !== 'succeeded') return
        // the scripts must use the key: regenerate them if anything differs
        const plan = await apiOrToast('GET', `/api/envs/${Shell.env.id}/setup/scripts/plan`)
        if (plan && plan.files.some(f => f.status === 'changed' || f.status === 'new')) {
          showInfoToast('Updating the remote scripts to use the key', 4000)
          const written = await generateScriptsFlow({ markDroplet: false, intro: 'The SSH key is set up: these scripts change to use it.' })
          if (written) showSuccessToast(`${written.written.length} script(s) updated`)
        }
      }
    })
  })
}

function testSsh(button) {
  return busy(button, async () => {
    try {
      const result = await api('POST', `/api/envs/${Shell.env.id}/setup/ssh/test`)
      await succeed('ssh', `Key login works${result.system ? ` (${result.system})` : ''}`)
    } catch (error) {
      setResult('ssh', `<div data-notice="error">${h(error.message)}</div>`)
      showErrorToast(error.message)
    }
  })
}

/* ── 4. Git ──────────────────────────────────────────────────────── */
function repoPathOf(url) {
  const m = String(url || '').match(/github\.com[:/]([^/]+\/[^/]+?)(\.git)?$/)
  return m ? m[1] : null
}

function renderGitKey() {
  const data = itemOf('git').data || {}
  const repo = repoPathOf(Shell.project.repoUrl)
  const link = dlg('git').querySelector('[data-gh-keys]')
  link.href = repo ? `https://github.com/${repo}/settings/keys/new` : 'https://github.com'
  dlg('git').querySelector('[data-gh-add]').hidden = !data.pubkey
  dlg('git').querySelector('[data-pubkey]').innerHTML = data.pubkey
    ? `<div data-notice="${data.needsKey ? 'warn' : 'ok'}" style="display:flex;flex-direction:column;gap:6px">
        <b>${data.needsKey ? 'GitHub doesn\'t accept this key yet: add it as a deploy key' : 'Server deploy key'}</b>
        <code data-copy onclick="copyText(this.textContent)" title="Click to copy" style="overflow-wrap:anywhere">${h(data.pubkey)}</code>
        ${data.checkout ? `<span data-font-size="sm">Checkout: ${h(data.checkout)}</span>` : ''}
      </div>`
    : ''
}

function setupGit(button) {
  return busy(button, async () => {
    const result = await apiOrToast('POST', `/api/envs/${Shell.env.id}/setup/git`)
    if (!result || !result.job) return
    dlg('git').close()
    openJob(result.job.id, {
      onDone: async (job) => {
        await loadSetup()
        const data = itemOf('git').data || {}
        if (job.status !== 'succeeded' && data.needsKey) {
          showInfoToast('Add the printed key to GitHub, then run it again', 6000)
          document.querySelector('#job-dialog').close()
          openItem('git')
        }
      }
    })
  })
}

function ghAddKey(button) {
  return busy(button, async () => {
    const result = await apiOrToast('POST', `/api/envs/${Shell.env.id}/setup/git/gh-add`)
    if (result) {
      showSuccessToast(`${result.message}. Press Run to clone.`, 6000)
    }
  })
}

/* ── 5. Compose ──────────────────────────────────────────────────── */
function generateCompose(button) {
  return busy(button, async () => {
    const plan = await apiOrToast('GET', `/api/envs/${Shell.env.id}/setup/compose/plan`)
    if (!plan) return
    const paths = await reviewChanges({
      title: 'Docker compose files',
      files: plan.files,
      notes: plan.notes || [],
      confirmText: 'Write files'
    })
    if (paths === null) return
    const result = await apiOrToast('POST', `/api/envs/${Shell.env.id}/setup/compose/write`, { paths })
    if (result) {
      await succeed('compose', result.written.length ? `${result.written.length} file(s) written: commit and push them` : 'Compose files are up to date')
    }
  })
}

/* ── 6. Run · 7. Certificate ─────────────────────────────────────── */
function setupDocker(button) {
  return busy(button, async () => {
    const result = await apiOrToast('POST', `/api/envs/${Shell.env.id}/setup/docker`)
    if (!result || !result.job) return
    dlg('docker').close()
    openJob(result.job.id, { onDone: () => loadSetup() })
  })
}

function runApp(button) {
  return busy(button, async () => {
    const result = await apiOrToast('POST', `/api/envs/${Shell.env.id}/setup/run`)
    if (!result || !result.job) return
    dlg('run').close()
    openJob(result.job.id, { onDone: () => loadSetup() })
  })
}

function checkApp(button) {
  return busy(button, async () => {
    const result = await apiOrToast('POST', `/api/envs/${Shell.env.id}/setup/run/check`)
    if (!result) return
    if (result.ok) {
      await succeed('run', `${result.target} answers (${result.cert.status} certificate)`)
    } else {
      setResult('run', `<div data-notice="error">${h(result.target)} doesn't answer on 443: ${h(result.cert.error || 'unreachable')}</div>`)
      showErrorToast(`${result.target} doesn't answer yet`)
    }
  })
}

function runCertbot(button) {
  return busy(button, async () => {
    const mode = field('certificate', 'mode').value
    const result = await apiOrToast('POST', `/api/envs/${Shell.env.id}/setup/certificate`, { mode })
    if (!result || !result.job) return
    dlg('certificate').close()
    openJob(result.job.id, { onDone: () => loadSetup() })
  })
}

function checkCertificateNow(button) {
  return busy(button, async () => {
    const result = await apiOrToast('POST', `/api/envs/${Shell.env.id}/setup/certificate/check`)
    if (!result) return
    const c = result.cert
    if (result.ok) {
      await succeed('certificate', `Trusted certificate (${c.issuer || 'issuer unknown'}, ${c.daysLeft} days left)`)
    } else {
      setResult('certificate', `<div data-notice="error">${h(setupEnv.domain)}: ${h(c.status)}${c.error ? ` · ${h(c.error)}` : ''}${c.authorizationError ? ` · ${h(c.authorizationError)}` : ''}</div>`)
      showErrorToast(`Certificate: ${c.status}`)
    }
  })
}

/* ── Server details / env file ───────────────────────────────────── */
const DETAIL_FIELDS = [
  ['ip', 'Droplet IP', '164.92.81.23'],
  ['sshUser', 'SSH user', 'root'],
  ['sshKeyPath', 'SSH key', 'defaultKeyPath'],
  ['appDir', 'App folder on the server', 'defaultAppDir'],
  ['gitBranch', 'Git branch', 'defaultBranch'],
  ['containerName', 'Container name', ''],
  ['composeFile', 'App compose file', ''],
  ['certbotComposeFile', 'Certbot compose file', ''],
  ['domain', 'Domain', ''],
  ['leEmail', "Let's Encrypt email", ''],
  ['envFile', 'Env file', '']
]

function openServerDetails() {
  const dialog = document.querySelector('#dlg-details')
  fillCommon(dialog)
  dialog.querySelector('[data-details-fields]').innerHTML = DETAIL_FIELDS.map(([key, label, placeholder]) => `
    <label data-form-field>${h(label)}
      <input data-input data-detail="${key}" value="${h(setupEnv[key] || '')}" placeholder="${h(setupEnv[placeholder] || placeholder)}" autocomplete="off">
    </label>`).join('')
  dialog.showModal()
}

function saveServerDetails(button) {
  return busy(button, async () => {
    const body = {}
    document.querySelectorAll('#dlg-details [data-detail]').forEach(input => { body[input.getAttribute('data-detail')] = input.value })
    const result = await apiOrToast('PATCH', `/api/envs/${Shell.env.id}`, body)
    if (result) {
      showSuccessToast('Saved. Regenerate the remote scripts if they should use the change.', 6000)
      await loadSetup()
    }
  })
}

function regenerateScripts(button) {
  return busy(button, async () => {
    const result = await generateScriptsFlow({ markDroplet: false })
    if (result) showSuccessToast(result.written.length ? `${result.written.length} script(s) written` : 'Scripts are up to date')
  })
}

async function removeEnv() {
  const ok = await confirmAction(`Forget the environment "${setupEnv.name}" in the deployer? Its env file, scripts and server stay as they are.`, 'Forget it')
  if (!ok) return
  const result = await apiOrToast('DELETE', `/api/envs/${Shell.env.id}`)
  if (result) {
    document.querySelector('#dlg-details').close()
    localStorage.removeItem(`deployer:env:${urlParams.id}`)
    showSuccessToast('Environment removed')
    const url = new URL(location.href)
    url.searchParams.delete('env')
    location.href = url.toString()
  }
}

async function openEnvFile() {
  const config = await apiOrToast('GET', `/api/envs/${Shell.env.id}/config`)
  if (!config) return
  const dialog = document.querySelector('#dlg-env-file')
  fillCommon(dialog)
  dialog.querySelector('[data-env-file]').textContent = config.file
  dialog.querySelector('[data-env-text]').value = config.exists ? config.text : '{\n}\n'
  dialog.showModal()
}

function saveEnvFile(button) {
  return busy(button, async () => {
    const text = document.querySelector('#dlg-env-file [data-env-text]').value
    const result = await apiOrToast('PUT', `/api/envs/${Shell.env.id}/config`, { text })
    if (result) {
      showSuccessToast('Env file saved')
      document.querySelector('#dlg-env-file').close()
      await loadSetup()
    }
  })
}

Object.assign(window, {
  openItem, markItem, testDroplet, generateScripts, saveDomain, checkDns, setupSsh, testSsh, setupGit, ghAddKey, setupDocker,
  generateCompose, runApp, checkApp, runCertbot, checkCertificateNow, openServerDetails, saveServerDetails,
  regenerateScripts, removeEnv, openEnvFile, saveEnvFile, generateScriptsFlow
})

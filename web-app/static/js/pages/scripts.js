// Remote scripts page: commands (run with a live log) and their run history.

let scriptRows = []

window.pageInit = async () => {
  await Promise.all([loadScripts(), loadRuns()])
}

async function loadScripts() {
  scriptRows = await api('GET', `/api/projects/${urlParams.id}/scripts?env=${Shell.env.id}`)
  const box = document.querySelector('[data-scripts]')
  if (scriptRows.length === 0) {
    box.innerHTML = `
      <div data-card data-empty>
        <p>No scripts for <b>${h(Shell.env.name)}</b> yet.</p>
        <p data-font-size="sm">Generate the default ones (git pull, restart, rebuild, certificate…) once the droplet IP is known (Setup → step 1).</p>
      </div>`
    return
  }
  box.innerHTML = `
    <div data-table-wrap>
      <table data-table>
        <thead><tr><th style="width:3rem"></th><th>Command</th><th>File</th><th>Last run</th><th></th></tr></thead>
        <tbody>${scriptRows.map(scriptRowHtml).join('')}</tbody>
      </table>
    </div>`
}

function scriptRowHtml(s) {
  const last = s.lastRun
  return `
    <tr>
      <td>
        <button is="e-with-icon" data-ghost title="Run" aria-label="Run ${h(s.displayName)}" onclick="runScript(${s.id}, this)" ${s.exists ? '' : 'disabled'} style="padding:4px 8px">
          <img src="/images/icons/play.svg" width="22" height="22" alt="">
        </button>
      </td>
      <td style="white-space:normal">
        <div style="font-weight:600">${h(s.displayName)}</div>
        ${s.what ? `<div data-font-size="sm" data-color="muted">${h(s.what)}</div>` : ''}
        ${s.envName === null && s.envId === null ? '<span data-pill>any environment</span>' : ''}
        ${s.kind === 'custom' ? '<span data-pill>custom</span>' : ''}
        ${!s.exists ? '<span data-pill data-status="error">file missing</span>' : ''}
      </td>
      <td data-mono>${h(s.file)}${s.generated ? '' : ' <span data-font-size="sm" data-color="muted">(hand-written)</span>'}</td>
      <td>${last ? `<button data-ghost onclick="openJob('${last.job_id}', { quiet: true })"><span data-pill data-status="${h(last.status)}">${h(last.status)}</span> ${h(timeAgo(last.started_at))}</button>` : '<span data-color="muted" data-font-size="sm">never</span>'}</td>
      <td style="text-align:right">
        <button data-ghost onclick="viewScript(${s.id})">View</button>
        <button data-ghost onclick="renameScript(${s.id})">Rename</button>
        <button data-ghost="danger" onclick="removeScript(${s.id})">Remove</button>
      </td>
    </tr>`
}

async function runScript(id, button) {
  const s = scriptRows.find(r => r.id === id)
  if (/setup-droplet-ssh/.test(s.file)) {
    showInfoToast('This one needs the droplet password: run it from Setup → step 3', 6000)
    return
  }
  const ok = await confirmAction(`Run "${s.displayName}" (${s.file}) for ${Shell.env.name}?`, 'Run')
  if (!ok) return
  await busy(button, async () => {
    const result = await apiOrToast('POST', `/api/scripts/${id}/run`)
    if (result && result.job) {
      openJob(result.job.id, { onDone: () => Promise.all([loadScripts(), loadRuns()]) })
    }
  })
}

async function loadRuns() {
  const runs = await api('GET', `/api/projects/${urlParams.id}/script-runs?env=${Shell.env.id}`)
  const box = document.querySelector('[data-runs]')
  if (runs.length === 0) {
    box.innerHTML = '<div data-card data-empty>No runs yet.</div>'
    return
  }
  box.innerHTML = `
    <div data-table-wrap>
      <table data-table>
        <thead><tr><th>Started</th><th>Command</th><th>Env</th><th>Status</th><th data-num>Took</th><th></th></tr></thead>
        <tbody>${runs.map(r => {
          const took = r.finished_at ? Math.round((new Date(r.finished_at) - new Date(r.started_at)) / 1000) : null
          return `
            <tr>
              <td title="${h(r.started_at)}">${h(formatDate(r.started_at))}</td>
              <td><b>${h(r.display_name)}</b> <span data-mono data-color="muted">${h(r.file)}</span></td>
              <td>${h(r.env_name || '—')}</td>
              <td><span data-pill data-status="${h(r.status)}">${h(r.status)}${r.exit_code !== null && r.exit_code !== undefined && r.status !== 'succeeded' ? ` (exit ${h(r.exit_code)})` : ''}</span></td>
              <td data-num>${took === null ? '…' : took < 60 ? `${took}s` : `${Math.floor(took / 60)}m ${took % 60}s`}</td>
              <td style="text-align:right"><button data-ghost onclick="openJob('${h(r.job_id)}', { quiet: true })">Log</button></td>
            </tr>`
        }).join('')}</tbody>
      </table>
    </div>`
}

/* ── add / rename / remove / view ────────────────────────────────── */
function openAddScript() {
  const dialog = document.querySelector('#dlg-add-script')
  dialog.querySelector('[data-add="file"]').value = ''
  dialog.querySelector('[data-add="displayName"]').value = ''
  dialog.querySelector('[data-add="envId"]').innerHTML = `
    <option value="${Shell.env.id}">${h(Shell.env.name)}</option>
    <option value="">Any environment</option>`
  dialog.showModal()
}

function pickScriptFile(button) {
  return busy(button, async () => {
    showInfoToast('A Finder window opened (it may be behind the browser)', 3000)
    const result = await apiOrToast('POST', `/api/projects/${urlParams.id}/scripts/pick-file`)
    if (result && !result.cancelled) {
      const dialog = document.querySelector('#dlg-add-script')
      dialog.querySelector('[data-add="file"]').value = result.file
      const name = dialog.querySelector('[data-add="displayName"]')
      if (!name.value) {
        name.value = result.file.split('/').pop().replace(/\.(sh|bash)$/, '').replace(/^remote-[a-z0-9]+-/, '').replace(/[-_]+/g, ' ').replace(/^./, c => c.toUpperCase())
      }
    }
  })
}

function addScript(button) {
  return busy(button, async () => {
    const dialog = document.querySelector('#dlg-add-script')
    const body = {
      file: dialog.querySelector('[data-add="file"]').value.trim(),
      displayName: dialog.querySelector('[data-add="displayName"]').value.trim(),
      envId: dialog.querySelector('[data-add="envId"]').value || null
    }
    if (!body.file || !body.displayName) {
      showErrorToast('File and display name are needed')
      return
    }
    const result = await apiOrToast('POST', `/api/projects/${urlParams.id}/scripts`, body)
    if (result) {
      dialog.close()
      showSuccessToast(`"${result.displayName}" added`)
      await loadScripts()
    }
  })
}

function renameScript(id) {
  const s = scriptRows.find(r => r.id === id)
  const dialog = document.querySelector('#dlg-rename')
  const input = dialog.querySelector('[data-rename]')
  input.value = s.displayName
  dialog.querySelector('[data-rename-save]').onclick = async () => {
    const result = await apiOrToast('PATCH', `/api/scripts/${id}`, { displayName: input.value })
    if (result) {
      dialog.close()
      await loadScripts()
    }
  }
  dialog.showModal()
  input.select()
}

async function removeScript(id) {
  const s = scriptRows.find(r => r.id === id)
  const note = /(^|\/)remote-[^/]+\.sh$/.test(s.file) ? ' Files named remote-*.sh come back on the next Check Project.' : ''
  const ok = await confirmAction(`Remove "${s.displayName}" from the list? The file ${s.file} stays in the project.${note}`, 'Remove')
  if (!ok) return
  if (await apiOrToast('DELETE', `/api/scripts/${id}`)) {
    await loadScripts()
  }
}

async function viewScript(id) {
  const result = await apiOrToast('GET', `/api/scripts/${id}`)
  if (!result) return
  const dialog = document.querySelector('#dlg-view')
  dialog.querySelector('[data-view-file]').textContent = result.file
  dialog.querySelector('[data-view-text]').textContent = result.text || '(empty or missing)'
  dialog.showModal()
}

function generateDefaults(button) {
  return busy(button, async () => {
    if (!Shell.env.ip) {
      showErrorToast('This environment has no droplet IP yet: Setup → step 1')
      return
    }
    const plan = await apiOrToast('GET', `/api/envs/${Shell.env.id}/setup/scripts/plan`)
    if (!plan) return
    const paths = await reviewChanges({
      title: 'Default remote scripts',
      intro: 'Self-contained scripts (scp of the env file + ssh with the key). Hand-written scripts with the same name are never replaced.',
      files: plan.files,
      confirmText: 'Write scripts'
    })
    if (paths === null) return
    const result = await apiOrToast('POST', `/api/envs/${Shell.env.id}/setup/scripts/write`, { paths, markDroplet: false })
    if (result) {
      showSuccessToast(result.written.length ? `${result.written.length} script(s) written` : 'Scripts are up to date')
      await loadScripts()
    }
  })
}

Object.assign(window, {
  loadRuns, runScript, openAddScript, pickScriptFile, addScript, renameScript, removeScript, viewScript, generateDefaults
})

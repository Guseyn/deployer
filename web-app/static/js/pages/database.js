// Database page: connection (env file db block), read-only tables, migrations.
// Every query goes through an SSH tunnel over the droplet (see web-app/lib/pg.js).

let dbInfo = null
let dbTables = []
let rowsState = { table: null, page: 1, k: '', v: '' }

window.pageInit = async ({ root, env }) => {
  root.querySelectorAll('[data-env-name]').forEach(e => { e.textContent = env.name })
  dbTables = []
  rowsState = { table: null, page: 1, k: '', v: '' }
  root.querySelector('[data-tables]').innerHTML = ''
  root.querySelector('[data-rows]').innerHTML = ''
  root.querySelector('[data-migrations]').innerHTML = ''
  await loadDbInfo()
}

async function loadDbInfo() {
  dbInfo = await api('GET', `/api/envs/${Shell.env.id}/db`)
  const box = Shell.root.querySelector('[data-db-info]')
  Shell.root.querySelector('[data-mig-dir]').textContent = dbInfo.migrations.dir
  if (!dbInfo.configured) {
    box.innerHTML = `No database in <code>${h(dbInfo.envFile)}</code> yet. <a href="#" onclick="event.preventDefault(); document.querySelector('#dlg-db-howto').showModal()">How to set one up</a>.`
    return
  }
  const db = dbInfo.db
  box.innerHTML = `
    <dl data-kv>
      <dt>Host</dt><dd data-mono>${h(db.host)}:${h(db.port)}</dd>
      <dt>Database</dt><dd data-mono>${h(db.database)}</dd>
      <dt>User</dt><dd data-mono>${h(db.user)}${db.hasPassword ? '' : ' <span data-pill data-status="warn">no password</span>'}</dd>
      <dt>SSL</dt><dd>${h(db.sslmode || 'default')}${db.capath ? ` · CA <span data-mono>${h(db.capath)}</span>` : ' · no CA file'}</dd>
      <dt>Saved in</dt><dd data-mono>${h(dbInfo.envFile)}</dd>
    </dl>`
}

/* ── connection dialog ───────────────────────────────────────────── */
function openConnection() {
  const dialog = document.querySelector('#dlg-db-conn')
  dialog.querySelector('[data-conn="url"]').value = ''
  dialog.querySelector('[data-conn="ca"]').value = ''
  dialog.querySelector('[data-conn-result]').innerHTML = ''
  dialog.querySelector('[data-env-file]').textContent = dbInfo ? dbInfo.envFile : ''
  dialog.showModal()
}

function connValues() {
  const dialog = document.querySelector('#dlg-db-conn')
  return { url: dialog.querySelector('[data-conn="url"]').value.trim(), ca: dialog.querySelector('[data-conn="ca"]').value.trim() }
}

function showConnResult(html) {
  document.querySelector('#dlg-db-conn [data-conn-result]').innerHTML = html
}

async function runTest(body) {
  try {
    const r = await api('POST', `/api/envs/${Shell.env.id}/db/test`, body)
    showConnResult(`<div data-notice="ok">Connected: ${h(r.version)}${r.size ? ` · ${h(r.size)}` : ''}</div>`)
    showSuccessToast('Connected to the database')
    return true
  } catch (error) {
    showConnResult(`<div data-notice="error">${h(error.message)}</div>`)
    showErrorToast(error.message)
    return false
  }
}

function testConnection(button) {
  return busy(button, async () => {
    const { url, ca } = connValues()
    if (!url) {
      showErrorToast('Paste the connection string first')
      return
    }
    await runTest({ url, ca })
  })
}

function testSaved(button) {
  return busy(button, () => runTest({}))
}

function saveConnection(button) {
  return busy(button, async () => {
    const { url, ca } = connValues()
    if (!url) {
      showErrorToast('Paste the connection string first')
      return
    }
    const preview = await apiOrToast('POST', `/api/envs/${Shell.env.id}/db/save`, { url, ca, preview: true })
    if (!preview) return
    const files = [{ path: preview.envFile, status: 'changed', selected: true, diff: preview.diff, why: 'db block (password hidden here)' }]
    if (preview.caFile) files.push({ path: preview.caFile, status: 'new', selected: true, why: 'CA certificate of the database', content: ca })
    const paths = await reviewChanges({ title: 'Save database settings', files, confirmText: 'Save' })
    if (paths === null) return
    const saved = await apiOrToast('POST', `/api/envs/${Shell.env.id}/db/save`, { url, ca })
    if (saved) {
      document.querySelector('#dlg-db-conn').close()
      showSuccessToast(`Saved to ${saved.envFile}. Deploy (git pull / restart) so the app gets it.`, 7000)
      await loadDbInfo()
    }
  })
}

/* ── tables ──────────────────────────────────────────────────────── */
function needsDb() {
  if (dbInfo && dbInfo.configured) return true
  showErrorToast('Save a connection first')
  return false
}

function loadTables(button) {
  if (!needsDb()) return
  return busy(button, async () => {
    const box = Shell.root.querySelector('[data-tables]')
    try {
      dbTables = await api('GET', `/api/envs/${Shell.env.id}/db/tables`)
    } catch (error) {
      box.innerHTML = `<div data-notice="error">${h(error.message)}</div>`
      showErrorToast(error.message)
      return
    }
    box.innerHTML = dbTables.length ? `
      <div data-table-wrap>
        <table data-table>
          <thead><tr><th>Table</th><th data-num>Rows (approx.)</th><th data-num>Size</th><th>Columns</th></tr></thead>
          <tbody>${dbTables.map(t => `
            <tr style="cursor:pointer" onclick="openTable('${h(t.name)}')">
              <td><b>${h(t.name)}</b></td>
              <td data-num>${t.approximateRows.toLocaleString()}</td>
              <td data-num>${formatBytes(t.bytes)}</td>
              <td data-font-size="sm" data-color="muted" style="white-space:normal">${h(t.columns.map(c => c.name).join(', '))}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>` : '<div data-card data-empty>No tables in the public schema yet.</div>'
  })
}

function openTable(name) {
  rowsState = { table: name, page: 1, k: '', v: '' }
  return loadRows()
}

async function loadRows() {
  const box = Shell.root.querySelector('[data-rows]')
  const t = dbTables.find(x => x.name === rowsState.table)
  const q = `page=${rowsState.page}&size=25${rowsState.k && rowsState.v ? `&k=${encodeURIComponent(rowsState.k)}&v=${encodeURIComponent(rowsState.v)}` : ''}`
  box.innerHTML = '<div data-card data-empty>Loading…</div>'
  let r
  try {
    r = await api('GET', `/api/envs/${Shell.env.id}/db/tables/${encodeURIComponent(rowsState.table)}?${q}`)
  } catch (error) {
    box.innerHTML = `<div data-notice="error">${h(error.message)}</div>`
    return
  }
  const cell = (v) => {
    if (v === null || v === undefined) return '<span data-color="muted">null</span>'
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v)
    return h(s.length > 200 ? s.slice(0, 200) + '…' : s)
  }
  box.innerHTML = `
    <div data-card is="e-stack" data-gap="md">
      <div data-toolbar>
        <h3 is="e-h" data-flex-grow>${h(r.table)} <span data-font-size="sm" data-color="muted">${r.total.toLocaleString()} row${r.total === 1 ? '' : 's'}${rowsState.v ? ' matching' : ''}</span></h3>
        <select data-input data-filter-k style="min-width:0;width:auto">${(t ? t.columns.map(c => c.name) : r.columns).map(c => `<option ${c === rowsState.k ? 'selected' : ''}>${h(c)}</option>`).join('')}</select>
        <input data-input data-filter-v placeholder="contains…" value="${h(rowsState.v)}" style="min-width:10rem">
        <button data-ghost onclick="filterRows()">Filter</button>
        <button data-ghost onclick="document.querySelector('[data-rows]').innerHTML = ''">Close</button>
      </div>
      <div data-table-wrap>
        <table data-table>
          <thead><tr>${r.columns.map(c => `<th>${h(c)}</th>`).join('')}</tr></thead>
          <tbody>${r.rows.map(row => `<tr>${r.columns.map(c => `<td title="${h(typeof row[c] === 'object' ? JSON.stringify(row[c]) : row[c])}">${cell(row[c])}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${r.columns.length}" data-color="muted">No rows</td></tr>`}</tbody>
        </table>
      </div>
      <div data-toolbar>
        <span data-font-size="sm" data-color="muted" data-flex-grow>Page ${r.page} of ${r.pages}</span>
        <button data-ghost ${r.page <= 1 ? 'disabled' : ''} onclick="pageRows(-1)">Previous</button>
        <button data-ghost ${r.page >= r.pages ? 'disabled' : ''} onclick="pageRows(1)">Next</button>
      </div>
    </div>`
  box.querySelector('[data-filter-v]').onkeydown = (e) => { if (e.key === 'Enter') filterRows() }
}

function filterRows() {
  const box = Shell.root.querySelector('[data-rows]')
  rowsState.k = box.querySelector('[data-filter-k]').value
  rowsState.v = box.querySelector('[data-filter-v]').value.trim()
  rowsState.page = 1
  return loadRows()
}

function pageRows(delta) {
  rowsState.page = Math.max(1, rowsState.page + delta)
  return loadRows()
}

/* ── migrations ──────────────────────────────────────────────────── */
function loadMigrations(button) {
  if (!needsDb()) return
  return busy(button, async () => {
    const box = Shell.root.querySelector('[data-migrations]')
    let r
    try {
      r = await api('GET', `/api/envs/${Shell.env.id}/db/migrations`)
    } catch (error) {
      box.innerHTML = `<div data-notice="error">${h(error.message)}</div>`
      showErrorToast(error.message)
      return
    }
    const notes = []
    if (!r.tableExists) notes.push('<div data-notice="warn">No <code>migrations</code> table in the database yet: no migration has run there.</div>')
    if (r.pending.length) notes.push(`<div data-notice="warn">${r.pending.length} pending: they run on the next deploy if <code>primary.js</code> calls <code>migrate()</code>, or with <code>ENV=${h(Shell.env.name)} npm run migrate</code> on the server.</div>`)
    else if (r.files.length) notes.push('<div data-notice="ok">All migration files are applied.</div>')
    box.innerHTML = `
      ${notes.join('')}
      ${r.files.length ? `
        <div data-table-wrap>
          <table data-table>
            <thead><tr><th>File</th><th>Status</th></tr></thead>
            <tbody>${r.files.map(f => `<tr><td data-mono>${h(f.name)}</td><td><span data-pill data-status="${f.applied ? 'done' : 'todo'}">${f.applied ? 'applied' : 'pending'}</span></td></tr>`).join('')}</tbody>
          </table>
        </div>` : `<div data-card data-empty>No .sql files in ${h(r.dir)}.</div>`}
      ${r.applied.some(a => !r.files.some(f => f.name === a.name)) ? `<div data-font-size="sm" data-color="muted">Applied in the database but not in the folder: ${h(r.applied.filter(a => !r.files.some(f => f.name === a.name)).map(a => a.name).join(', '))}</div>` : ''}`
  })
}

function initMigrations(button) {
  return busy(button, async () => {
    const plan = await apiOrToast('GET', `/api/envs/${Shell.env.id}/db/migration-system`)
    if (!plan) return
    const paths = await reviewChanges({
      title: 'Migration system',
      intro: 'A small runner (no framework): applies db/migrations/*.sql in order, each in a transaction, and records them.',
      files: plan.files,
      notes: plan.notes,
      confirmText: 'Write files'
    })
    if (paths === null) return
    const result = await apiOrToast('POST', `/api/envs/${Shell.env.id}/db/migration-system`, { paths })
    if (result) {
      showSuccessToast(result.written.length ? `${result.written.length} file(s) written` : 'Nothing to change')
      await loadDbInfo()
    }
  })
}

Object.assign(window, {
  openConnection, testConnection, testSaved, saveConnection, loadTables, openTable, filterRows, pageRows,
  loadMigrations, initMigrations
})

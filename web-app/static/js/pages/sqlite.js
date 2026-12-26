// SQLite DB page: the data folder on the server (a setting of the environment), and the
// read-only tables of the SQLite files in it (see web-app/lib/sqlite.js).

let sqliteInfo = null
let sqliteFile = null

window.pageInit = async ({ root }) => {
  sqliteFile = null
  resetTables()
  root.querySelector('[data-files]').innerHTML = ''
  sqliteInfo = await api('GET', `/api/envs/${Shell.env.id}/sqlite`)
  const input = root.querySelector('[data-folder]')
  input.value = sqliteInfo.folder || sqliteInfo.suggestedFolder || ''
  input.onkeydown = (e) => { if (e.key === 'Enter') saveFolder(root.querySelector('[data-save-folder]')) }
  root.querySelector('[data-work-dir]').textContent = sqliteInfo.workDir
  TableBrowser.rowsUrl = (table) => `/api/envs/${Shell.env.id}/sqlite/tables/${encodeURIComponent(table)}?file=${encodeURIComponent(sqliteFile)}`
  if (sqliteInfo.folder) {
    await loadSqlite()
  } else {
    root.querySelector('[data-tables]').innerHTML = `<div data-card data-empty>${sqliteInfo.suggestedFolder ? 'This path is from the env file. Save it to see the tables.' : 'Save the path to the data folder to see the tables.'}</div>`
  }
}

function saveFolder(button) {
  return busy(button, async () => {
    const folder = Shell.root.querySelector('[data-folder]').value.trim()
    if (!folder) {
      showErrorToast('Type the path to the data folder first')
      return
    }
    const saved = await apiOrToast('POST', `/api/envs/${Shell.env.id}/sqlite`, { folder })
    if (saved) {
      sqliteInfo.folder = saved.folder
      sqliteFile = null
      await loadSqlite()
    }
  })
}

function loadSqlite(button) {
  if (!sqliteInfo.folder) {
    showErrorToast('Save the path to the data folder first')
    return
  }
  return busy(button, async () => {
    const envId = Shell.env.id
    const files = Shell.root.querySelector('[data-files]')
    resetTables()
    Shell.root.querySelector('[data-tables]').innerHTML = '<div data-card data-empty>Loading…</div>'
    let r
    try {
      r = await api('GET', `/api/envs/${envId}/sqlite/tables${sqliteFile ? `?file=${encodeURIComponent(sqliteFile)}` : ''}`)
    } catch (error) {
      if (envId !== Shell.env.id) return
      sqliteFile = null
      files.innerHTML = ''
      Shell.root.querySelector('[data-tables]').innerHTML = `<div data-notice="error">${h(error.message)}</div>`
      return
    }
    if (envId !== Shell.env.id) return
    sqliteFile = r.file
    files.innerHTML = r.files.length ? `<select data-input aria-label="SQLite file" style="min-width:0;width:auto">${r.files.map(f => `<option value="${h(f.name)}" ${f.name === r.file ? 'selected' : ''}>${h(f.name)} · ${formatBytes(f.bytes)}</option>`).join('')}</select>` : ''
    const select = files.querySelector('select')
    if (select) {
      select.onchange = () => {
        sqliteFile = select.value
        loadSqlite()
      }
    }
    showTables(r.tables, { emptyText: r.file ? `No tables in ${r.file} yet.` : `No SQLite files in ${r.folder}.` })
  })
}

Object.assign(window, { saveFolder, loadSqlite })

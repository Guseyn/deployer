// The read-only tables of a database, and the rows of the one you open: shared by the
// PostgreSQL DB and SQLite DB pages. A page sets TableBrowser.rowsUrl, then calls showTables().

const TableBrowser = {
  rowsUrl: null, // (table name) → URL of its rows
  tables: [],
  state: { table: null, page: 1, k: '', v: '' }
}

function resetTables() {
  TableBrowser.tables = []
  TableBrowser.state = { table: null, page: 1, k: '', v: '' }
  Shell.root.querySelector('[data-tables]').innerHTML = ''
  Shell.root.querySelector('[data-rows]').innerHTML = ''
}

/** tables: [{ name, rows, bytes?, columns: [{ name }] }] */
function showTables(tables, { rowsLabel = 'Rows', emptyText }) {
  resetTables()
  TableBrowser.tables = tables
  const hasSize = tables.some(t => t.bytes !== undefined)
  Shell.root.querySelector('[data-tables]').innerHTML = tables.length ? `
    <div data-table-wrap>
      <table data-table>
        <thead><tr><th>Table</th><th data-num>${h(rowsLabel)}</th>${hasSize ? '<th data-num>Size</th>' : ''}<th>Columns</th></tr></thead>
        <tbody>${tables.map((t, i) => `
          <tr style="cursor:pointer" onclick="openTable(${i})">
            <td><b>${h(t.name)}</b></td>
            <td data-num>${t.rows.toLocaleString()}</td>
            ${hasSize ? `<td data-num>${formatBytes(t.bytes)}</td>` : ''}
            <td data-font-size="sm" data-color="muted" style="white-space:normal">${h(t.columns.map(c => c.name).join(', '))}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>` : `<div data-card data-empty>${h(emptyText)}</div>`
}

function openTable(index) {
  TableBrowser.state = { table: TableBrowser.tables[index].name, page: 1, k: '', v: '' }
  return loadRows({ scroll: true })
}

function cellHtml(v) {
  if (v === null || v === undefined) return '<span data-color="muted">null</span>'
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v)
  return h(s.length > 200 ? s.slice(0, 200) + '…' : s)
}

async function loadRows({ scroll = false } = {}) {
  const box = Shell.root.querySelector('[data-rows]')
  const state = TableBrowser.state
  const url = new URL(TableBrowser.rowsUrl(state.table), location.origin)
  url.searchParams.set('page', state.page)
  url.searchParams.set('size', 25)
  if (state.k && state.v) {
    url.searchParams.set('k', state.k)
    url.searchParams.set('v', state.v)
  }
  box.innerHTML = '<div data-card data-empty>Loading…</div>'
  let r
  try {
    r = await api('GET', url.pathname + url.search)
  } catch (error) {
    if (state === TableBrowser.state) box.innerHTML = `<div data-notice="error">${h(error.message)}</div>`
    return
  }
  // another table was opened meanwhile
  if (state !== TableBrowser.state) return
  box.innerHTML = `
    <div data-card is="e-stack" data-gap="md">
      <div data-toolbar>
        <h3 is="e-h" data-flex-grow>${h(r.table)} <span data-font-size="sm" data-color="muted">${r.total.toLocaleString()} row${r.total === 1 ? '' : 's'}${state.v ? ' matching' : ''}</span></h3>
        <select data-input data-filter-k style="min-width:0;width:auto">${r.columns.map(c => `<option ${c === state.k ? 'selected' : ''}>${h(c)}</option>`).join('')}</select>
        <input data-input data-filter-v placeholder="contains…" value="${h(state.v)}" style="min-width:10rem">
        <button data-ghost onclick="filterRows()">Filter</button>
        <button data-ghost onclick="document.querySelector('[data-rows]').innerHTML = ''">Close</button>
      </div>
      <div data-table-wrap>
        <table data-table>
          <thead><tr>${r.columns.map(c => `<th>${h(c)}</th>`).join('')}</tr></thead>
          <tbody>${r.rows.map(row => `<tr>${r.columns.map(c => `<td title="${h(typeof row[c] === 'object' ? JSON.stringify(row[c]) : row[c])}">${cellHtml(row[c])}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${r.columns.length}" data-color="muted">No rows</td></tr>`}</tbody>
        </table>
      </div>
      <div data-toolbar>
        <span data-font-size="sm" data-color="muted" data-flex-grow>Page ${r.page} of ${r.pages}</span>
        <button data-ghost ${r.page <= 1 ? 'disabled' : ''} onclick="pageRows(-1)">Previous</button>
        <button data-ghost ${r.page >= r.pages ? 'disabled' : ''} onclick="pageRows(1)">Next</button>
      </div>
    </div>`
  box.querySelector('[data-filter-v]').onkeydown = (e) => { if (e.key === 'Enter') filterRows() }
  if (scroll) box.scrollIntoView({ block: 'nearest' })
}

function filterRows() {
  const box = Shell.root.querySelector('[data-rows]')
  Object.assign(TableBrowser.state, {
    k: box.querySelector('[data-filter-k]').value,
    v: box.querySelector('[data-filter-v]').value.trim(),
    page: 1
  })
  return loadRows()
}

function pageRows(delta) {
  TableBrowser.state.page = Math.max(1, TableBrowser.state.page + delta)
  return loadRows()
}

Object.assign(window, { TableBrowser, resetTables, showTables, openTable, filterRows, pageRows })

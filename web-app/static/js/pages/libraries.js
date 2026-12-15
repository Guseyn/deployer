// Libraries page (one project): vendored nodes / EHTML / e-ui / e-dev copies vs their sources.

const LIB_STATUS = {
  'up-to-date': ['done', 'up to date'],
  outdated: ['partial', 'outdated'],
  modified: ['failed', 'edited in project'],
  differs: ['partial', 'differs'],
  'no-source': ['todo', 'no source']
}
const libKind = () => Shell.root.querySelector('[data-lib-source]').value
const libPill = (status, extra = '') => `<span class="pill" data-status="${(LIB_STATUS[status] || ['todo'])[0]}">${(LIB_STATUS[status] || [status, status])[1]}${extra}</span>`

window.pageInit = async ({ root }) => {
  root.querySelector('[data-lib-source]').onchange = () => loadLibraries()
  await loadLibraries()
}

async function loadLibraries(button) {
  const target = Shell.root.querySelector('[data-libraries]')
  await busy(button, async () => {
    target.innerHTML = '<div class="card empty">Comparing…</div>'
    const r = await apiOrToast('GET', `/api/projects/${urlParams.id}/libraries?source=${libKind()}`)
    if (!r) { target.innerHTML = ''; return }
    if (r.libraries.length === 0) {
      target.innerHTML = '<div class="card empty">No vendored libraries found (looked for nodes/cluster.js, js/ehtml/main.js, js/e-ui/e-dialog.js, js/e-dev/loader.js).</div>'
      return
    }
    target.innerHTML = r.libraries.map(l => {
      const files = l.diff ? [...l.diff.changed.map(f => ['~', f]), ...l.diff.added.map(f => ['+', f]), ...l.diff.removed.map(f => ['−', f])] : []
      const edited = l.edited && l.edited.count ? [...l.edited.changed, ...l.edited.removed.map(f => f + ' (added in project)'), ...l.edited.added.map(f => f + ' (deleted in project)')] : []
      const canUpdate = l.status !== 'up-to-date' && l.status !== 'no-source'
      return `
        <div class="card" is="e-stack" data-gap="sm" style="margin-bottom:var(--e-spacing-md)">
          <div class="toolbar">
            <strong>${h(l.name)}</strong>
            <span class="mono small">${h(l.path)}</span>
            ${libPill(l.status, l.diff && l.diff.count ? ` · ${l.diff.count} file${l.diff.count === 1 ? '' : 's'}` : '')}
            ${l.uncommittedInProject ? '<span class="pill" data-status="partial">uncommitted in project</span>' : ''}
            <span class="grow"></span>
            ${l.status === 'modified' || l.status === 'differs' ? `<button class="ghost" onclick="reverseLib('${h(l.lib)}', '${h(l.path)}')">Copy back to checkout</button>` : ''}
            ${canUpdate ? `<button data-primary onclick="updateLib('${h(l.lib)}', '${h(l.path)}', '${h(l.status)}', ${Boolean(l.uncommittedInProject)})">Update from ${libKind()}</button>` : ''}
          </div>
          <div class="small muted">${l.lock ? `Locked: ${h(l.lock.source)} @ <span class="mono">${h((l.lock.sha || '?').slice(0, 7))}${/uncommitted/.test(l.lock.sha || '') ? '+uncommitted' : ''}</span>, ${h(new Date(l.lock.updatedAt).toLocaleDateString())}` : 'No vendor.lock.json entry'} · Source: <span class="mono">${h((l.source.sha || '').slice(0, 7))}</span></div>
          ${edited.length ? `<div class="notice warn small">Edited in the project since the locked commit (an update would overwrite these): <span class="mono">${edited.map(h).join(', ')}</span></div>` : ''}
          ${files.length ? `<details><summary class="small">Files that differ from the source (${files.length})</summary><pre class="diff">${files.map(([s, f]) => `<span class="${s === '+' ? 'add' : s === '−' ? 'del' : 'hunk'}">${s} ${h(f)}</span>`).join('\n')}</pre><p class="small muted">~ changed · + new in the source · − only in the project (removed by an update)</p></details>` : ''}
        </div>`
    }).join('') + '<p class="small muted">Commit the project before updating, so the change can be reviewed and reverted with git.</p>'
  })
}

async function updateLib(lib, path, status, uncommitted) {
  const warnings = []
  if (status === 'modified') warnings.push('This copy was edited in the project: the edits will be overwritten.')
  if (uncommitted) warnings.push('The project has uncommitted changes in these files.')
  if (warnings.length && !(await confirmAction(`${warnings.join(' ')} Update anyway?`, 'Update'))) return
  runJob(`/api/projects/${urlParams.id}/libraries/update`, { lib, path, source: libKind() }, () => loadLibraries())
}

async function reverseLib(lib, path) {
  if (!(await confirmAction(`Copy ${path} from this project into the local ${lib} checkout? Uncommitted changes there are overwritten.`, 'Copy back'))) return
  runJob(`/api/projects/${urlParams.id}/libraries/reverse`, { lib, path }, () => loadLibraries())
}

Object.assign(window, { loadLibraries, updateLib, reverseLib })

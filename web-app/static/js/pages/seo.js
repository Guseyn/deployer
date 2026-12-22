// SEO page: the setup checklist, read-only. Each step checks itself on the server
// (the project's files, git, the live site); the steps are run from the terminal
// app (deployer → project → SEO), which shows the changes before writing them.

const seoUrl = (path) => `/api/projects/${urlParams.id}/seo${path}${Shell.env ? `?env=${Shell.env.id}` : ''}`
const STATUS = { done: 'done', partial: 'partial', todo: 'skipped', blocked: 'failed' }

window.pageInit = async ({ root }) => {
  const box = root.querySelector('[data-seo-checklist]')
  box.innerHTML = '<p data-font-size="sm" data-color="muted">Checking each step…</p>'
  const seo = await apiOrToast('GET', seoUrl('/setup'))
  if (!seo) {
    box.innerHTML = ''
    return
  }
  root.querySelector('[data-seo-origin]').innerHTML = seo.origin
    ? `Checks use <b>${escapeHtml(seo.origin)}</b> (environment <b>${escapeHtml(seo.envName || '')}</b>) · <b>${seo.done} of ${seo.total}</b> done`
    : 'This environment has no domain yet (Setup → step 2).'
  box.innerHTML = seo.items.map(item => `
    <details data-seo-step>
      <summary data-check-row data-status="${item.status}">
        <span data-num>${item.status === 'done' ? '✓' : item.number}</span>
        <span data-elm="text">
          <span data-elm="title">${escapeHtml(item.title)}</span>
          <span data-elm="summary">${escapeHtml(item.summary)}</span>
        </span>
        <span data-pill data-status="${STATUS[item.status] || 'skipped'}">${escapeHtml(item.state || item.status)}</span>
      </summary>
      ${(item.lines || []).length
        ? `<ul data-seo-lines>${item.lines.map(l => `<li>${l.ok ? '✓' : '✗'} <code>${escapeHtml(l.label)}</code> ${escapeHtml(l.detail || '')}</li>`).join('')}</ul>`
        : ''}
    </details>`).join('')
}

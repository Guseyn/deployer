// Certificate page: live certificate of the domain + certbot's files on the server,
// like Super Admin → Certificates.

window.pageInit = async () => {
  await loadCertificates()
}

function daysChip(c) {
  if (c.status === 'unreachable') return '<span data-pill data-status="down">unreachable</span>'
  if (c.daysLeft === null || c.daysLeft === undefined) return `<span data-pill>${h(c.status || 'unknown')}</span>`
  const status = c.daysLeft < 0 ? 'down' : c.daysLeft < 14 ? 'warn' : 'up'
  return `<span data-pill data-status="${status}">${c.daysLeft < 0 ? `expired ${-c.daysLeft} days ago` : `${c.daysLeft} days left`}</span>`
}

function certCard(c) {
  const trusted = c.source === 'live'
    ? (c.isTrusted ? '<span data-pill data-status="up">trusted by browsers</span>' : `<span data-pill data-status="down">not trusted</span>`)
    : ''
  return `
    <div data-card data-cert-card>
      <h3 is="e-h" data-elm="cert-title" title="${h(c.label)}">${h(c.label)}</h3>
      <div data-chips>${daysChip(c)} ${trusted}</div>
      <div data-font-size="sm" data-color="muted">${c.source === 'live' ? 'What visitors get now (port 443)' : `On the server: ${h(c.file)}`}</div>
      ${c.error ? `<div data-notice="error">${h(c.error)}</div>` : `
        <dl data-kv>
          <dt>Issuer</dt><dd>${h(c.issuer || '—')}</dd>
          <dt>Subject</dt><dd>${h(c.subject || '—')}</dd>
          <dt>Valid from</dt><dd>${h(formatDate(c.validFrom))}</dd>
          <dt>Valid to</dt><dd>${h(formatDate(c.validTo))}</dd>
          ${c.trustError && !c.isTrusted && c.source === 'live' ? `<dt>Why not trusted</dt><dd>${h(c.trustError)}</dd>` : ''}
        </dl>
        ${c.subjectAltNames && c.subjectAltNames.length ? `<div data-elm="names">${c.subjectAltNames.map(n => `<span>${h(n)}</span>`).join('')}</div>` : ''}`}
    </div>`
}

async function loadCertificates(button) {
  const body = Shell.root.querySelector('[data-cert-body]')
  await busy(button, async () => {
    try {
      const r = await api('GET', `/api/envs/${Shell.env.id}/certificates`)
      const notes = []
      if (!r.domain) notes.push('<div data-notice="warn">No domain yet: Setup → step 2. Only the files on the server are shown.</div>')
      if (r.missingDir) notes.push('<div data-notice="warn">No <code>ssl/live</code> folder on the server yet: issue the certificate in Setup → step 7.</div>')
      notes.push(r.renewalCron.length
        ? `<div data-notice="ok">Renewal is scheduled (cron): <code>${h(r.renewalCron.join(' · '))}</code></div>`
        : '<div data-notice="warn">No renewal cron job found. Let\'s Encrypt certificates last 90 days: issue the certificate from Setup → step 7, which installs it.</div>')
      body.innerHTML = `
        <div is="e-stack" data-gap="md">${notes.join('')}</div>
        <div data-grid-cards style="margin-top:var(--e-spacing-lg)">${r.certificates.map(certCard).join('') || '<div data-card data-empty>No certificates found.</div>'}</div>`
    } catch (error) {
      showErrorToast(error.message)
      body.innerHTML = `<div data-notice="error">${h(error.message)}</div>`
    }
  })
}

async function renewNow(button) {
  const ok = await confirmAction(`Run certbot renew on ${Shell.env.name}? It only renews certificates that are due (under 30 days left), then restarts the app.`, 'Renew')
  if (!ok) return
  await busy(button, async () => {
    const result = await apiOrToast('POST', `/api/envs/${Shell.env.id}/setup/certificate`, { mode: 'renew' })
    if (result && result.job) {
      openJob(result.job.id, { onDone: () => loadCertificates() })
    }
  })
}

Object.assign(window, { loadCertificates, renewNow })

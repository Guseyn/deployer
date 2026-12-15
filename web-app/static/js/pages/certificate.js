// Certificate page: live certificate of the domain + certbot's files on the server,
// like Super Admin → Certificates.

window.pageInit = async () => {
  await loadCertificates()
}

function daysChip(c) {
  if (c.status === 'unreachable') return '<span class="pill" data-status="down">unreachable</span>'
  if (c.daysLeft === null || c.daysLeft === undefined) return `<span class="pill">${h(c.status || 'unknown')}</span>`
  const status = c.daysLeft < 0 ? 'down' : c.daysLeft < 14 ? 'warn' : 'up'
  return `<span class="pill" data-status="${status}">${c.daysLeft < 0 ? `expired ${-c.daysLeft} days ago` : `${c.daysLeft} days left`}</span>`
}

function certCard(c) {
  const trusted = c.source === 'live'
    ? (c.isTrusted ? '<span class="pill" data-status="up">trusted by browsers</span>' : `<span class="pill" data-status="down">not trusted</span>`)
    : ''
  return `
    <div class="card cert-card">
      <h3 is="e-h" class="cert-title" title="${h(c.label)}">${h(c.label)}</h3>
      <div class="chips">${daysChip(c)} ${trusted}</div>
      <div class="small muted">${c.source === 'live' ? 'What visitors get now (port 443)' : `On the server: ${h(c.file)}`}</div>
      ${c.error ? `<div class="notice error">${h(c.error)}</div>` : `
        <dl class="kv">
          <dt>Issuer</dt><dd>${h(c.issuer || '—')}</dd>
          <dt>Subject</dt><dd>${h(c.subject || '—')}</dd>
          <dt>Valid from</dt><dd>${h(formatDate(c.validFrom))}</dd>
          <dt>Valid to</dt><dd>${h(formatDate(c.validTo))}</dd>
          ${c.trustError && !c.isTrusted && c.source === 'live' ? `<dt>Why not trusted</dt><dd>${h(c.trustError)}</dd>` : ''}
        </dl>
        ${c.subjectAltNames && c.subjectAltNames.length ? `<div class="names">${c.subjectAltNames.map(n => `<span>${h(n)}</span>`).join('')}</div>` : ''}`}
    </div>`
}

async function loadCertificates(button) {
  const body = Shell.root.querySelector('[data-cert-body]')
  await busy(button, async () => {
    try {
      const r = await api('GET', `/api/envs/${Shell.env.id}/certificates`)
      const notes = []
      if (!r.domain) notes.push('<div class="notice warn">No domain yet: Setup → step 2. Only the files on the server are shown.</div>')
      if (r.missingDir) notes.push('<div class="notice warn">No <code>ssl/live</code> folder on the server yet: issue the certificate in Setup → step 7.</div>')
      notes.push(r.renewalCron.length
        ? `<div class="notice ok">Renewal is scheduled (cron): <code>${h(r.renewalCron.join(' · '))}</code></div>`
        : '<div class="notice warn">No renewal cron job found. Let\'s Encrypt certificates last 90 days: issue the certificate from Setup → step 7, which installs it.</div>')
      body.innerHTML = `
        <div is="e-stack" data-gap="md">${notes.join('')}</div>
        <div class="grid-cards" style="margin-top:var(--e-spacing-lg)">${r.certificates.map(certCard).join('') || '<div class="card empty">No certificates found.</div>'}</div>`
    } catch (error) {
      showErrorToast(error.message)
      body.innerHTML = `<div class="notice error">${h(error.message)}</div>`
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

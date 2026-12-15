// Processes page: the app container's processes (primary / workers) and the droplet's resources,
// like Super Admin → Processes.

let procTimer = null
let procLoading = false

window.pageInit = async ({ root }) => {
  root.querySelector('[data-auto]').onchange = (e) => {
    clearInterval(procTimer)
    if (e.target.checked) procTimer = setInterval(() => loadProcesses(null, { quietErrors: true }), 10000)
  }
  await loadProcesses()
}

function pct(used, total) {
  return total ? Math.round((used / total) * 100) : 0
}

function statCard(k, v, s, barPercent) {
  return `
    <div class="stat">
      <span class="k">${h(k)}</span>
      <span class="v">${v}</span>
      ${barPercent !== undefined ? `<div class="bar"><i style="width:${barPercent}%;${barPercent > 85 ? 'background:var(--st-failed)' : ''}"></i></div>` : ''}
      ${s ? `<span class="s">${s}</span>` : ''}
    </div>`
}

async function loadProcesses(button, { quietErrors = false } = {}) {
  if (procLoading) return
  procLoading = true
  if (button) button.disabled = true
  const root = Shell.root
  try {
    const r = await api('GET', `/api/envs/${Shell.env.id}/processes`)
    const host = r.host
    const memUsed = host.totalMemoryInBytes && host.availableMemoryInBytes !== null ? host.totalMemoryInBytes - host.availableMemoryInBytes : null
    root.querySelector('[data-chips]').innerHTML = [
      `<span class="pill" data-status="${r.isPrimaryRunning ? 'up' : 'down'}">primary ${r.isPrimaryRunning ? 'running' : 'not running'}</span>`,
      `<span class="pill" data-status="${r.numberOfWorkers > 0 ? 'up' : 'warn'}">${r.numberOfWorkers} worker${r.numberOfWorkers === 1 ? '' : 's'}</span>`,
      r.app ? `<span class="pill" data-status="${/^up/i.test(r.app.status) ? 'up' : 'down'}">${h(r.app.name)}: ${h(r.app.status)}</span>` : '<span class="pill" data-status="down">app container not found</span>',
      r.app && r.app.restarts ? `<span class="pill" data-status="warn">${r.app.restarts} restart(s)</span>` : ''
    ].join('')
    const load = host.loadAverage.length ? host.loadAverage.map(n => n.toFixed(2)).join(' · ') : '—'
    root.querySelector('[data-proc-body]').innerHTML = `
      <div class="stat-grid">
        ${statCard('Droplet', h(host.hostname || '—'), h(host.os || ''))}
        ${statCard('CPU load (1·5·15 min)', h(load), `${host.cpus || '?'} CPU${host.cpus === 1 ? '' : 's'}`, host.cpus && host.loadAverage[0] !== undefined ? Math.min(100, Math.round(host.loadAverage[0] / host.cpus * 100)) : undefined)}
        ${statCard('Memory', memUsed !== null ? `${formatBytes(memUsed)} / ${formatBytes(host.totalMemoryInBytes)}` : '—', host.availableMemoryInBytes !== null ? `${formatBytes(host.availableMemoryInBytes)} available` : '', memUsed !== null ? pct(memUsed, host.totalMemoryInBytes) : undefined)}
        ${statCard('Disk', host.diskUsedInBytes !== null ? `${formatBytes(host.diskUsedInBytes)} / ${formatBytes(host.diskTotalInBytes)}` : '—', host.diskFreeInBytes !== null ? `${formatBytes(host.diskFreeInBytes)} free` : '', host.diskUsedInBytes !== null ? pct(host.diskUsedInBytes, host.diskTotalInBytes) : undefined)}
        ${statCard('Uptime', h(host.uptime || '—'), h(host.docker ? `Docker ${host.docker}` : ''))}
        ${r.app ? statCard('App container', h(r.app.cpu || '—') + ' CPU', `${h(r.app.memory || '')}${r.app.startedAt ? ` · started ${h(timeAgo(r.app.startedAt))}` : ''}`) : ''}
      </div>

      <h3 is="e-h">Processes in ${h(r.app ? r.app.name : 'the app container')}</h3>
      ${r.psError ? `<div class="notice warn">${h(r.psError)}</div>` : ''}
      ${r.processes.length ? `
        <div class="table-wrap">
          <table class="data">
            <thead><tr><th>Role</th><th class="num">PID</th><th class="num">PPID</th><th class="num">CPU %</th><th class="num">Mem %</th><th class="num">RSS</th><th>Uptime</th><th>Command</th></tr></thead>
            <tbody>${r.processes.map(p => `
              <tr>
                <td><span class="pill" data-status="${p.role === 'primary' || p.role === 'worker' ? 'up' : ''}">${h(p.role)}</span></td>
                <td class="num">${p.pid}</td>
                <td class="num">${p.ppid}</td>
                <td class="num">${h(p.cpu)}</td>
                <td class="num">${h(p.mem)}</td>
                <td class="num">${formatBytes(p.rssInBytes)}</td>
                <td>${h(p.uptime)}</td>
                <td class="mono" title="${h(p.command)}">${h(p.command)}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>` : '<div class="card empty">No processes (is the container running?)</div>'}

      <h3 is="e-h">Containers on the droplet</h3>
      ${r.containers.length ? `
        <div class="table-wrap">
          <table class="data">
            <thead><tr><th>Name</th><th>State</th><th>Status</th><th>Image</th></tr></thead>
            <tbody>${r.containers.map(c => `
              <tr>
                <td class="mono">${h(c.name)}</td>
                <td><span class="pill" data-status="${c.state === 'running' ? 'up' : c.state === 'exited' ? 'down' : 'warn'}">${h(c.state)}</span></td>
                <td>${h(c.status)}</td>
                <td class="mono">${h(c.image)}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>` : '<div class="card empty">No containers.</div>'}`
  } catch (error) {
    if (!quietErrors) {
      showErrorToast(error.message)
      root.querySelector('[data-proc-body]').innerHTML = `<div class="notice error">${h(error.message)}</div>`
    }
  } finally {
    procLoading = false
    if (button) button.disabled = false
  }
}

Object.assign(window, { loadProcesses })

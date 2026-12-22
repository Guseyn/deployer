import { q } from '#web-app/lib/ssh.js'

// Read-only scripts for the Logs, Processes and Certificate pages (one SSH call each), modeled on
// InstruxMusic's Super Admin endpoints, but run from outside the app: on the host and in the container.

/** Finds the app container: by name, or by compose labels of the checkout folder */
function findContainer({ workDir, container }) {
  return `
WORK=${q(workDir)}
case "$WORK" in /*) ;; *) WORK="$HOME/$WORK" ;; esac
C=""
if [ -n ${q(container || '')} ] && docker inspect ${q(container || '_')} >/dev/null 2>&1; then C=${q(container || '')}; fi
if [ -z "$C" ]; then
  C=$(docker ps -a -q --filter "label=com.docker.compose.project.working_dir=$WORK" --filter "label=com.docker.compose.service=app" | head -1)
fi`
}

/* ── Logs ──────────────────────────────────────────────────────── */
export function logsScript({ workDir, container, lines = 100, search = '', errorsOnly = false }) {
  const n = Math.min(Math.max(Number(lines) || 100, 10), 5000)
  const filters = [
    search ? `grep -i -F -- ${q(search)}` : null,
    errorsOnly ? "grep -i -E 'error|exception|unhandled|✖|failed|fatal|EADDRINUSE|ECONN'" : null
  ].filter(Boolean)
  // with a filter, look through a bigger tail of the file, then keep the last n matches
  const pipeline = filters.length ? `tail -n 200000 | ${filters.join(' | ')} | tail -n ${n}` : `tail -n ${n}`
  // output.log (host, then container) when it has something; otherwise what the container
  // printed (docker logs), e.g. an app that logs only to stdout; an empty output.log last
  const dockerTail = filters.length ? 200000 : n
  return `${findContainer({ workDir, container })}
if [ -s "$WORK/output.log" ]; then
  echo "@@SOURCE host $WORK/output.log"
  echo "@@META $(stat -c '%s %Y' "$WORK/output.log") $(wc -l < "$WORK/output.log")"
  echo "@@LINES"
  cat "$WORK/output.log" | ${pipeline} || true
elif [ -n "$C" ] && [ "$(docker inspect -f '{{.State.Running}}' "$C")" = "true" ] && docker exec "$C" test -s output.log 2>/dev/null; then
  echo "@@SOURCE container $(docker inspect -f '{{.Name}}' "$C" | tr -d /):$(docker inspect -f '{{.Config.WorkingDir}}' "$C")/output.log"
  echo "@@META $(docker exec "$C" stat -c '%s %Y' output.log) $(docker exec "$C" sh -c 'wc -l < output.log')"
  echo "@@LINES"
  docker exec "$C" cat output.log | ${pipeline} || true
elif [ -n "$C" ]; then
  echo "@@SOURCE docker $(docker inspect -f '{{.Name}}' "$C" | tr -d /)"
  echo "@@CONTAINER $(docker inspect -f '{{.Name}} {{.State.Status}}' "$C" | tr -d /)"
  echo "@@LINES"
  docker logs --tail ${dockerTail} "$C" 2>&1 | sed 's/\\x1b\\[[0-9;]*m//g' | ${pipeline} || true
elif [ -f "$WORK/output.log" ]; then
  echo "@@SOURCE host $WORK/output.log"
  echo "@@META $(stat -c '%s %Y' "$WORK/output.log") 0"
  echo "@@LINES"
else
  echo "@@SOURCE none $WORK/output.log"
  if [ -n "$C" ]; then echo "@@CONTAINER $(docker inspect -f '{{.Name}} {{.State.Status}}' "$C" | tr -d /)"; fi
fi`
}

export function parseLogs(stdout) {
  const out = { exists: false, source: null, file: null, lines: [] }
  const [head, ...rest] = stdout.split('\n@@LINES\n')
  for (const line of head.split('\n')) {
    let m
    if ((m = line.match(/^@@SOURCE (\w+) (.*)$/))) {
      out.source = m[1]
      out.file = m[2]
      out.exists = m[1] !== 'none'
    } else if ((m = line.match(/^@@META (\d+) (\d+) (\d+)/))) {
      out.sizeInBytes = Number(m[1])
      out.modifiedAt = new Date(Number(m[2]) * 1000).toISOString()
      out.linesCount = Number(m[3])
    } else if ((m = line.match(/^@@CONTAINER (\S+) (\S+)/))) {
      out.container = { name: m[1], status: m[2] }
    }
  }
  if (rest.length) {
    out.lines = rest.join('\n@@LINES\n').replace(/\n$/, '').split('\n').filter((l, i, a) => !(l === '' && i === a.length - 1))
  }
  return out
}

/* ── Processes ─────────────────────────────────────────────────── */
export function processesScript({ workDir, container }) {
  return `${findContainer({ workDir, container })}
echo "@@HOST"
echo "hostname=$(hostname)"
echo "os=$(. /etc/os-release 2>/dev/null && echo "$PRETTY_NAME")"
echo "cpus=$(nproc)"
echo "load=$(cut -d' ' -f1-3 /proc/loadavg)"
echo "mem=$(free -b | awk '/^Mem:/ {print $2" "$7}')"
echo "disk=$(df -B1 / | awk 'NR==2 {print $2" "$3" "$4}')"
echo "uptime=$(cut -d' ' -f1 /proc/uptime)"
echo "docker=$(docker --version 2>/dev/null)"
echo "@@CONTAINERS"
docker ps -a --format '{{.Names}}\\t{{.State}}\\t{{.Status}}\\t{{.Image}}' 2>/dev/null || true
if [ -n "$C" ]; then
  echo "@@APP $(docker inspect -f '{{.Name}}\\t{{.State.Status}}\\t{{.State.StartedAt}}\\t{{.RestartCount}}' "$C" | tr -d /)"
  echo "@@STATS"
  docker stats --no-stream --format '{{.CPUPerc}}\\t{{.MemUsage}}' "$C" 2>/dev/null || true
  if [ "$(docker inspect -f '{{.State.Running}}' "$C")" = "true" ]; then
    echo "@@PS"
    docker exec "$C" ps -A -o pid=,ppid=,pcpu=,pmem=,rss=,etimes=,args= 2>&1 || echo "@@PSERROR ps is not available in the container (install procps)"
  fi
fi`
}

function duration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0))
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m ${s % 60}s`
}

export function parseProcesses(stdout) {
  const sections = {}
  let current = null
  for (const line of stdout.split('\n')) {
    const m = line.match(/^@@(\w+)(?: (.*))?$/)
    if (m) {
      current = m[1]
      sections[current] = sections[current] || []
      if (m[2] !== undefined) sections[current].push(m[2])
      continue
    }
    if (current && line.trim() !== '') sections[current].push(line)
  }
  const kv = Object.fromEntries((sections.HOST || []).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
  const [memTotal, memAvailable] = (kv.mem || '').split(' ').map(Number)
  const [diskTotal, diskUsed, diskFree] = (kv.disk || '').split(' ').map(Number)
  const host = {
    hostname: kv.hostname || '',
    os: kv.os || '',
    cpus: Number(kv.cpus) || null,
    loadAverage: (kv.load || '').split(' ').filter(Boolean).map(Number),
    totalMemoryInBytes: memTotal || null,
    availableMemoryInBytes: memAvailable || null,
    diskTotalInBytes: diskTotal || null,
    diskUsedInBytes: diskUsed || null,
    diskFreeInBytes: diskFree || null,
    uptime: kv.uptime ? duration(kv.uptime) : '',
    docker: kv.docker || ''
  }
  const containers = (sections.CONTAINERS || []).map(l => {
    const [name, state, status, image] = l.split('\t')
    return { name, state, status, image }
  })
  let app = null
  if (sections.APP && sections.APP[0]) {
    const [name, status, startedAt, restarts] = sections.APP[0].split('\t')
    const [cpu, mem] = ((sections.STATS || [])[0] || '').split('\t')
    app = { name, status, startedAt, restarts: Number(restarts) || 0, cpu: cpu || null, memory: mem || null }
  }

  const psError = (sections.PSERROR || [])[0] || null
  const rows = (sections.PS || []).map(l => {
    const m = l.trim().match(/^(\d+)\s+(\d+)\s+([\d.]+)\s+([\d.]+)\s+(\d+)\s+(\d+)\s+(.*)$/)
    if (!m) return null
    return { pid: Number(m[1]), ppid: Number(m[2]), cpu: m[3], mem: m[4], rssInBytes: Number(m[5]) * 1024, uptime: duration(m[6]), command: m[7] }
  }).filter(Boolean)
  // nodes: the primary runs main.js; workers are node children of the primary
  const isNode = (p) => /(^|\/)node(\s|$)/.test(p.command.split(' ')[0]) || /^node\s/.test(p.command)
  const primary = rows.find(p => isNode(p) && /main\.js|primary/.test(p.command)) || rows.find(p => isNode(p) && !rows.some(o => o.pid === p.ppid && isNode(o)))
  for (const p of rows) {
    p.role = p === primary
      ? 'primary'
      : primary && p.ppid === primary.pid && isNode(p)
        ? 'worker'
        : /^npm|^sh -c|^\/bin\/sh/.test(p.command)
          ? 'launcher'
          : p.command.startsWith('ps ') ? 'this check' : 'other'
  }
  return {
    host,
    containers,
    app,
    processes: rows.filter(p => p.role !== 'this check'),
    isPrimaryRunning: Boolean(primary),
    numberOfWorkers: rows.filter(p => p.role === 'worker').length,
    psError
  }
}

/* ── Certificates ──────────────────────────────────────────────── */
export function certificatesScript({ workDir, appRoot }) {
  const ssl = appRoot ? `${appRoot}/ssl` : 'ssl'
  return `
WORK=${q(workDir)}
case "$WORK" in /*) ;; *) WORK="$HOME/$WORK" ;; esac
LIVE="$WORK/${ssl}/live"
if [ -d "$LIVE" ]; then
  for d in "$LIVE"/*/; do
    [ -f "$d/cert.pem" ] || continue
    echo "@@CERT $(basename "$d")"
    openssl x509 -in "$d/cert.pem" -noout -subject -issuer -startdate -enddate -ext subjectAltName 2>/dev/null | tr '\\n' '|'
    echo
  done
else
  echo "@@NOLIVE $LIVE"
fi
echo "@@CRON $(crontab -l 2>/dev/null | grep -E 'certbot|renew-certificate' | head -3 | tr '\\n' '|')"`
}

export function parseCertificates(stdout) {
  const files = []
  let missingDir = null
  let cron = ''
  for (const line of stdout.split('\n')) {
    let m
    if ((m = line.match(/^@@CERT (.+)$/))) {
      files.push({ name: m[1], raw: '' })
    } else if ((m = line.match(/^@@NOLIVE (.+)$/))) {
      missingDir = m[1]
    } else if ((m = line.match(/^@@CRON ?(.*)$/))) {
      cron = m[1]
    } else if (files.length && line.trim()) {
      files[files.length - 1].raw += line
    }
  }
  const certificates = files.map(f => {
    const parts = Object.fromEntries(f.raw.split('|').map(p => {
      const i = p.indexOf('=')
      return i > 0 ? [p.slice(0, i).trim(), p.slice(i + 1).trim()] : [p.trim(), '']
    }))
    const sanLine = f.raw.split('|').find(p => /DNS:/.test(p)) || ''
    const validTo = parts.notAfter ? new Date(parts.notAfter) : null
    const daysLeft = validTo ? Math.floor((validTo - Date.now()) / 86400000) : null
    return {
      source: 'file',
      label: f.name,
      file: `ssl/live/${f.name}/cert.pem`,
      subject: parts.subject || '',
      issuer: parts.issuer || '',
      validFrom: parts.notBefore ? new Date(parts.notBefore).toISOString() : null,
      validTo: validTo ? validTo.toISOString() : null,
      daysLeft,
      status: daysLeft === null ? 'unknown' : daysLeft < 0 ? 'expired' : daysLeft < 14 ? 'expiring' : 'valid',
      subjectAltNames: sanLine.split(',').map(s => s.trim().replace(/^DNS:/, '')).filter(Boolean)
    }
  })
  return {
    certificates,
    missingDir,
    renewalCron: cron ? cron.split('|').filter(Boolean) : []
  }
}

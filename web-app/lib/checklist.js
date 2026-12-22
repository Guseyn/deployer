import { all, get, run, now } from '#web-app/db/open.js'

// The setup checklist of an environment. Items are done by their dialogs (a check passed or a
// script ran), or guessed from the project's files by "Check Project" (data.guessed = true).
// Nothing here talks to a server: that's what the dialog buttons are for.

export const ITEMS = [
  { key: 'droplet', title: 'Create a DigitalOcean droplet', summary: 'A Docker droplet and its IP address; generates the remote scripts' },
  { key: 'domain', title: 'Point the domain to DigitalOcean', summary: 'GoDaddy nameservers → DigitalOcean, A records → the droplet' },
  { key: 'ssh', title: 'SSH key for the droplet', summary: 'A key in ~/.ssh so scripts log in without a password' },
  { key: 'git', title: 'GitHub deploy key on the server', summary: 'The server can pull the repository, and has a checkout' },
  { key: 'docker', title: 'Docker on the server', summary: 'Docker and docker compose on the droplet (installed if missing)' },
  { key: 'compose', title: 'Docker compose files', summary: 'App and certbot compose files for this environment' },
  { key: 'run', title: 'First run', summary: 'Build and start the app (it starts with the temporary certificate)' },
  { key: 'certificate', title: "Let's Encrypt certificate", summary: 'Issue the certificate, install renewal, restart the app' }
]

export function getChecklist(envId) {
  const rows = all('SELECT * FROM checklist WHERE env_id = ?', Number(envId))
  const byItem = Object.fromEntries(rows.map(r => [r.item, r]))
  const items = ITEMS.map((item, i) => {
    const row = byItem[item.key]
    const data = row && row.data_json ? JSON.parse(row.data_json) : {}
    return {
      ...item,
      number: i + 1,
      status: row ? row.status : 'todo',
      guessed: Boolean(data.guessed),
      data,
      updatedAt: row ? row.updated_at : null
    }
  })
  const done = items.filter(i => i.status === 'done').length
  return { items, done, total: items.length, percent: Math.round(done / items.length * 100) }
}

/** Merges data into the item's stored data and sets its status. */
export function setItem(envId, item, status, data = {}) {
  if (!ITEMS.some(i => i.key === item)) {
    throw new Error(`Unknown checklist item: ${item}`)
  }
  const row = get('SELECT data_json FROM checklist WHERE env_id = ? AND item = ?', Number(envId), item)
  const merged = { ...(row && row.data_json ? JSON.parse(row.data_json) : {}), ...data }
  if (!('guessed' in data)) {
    delete merged.guessed // a real check or run replaces a guess
  }
  run(
    `INSERT INTO checklist (env_id, item, status, data_json, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(env_id, item) DO UPDATE SET status = excluded.status, data_json = excluded.data_json, updated_at = excluded.updated_at`,
    Number(envId), item, status, JSON.stringify(merged), now()
  )
}

/** Stores inputs without changing the status (e.g. the IP typed before testing it). */
export function saveItemData(envId, item, data) {
  const row = get('SELECT status FROM checklist WHERE env_id = ? AND item = ?', Number(envId), item)
  setItem(envId, item, row ? row.status : 'todo', data)
}

/** A guess only fills an item nobody has touched. */
export function guessItem(envId, item, evidence) {
  const row = get('SELECT 1 FROM checklist WHERE env_id = ? AND item = ?', Number(envId), item)
  if (!row) {
    setItem(envId, item, 'done', { guessed: true, evidence })
  }
}

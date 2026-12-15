import { handler, HttpError } from '#web-app/lib/http.js'
import { getSetting, setSetting } from '#web-app/db/open.js'

// Secrets (tokens, API keys) are write-only from the UI: we only report whether they're set.
const SECRET_KEYS = ['gsc_client_secret', 'gsc_refresh_token']
const PLAIN_KEYS = [
  'default_le_email', 'projects_dir',
  'nodes_path', 'ehtml_path', 'eui_path', 'e_dev_path',
  'gsc_client_id', 'autocomplete_enabled'
]

export function settingsView() {
  const view = {}
  for (const key of PLAIN_KEYS) {
    view[key] = getSetting(key, '')
  }
  for (const key of SECRET_KEYS) {
    view[`${key}_set`] = Boolean(getSetting(key))
  }
  return view
}

export default {
  get: handler(() => settingsView()),

  save: handler(({ body }) => {
    for (const [key, value] of Object.entries(body)) {
      if (PLAIN_KEYS.includes(key)) {
        setSetting(key, typeof value === 'string' ? value.trim() : value)
      } else if (SECRET_KEYS.includes(key)) {
        // empty means "keep the current one"; use clear_<key> to remove
        if (typeof value === 'string' && value.trim()) {
          setSetting(key, value.trim())
        }
      } else if (key.startsWith('clear_') && SECRET_KEYS.includes(key.slice(6)) && value) {
        setSetting(key.slice(6), null)
      } else {
        throw new HttpError(400, `Unknown setting: ${key}`)
      }
    }
    return settingsView()
  })
}

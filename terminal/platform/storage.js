import fs from 'node:fs'
import path from 'node:path'

// localStorage that survives restarts: a JSON file (data/ is git-ignored).
// Used by EHTML's e-local-storage-value and the remembered environment.
export default function installStorage(file) {
  let items = {}
  try {
    items = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    // no file yet (or unreadable): start empty
  }
  const save = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(items, null, 2) + '\n')
  }
  const storage = {
    get length() {
      return Object.keys(items).length
    },
    key(index) {
      return Object.keys(items)[index] ?? null
    },
    getItem(key) {
      return Object.hasOwn(items, key) ? items[key] : null
    },
    setItem(key, value) {
      items[key] = String(value)
      save()
    },
    removeItem(key) {
      delete items[key]
      save()
    },
    clear() {
      items = {}
      save()
    }
  }
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true })
}

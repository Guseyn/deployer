import fs from 'fs'
import path from 'path'

import { capture } from '#web-app/lib/exec.js'
import { HttpError } from '#web-app/lib/http.js'

// Native macOS file dialogs (Finder's "choose folder / choose file / save as"), opened by the
// deployer server, which runs on this Mac as you. They return real paths, which a browser
// file picker can't. Other systems get a 501 and the page falls back to a typed path.

const TIMEOUT_MS = 10 * 60 * 1000 // a dialog can stay open while you look for the folder

/** AppleScript string literal */
function as(text) {
  return `"${String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function existingDir(dir) {
  let current = dir ? path.resolve(dir) : null
  while (current && !fs.existsSync(current)) {
    current = path.dirname(current)
  }
  return current
}

async function osascript(lines) {
  if (process.platform !== 'darwin') {
    throw new HttpError(501, 'Native file dialogs need macOS: type the path instead')
  }
  // System Events brings the dialog in front of the browser
  const script = [
    'tell application "System Events"',
    '  activate',
    ...lines.map(l => `  ${l}`),
    'end tell',
    'POSIX path of picked'
  ].join('\n')
  const result = await capture('osascript', ['-e', script], { timeoutMs: TIMEOUT_MS })
  if (result.code !== 0) {
    if (/User canceled|-128/.test(result.stderr)) {
      return null
    }
    throw new HttpError(500, `The file dialog failed: ${result.stderr.trim() || `osascript exited with ${result.code}`}`)
  }
  return result.stdout.trim()
}

/** Folder picker. Returns the folder path (no trailing slash) or null when cancelled. */
export async function chooseFolder({ prompt = 'Choose a folder', defaultLocation } = {}) {
  const location = existingDir(defaultLocation)
  const picked = await osascript([
    `set picked to choose folder with prompt ${as(prompt)}${location ? ` default location (POSIX file ${as(location)})` : ''}`
  ])
  return picked ? picked.replace(/\/+$/, '') : null
}

/** File picker. Returns the file path or null. */
export async function chooseFile({ prompt = 'Choose a file', defaultLocation } = {}) {
  const location = existingDir(defaultLocation)
  return osascript([
    `set picked to choose file with prompt ${as(prompt)}${location ? ` default location (POSIX file ${as(location)})` : ''}`
  ])
}

/**
 * "Save as" dialog: returns the chosen path (the file isn't created) or null.
 * macOS asks itself before replacing an existing file.
 */
export async function chooseFileName({ prompt = 'Save as', defaultLocation, defaultName = '' } = {}) {
  const location = existingDir(defaultLocation)
  return osascript([
    `set picked to choose file name with prompt ${as(prompt)}${defaultName ? ` default name ${as(defaultName)}` : ''}${location ? ` default location (POSIX file ${as(location)})` : ''}`
  ])
}

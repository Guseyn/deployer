const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([type="hidden"]):not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(', ')

const DIRECTIONS = {
  ArrowUp: { axis: 'y', sign: -1 },
  ArrowDown: { axis: 'y', sign: 1 },
  ArrowLeft: { axis: 'x', sign: -1 },
  ArrowRight: { axis: 'x', sign: 1 }
}

const TEXT_INPUTS = new Set(['text', 'search', 'email', 'password', 'url', 'tel', ''])
const NO_ARROW_INPUTS = new Set(['checkbox', 'button', 'submit', 'reset', 'file', 'color'])

/**
 * <term-arrows data-scope="term-app"></term-arrows>
 *
 * Arrow keys move focus, as Tab does, but by where things are on screen: to
 * the nearest focusable element above, below, left or right of the focused
 * one (Left/Right only to elements on the same lines). The open dialog, if
 * there is one, is the scope; otherwise data-scope.
 *
 * Controls that use arrows themselves keep them: Left/Right move the caret
 * in a text field, a select or textarea keeps all four, and a focused
 * scrollable box (the job log) scrolls with Up/Down until it can't. When no
 * element lies in that direction, the key is left alone (the page scrolls).
 *
 * Up/Down stay in the focused element's region: an element marked
 * data-arrow-region (the project sidebar) or the rest of the page. Only
 * Left/Right (and Tab) cross between them.
 */
class TermArrows extends HTMLElement {
  #onKeyDown = event => this.#move(event)

  connectedCallback() {
    window.addEventListener('keydown', this.#onKeyDown)
  }

  disconnectedCallback() {
    window.removeEventListener('keydown', this.#onKeyDown)
  }

  #move(event) {
    const direction = DIRECTIONS[event.key]
    if (!direction || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return
    }
    const from = document.activeElement
    if (from && from !== document.body && keepsArrow(from, event.key)) {
      return
    }
    const scope = this.#scope()
    if (!scope) {
      return
    }
    let candidates = [...scope.querySelectorAll(FOCUSABLE)].filter(element => element !== from && isVisible(element))
    if (direction.axis === 'y' && from && from !== document.body) {
      const region = regionOf(from)
      candidates = candidates.filter(element => regionOf(element) === region)
    }
    const target = from && from !== document.body && scope.contains(from)
      ? nearest(from.getBoundingClientRect(), direction, candidates)
      : candidates[0]
    if (target) {
      event.preventDefault()
      target.focus()
    }
  }

  #scope() {
    const dialogs = document.querySelectorAll('dialog[open]')
    if (dialogs.length) {
      return dialogs[dialogs.length - 1]
    }
    return document.querySelector(this.getAttribute('data-scope') || 'body')
  }
}

function regionOf(element) {
  return element.closest('[data-arrow-region]')
}

function keepsArrow(element, key) {
  const tag = element.tagName
  if (tag === 'SELECT' || tag === 'TEXTAREA' || element.isContentEditable) {
    return true
  }
  if (tag === 'INPUT') {
    const type = (element.getAttribute('type') || '').toLowerCase()
    if (NO_ARROW_INPUTS.has(type)) {
      return false // checkboxes and buttons don't use arrows: they move on
    }
    if (!TEXT_INPUTS.has(type)) {
      return true // number, range, date, …
    }
    return key === 'ArrowLeft' || key === 'ArrowRight'
  }
  if (key === 'ArrowUp') {
    return element.scrollTop > 0
  }
  if (key === 'ArrowDown') {
    return element.scrollTop + element.clientHeight < element.scrollHeight
  }
  return false
}

function isVisible(element) {
  const rect = element.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0 && !element.closest('[hidden]')
}

/**
 * The candidate nearest to `from` in `direction`: the smallest gap along
 * the direction, then the least sideways offset (0 when they overlap), then
 * the closest start (so Down from a short tab picks the row below it, not
 * one far to the side).
 */
function nearest(from, { axis, sign }, candidates) {
  let best = null
  let bestScore = Infinity
  for (const element of candidates) {
    const rect = element.getBoundingClientRect()
    let gap
    let sideways
    let start
    if (axis === 'y') {
      gap = sign > 0 ? rect.top - from.bottom : from.top - rect.bottom
      sideways = Math.max(0, rect.left - from.right, from.left - rect.right)
      start = Math.abs(rect.left - from.left)
    } else {
      gap = sign > 0 ? rect.left - from.right : from.left - rect.right
      sideways = Math.max(0, rect.top - from.bottom, from.top - rect.bottom)
      if (sideways > 0) {
        continue // Left/Right stay on the same lines
      }
      start = Math.abs(rect.top - from.top)
    }
    if (gap < 0) {
      continue
    }
    const score = gap * 1000 + sideways * 100 + start
    if (score < bestScore) {
      bestScore = score
      best = element
    }
  }
  return best
}

customElements.define('term-arrows', TermArrows)

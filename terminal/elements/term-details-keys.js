/**
 * <term-details-keys></term-details-keys>
 *
 * Space opens and closes the <details> the focused element is in: from its
 * summary (the remote scripts' [ ▶ run ] runs on Enter, its row opens on
 * Space) or from inside the open part, where closing puts focus back on
 * the summary's first control. Enter activates, Space expands; text fields
 * keep Space for typing. The summary itself is no stop of its own
 * (tabindex="-1"), so Enter never toggles it.
 */
class TermDetailsKeys extends HTMLElement {
  #onKeyDown = event => this.#toggle(event)

  connectedCallback() {
    window.addEventListener('keydown', this.#onKeyDown, true)
  }

  disconnectedCallback() {
    window.removeEventListener('keydown', this.#onKeyDown, true)
  }

  #toggle(event) {
    if (event.key !== ' ' || event.altKey || event.ctrlKey || event.metaKey) {
      return
    }
    const target = document.activeElement
    if (!target || target.closest('input, textarea, select, [contenteditable]')) {
      return
    }
    const details = target.closest('details')
    const summary = details && details.querySelector(':scope > summary')
    if (!summary || target.closest('dialog') !== details.closest('dialog')) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const fromInside = !summary.contains(target)
    details.open = !details.open
    if (fromInside) {
      const first = summary.querySelector('button, a[href], input, select, [tabindex]:not([tabindex="-1"])')
      ;(first || summary).focus()
    }
  }
}

customElements.define('term-details-keys', TermDetailsKeys)

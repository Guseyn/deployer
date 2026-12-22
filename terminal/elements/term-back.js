/**
 * <term-back></term-back>
 *
 * Esc and Backspace: close the open dialog, or else go back a page.
 *
 * It listens in the capture phase and decides synchronously, before
 * e-dialog's own Escape handler closes the dialog (an e-kbd action would run
 * a microtask later, see no dialog, and also go back). With a dialog open,
 * Esc is left to the dialog; Backspace closes it. Backspace in a text field
 * keeps deleting.
 */
class TermBack extends HTMLElement {
  #onKeyDown = event => this.#handle(event)

  connectedCallback() {
    window.addEventListener('keydown', this.#onKeyDown, { capture: true })
  }

  disconnectedCallback() {
    window.removeEventListener('keydown', this.#onKeyDown, { capture: true })
  }

  #handle(event) {
    if (event.key !== 'Escape' && event.key !== 'Backspace') {
      return
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return
    }
    const tag = event.target && event.target.tagName
    if (event.key === 'Backspace' && (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target.isContentEditable)) {
      return
    }
    const dialogs = document.querySelectorAll('dialog[open]')
    if (dialogs.length) {
      if (event.key === 'Backspace') {
        event.preventDefault()
        dialogs[dialogs.length - 1].close()
      }
      return
    }
    event.preventDefault()
    history.back()
  }
}

customElements.define('term-back', TermBack)

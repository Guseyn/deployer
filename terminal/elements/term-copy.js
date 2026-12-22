/**
 * <term-copy></term-copy>
 *
 * Copy on select, as many terminals do. The app takes the mouse (clicks,
 * scrolling), so the terminal's own selection doesn't work inside it;
 * TermDOM selects text itself instead (drag, double-click a word,
 * triple-click a line). When the mouse is released over a selection, its
 * text goes to the clipboard (copyText → pbcopy) and a toast says so.
 * Selections inside text fields are left alone: they are for editing.
 */
class TermCopy extends HTMLElement {
  #onMouseUp = () => setTimeout(() => this.#copy())

  connectedCallback() {
    document.addEventListener('mouseup', this.#onMouseUp, true)
  }

  disconnectedCallback() {
    document.removeEventListener('mouseup', this.#onMouseUp, true)
  }

  #copy() {
    const active = document.activeElement
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
      return
    }
    const selection = window.getSelection()
    const text = selection ? selection.toString() : ''
    if (text.trim()) {
      window.copyText(text)
    }
  }
}

customElements.define('term-copy', TermCopy)

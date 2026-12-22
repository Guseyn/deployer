/**
 * <term-auto-refresh data-seconds="5" data-action="retrigger('#logs-json')">
 *   <label><input type="checkbox"> auto-refresh 5s</label>
 * </term-auto-refresh>
 *
 * While its checkbox is checked, runs data-action every data-seconds (an
 * action string, like EHTML's data-actions-on-response). Stops when the
 * element leaves the page.
 */
class TermAutoRefresh extends HTMLElement {
  #timer = null
  #onChange = () => this.#update()

  connectedCallback() {
    this.addEventListener('change', this.#onChange)
    this.#update()
  }

  disconnectedCallback() {
    this.removeEventListener('change', this.#onChange)
    clearInterval(this.#timer)
    this.#timer = null
  }

  #update() {
    clearInterval(this.#timer)
    this.#timer = null
    const box = this.querySelector('input[type=checkbox]')
    if (!box || !box.checked) {
      return
    }
    const seconds = Number(this.getAttribute('data-seconds')) || 5
    // eslint-disable-next-line no-new-func
    const action = new Function(this.getAttribute('data-action') || '')
    this.#timer = setInterval(() => {
      if (!document.querySelector('dialog[open]')) {
        action.call(this)
      }
    }, seconds * 1000)
  }
}

customElements.define('term-auto-refresh', TermAutoRefresh)

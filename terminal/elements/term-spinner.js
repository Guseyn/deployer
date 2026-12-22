const FRAMES = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'

/**
 * <term-spinner id="logs-loading">loading logs</term-spinner>
 *
 * A spinning braille frame before its text. TermDOM has no CSS animations,
 * so the frame turns on a timer, only while the spinner is shown.
 *
 * EHTML shows and hides it: point an e-json's or an e-form button's
 * data-ajax-icon at it ("#logs-loading"), and EHTML sets its display to ''
 * when the request starts and to 'none' when the answer comes. Start it
 * with style="display: none" when nothing loads on its own (e-json with
 * data-do-not-run-on-activation). A spinner used as a placeholder (an
 * element's content until it renders) simply goes away with it.
 */
class TermSpinner extends HTMLElement {
  #timer = null
  #frame = 0
  #glyph = null

  connectedCallback() {
    if (!this.#glyph) {
      this.#glyph = document.createElement('span')
      this.#glyph.setAttribute('data-spinner-frame', '')
      this.prepend(this.#glyph, ' ')
    }
    this.#glyph.textContent = FRAMES[0]
    this.#timer = setInterval(() => this.#turn(), 100)
  }

  disconnectedCallback() {
    clearInterval(this.#timer)
    this.#timer = null
  }

  #turn() {
    if (this.style.display === 'none') {
      return
    }
    this.#frame = (this.#frame + 1) % FRAMES.length
    this.#glyph.textContent = FRAMES[this.#frame]
  }
}

customElements.define('term-spinner', TermSpinner)

/**
 * <term-toast data-type="error" data-hide-after-n-seconds="8"></term-toast>
 *
 * e-ui's e-toast for the terminal. A modal <dialog> sits in the top layer,
 * above anything fixed, so a toast shown while one is open would be hidden
 * under it: this one is a manual popover, shown (again) on every open() so it
 * is the topmost layer. It also closes the other open toasts, which e-toast
 * looks for by its own tag name only.
 */
const EToast = customElements.get('e-toast')

class TermToast extends EToast {
  connectedCallback() {
    super.connectedCallback()
    this.setAttribute('popover', 'manual')
  }

  open(content, delay) {
    for (const toast of document.querySelectorAll('term-toast[data-state="opening"]')) {
      if (toast !== this && !toast.hasAttribute('data-dont-close-others')) {
        toast.close()
      }
    }
    super.open(content, delay)
    if (this.matches(':popover-open')) {
      this.hidePopover()
    }
    this.showPopover()
  }

  close() {
    super.close()
    if (this.matches(':popover-open')) {
      this.hidePopover()
    }
  }
}

customElements.define('term-toast', TermToast)

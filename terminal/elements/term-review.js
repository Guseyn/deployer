/**
 * <term-review></term-review>
 *
 * The review dialog every file generator goes through: nothing is written
 * until the user has seen the diffs and confirmed. Unchecked files stay as
 * they are.
 *
 * review({ title, intro, files, notes, confirmText, checkboxes })
 *   → Promise of the checked paths, or null when closed.
 *   files: [{ path, status, selected, diff, content, why }] as the plan
 *   endpoints return them (status new | changed | same | yours | hand-written | waiting).
 *
 * planAndWrite({ plan, write, body, title, intro, confirmText, onDone })
 *   GET plan → review → POST write { paths, ...body }. A job in the answer is
 *   followed in <term-job-log>; onDone(result) runs at the end.
 */
const STATUS = {
  new: ['todo', 'new file'],
  changed: ['partial', 'changes'],
  same: ['done', 'up to date'],
  yours: ['warn', 'yours: kept unless ticked'],
  'hand-written': ['todo', 'hand-written: kept'],
  waiting: ['todo', 'later']
}

const WRITABLE = ['new', 'changed', 'yours']

class TermReview extends HTMLElement {
  #dialog = null
  #settle = null

  connectedCallback() {
    if (this.#dialog) {
      return
    }
    this.innerHTML = `
      <dialog is="e-dialog" data-size="large">
        <div data-review>
          <h2 data-review-title></h2>
          <p data-muted data-review-intro></p>
          <div data-review-notes></div>
          <div data-review-files></div>
          <div data-actions>
            <button type="button" data-review-confirm></button>
            <button type="button" data-review-cancel>Cancel</button>
          </div>
        </div>
      </dialog>`
    this.#dialog = this.querySelector('dialog')
    this.querySelector('[data-review-cancel]').addEventListener('click', () => this.#dialog.close())
    this.querySelector('[data-review-confirm]').addEventListener('click', () => {
      const paths = [...this.querySelectorAll('input[type=checkbox][data-path]:checked')].map(c => c.getAttribute('data-path'))
      this.#finish(paths)
      this.#dialog.close()
    })
    this.#dialog.addEventListener('close', () => this.#finish(null))
  }

  review({ title, intro, files = [], notes = [], confirmText = 'Write selected files', checkboxes = true }) {
    this.#finish(null)
    this.querySelector('[data-review-title]').textContent = title || 'Review changes'
    this.querySelector('[data-review-intro]').textContent = intro || 'Nothing is written until you confirm. Unchecked files stay as they are.'
    const notesBox = this.querySelector('[data-review-notes]')
    notesBox.replaceChildren(...notes.map(note => this.#elm('p', { 'data-notice': '' }, note)))
    const filesBox = this.querySelector('[data-review-files]')
    filesBox.replaceChildren(...(files.length
      ? files.map(file => this.#file(file, checkboxes, files.length <= 2 && file.status !== 'same'))
      : [this.#elm('p', { 'data-notice': 'ok' }, 'Nothing to change.')]))
    const writable = files.some(f => WRITABLE.includes(f.status))
    const confirm = this.querySelector('[data-review-confirm]')
    confirm.textContent = writable ? confirmText : 'Continue'
    return new Promise(resolve => {
      this.#settle = resolve
      this.#dialog.showModal()
      confirm.focus()
    })
  }

  async planAndWrite({ plan, write, body = {}, title, intro, confirmText, onDone }) {
    const planned = await window.apiOrToast('GET', plan)
    if (!planned) {
      return null
    }
    const paths = await this.review({ title, intro, files: planned.files, notes: planned.notes || [], confirmText })
    if (paths === null) {
      return null
    }
    const result = await window.apiOrToast('POST', write, { paths, ...body })
    if (!result) {
      return null
    }
    if (result.job) {
      window.openJob(result.job.id, () => onDone && onDone(result))
      return result
    }
    const written = result.written || []
    window.toast('success', written.length ? `${written.length} file(s) written` : 'Nothing to change')
    if (onDone) {
      onDone(result)
    }
    return result
  }

  #finish(value) {
    if (this.#settle) {
      const settle = this.#settle
      this.#settle = null
      settle(value)
    }
  }

  #file(file, checkboxes, open) {
    const [pill, label] = STATUS[file.status] || ['todo', file.status]
    const canWrite = WRITABLE.includes(file.status)
    const details = this.#elm('details', { 'data-change': '' })
    details.open = open
    const summary = this.#elm('summary')
    if (checkboxes) {
      const box = this.#elm('input', { type: 'checkbox', 'data-path': file.path })
      box.checked = Boolean(file.selected && canWrite)
      box.disabled = !canWrite
      summary.append(box, ' ')
    }
    summary.append(
      this.#elm('b', {}, file.path), ' ',
      this.#elm('span', { 'data-pill': '', 'data-status': pill }, label)
    )
    if (file.why) {
      summary.append(' ', this.#elm('span', { 'data-muted': '' }, file.why))
    }
    details.append(summary)
    const diff = file.diff || (file.content && file.status === 'new' ? file.content.split('\n').map(l => '+' + l).join('\n') : '')
    if (diff) {
      details.append(diffElement(diff))
    }
    return details
  }

  #elm(tag, attributes = {}, text) {
    const elm = document.createElement(tag)
    for (const [name, value] of Object.entries(attributes)) {
      elm.setAttribute(name, value)
    }
    if (text !== undefined) {
      elm.textContent = text
    }
    return elm
  }
}

/** A <pre data-diff> with + / - / @@ lines marked for color. */
function diffElement(diff) {
  const pre = document.createElement('pre')
  pre.setAttribute('data-diff', '')
  for (const line of String(diff).split('\n')) {
    const kind = line.startsWith('+') && !line.startsWith('+++') ? 'add'
      : line.startsWith('-') && !line.startsWith('---') ? 'del'
        : line.startsWith('@@') ? 'hunk' : ''
    const span = document.createElement('span')
    if (kind) {
      span.setAttribute('data-line', kind)
    }
    span.textContent = line + '\n'
    pre.append(span)
  }
  return pre
}

customElements.define('term-review', TermReview)

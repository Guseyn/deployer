/**
 * <term-job-log></term-job-log>
 *
 * Follows a job's log (/api/jobs/:id/stream, Server-Sent Events) in a modal
 * e-dialog: title, state (running → succeeded / failed / cancelled), the log
 * as it streams, and a Stop button while it runs. open(jobId, onDone) starts
 * following; onDone(job) runs when the job ends.
 */
class TermJobLog extends HTMLElement {
  #dialog = null
  #title = null
  #state = null
  #log = null
  #stop = null
  #source = null
  #jobId = null

  connectedCallback() {
    if (this.#dialog) {
      return
    }
    this.innerHTML = `
      <dialog is="e-dialog" data-size="large">
        <div data-job-head>
          <h2 data-job-title>Job</h2>
          <span data-job-state data-state="running">running…</span>
          <button type="button" data-job-stop data-danger>Stop</button>
        </div>
        <pre data-job-log tabindex="0"></pre>
      </dialog>`
    this.#dialog = this.querySelector('dialog')
    this.#title = this.querySelector('[data-job-title]')
    this.#state = this.querySelector('[data-job-state]')
    this.#log = this.querySelector('[data-job-log]')
    this.#stop = this.querySelector('[data-job-stop]')
    this.#stop.addEventListener('click', () => this.#cancel())
  }

  open(jobId, onDone) {
    this.#follow(jobId, onDone)
    if (!this.#dialog.open) {
      this.#dialog.showModal()
    }
    this.#log.focus()
  }

  #follow(jobId, onDone) {
    if (this.#source) {
      this.#source.close()
    }
    this.#jobId = jobId
    this.#log.textContent = ''
    this.#title.textContent = 'Job'
    this.#setState('running', 'running…')
    this.#stop.hidden = false

    const source = new EventSource(`/api/jobs/${jobId}/stream`)
    this.#source = source
    source.addEventListener('job', event => {
      this.#title.textContent = JSON.parse(event.data).title
    })
    source.addEventListener('log', event => {
      const stick = this.#log.scrollTop + this.#log.clientHeight >= this.#log.scrollHeight - 2
      this.#log.textContent += JSON.parse(event.data).text
      if (stick) {
        this.#log.scrollTop = this.#log.scrollHeight
      }
    })
    source.addEventListener('done', event => {
      const job = JSON.parse(event.data)
      source.close()
      this.#source = null
      this.#setState(job.status, job.status)
      this.#stop.hidden = true
      window.toast(job.status === 'succeeded' ? 'success' : 'error', `${job.title}: ${job.status === 'succeeded' ? 'done' : job.status}`)
      if (onDone) {
        onDone(job)
      }
    })
  }

  async #cancel() {
    if (!this.#jobId || !await window.confirmAction('Stop this job? Whatever it already did on the server stays done.', 'Stop job')) {
      return
    }
    const response = await fetch(`/api/jobs/${this.#jobId}/cancel`, { method: 'POST', headers: { 'x-deployer': '1' } })
    if (!response.ok) {
      const body = await response.json().catch(() => ({}))
      window.toast('error', body.error || `Could not stop the job (${response.status})`)
    }
  }

  #setState(state, text) {
    this.#state.setAttribute('data-state', state)
    this.#state.textContent = text
  }
}

customElements.define('term-job-log', TermJobLog)

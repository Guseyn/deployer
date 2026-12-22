// XMLHttpRequest over the window's fetch, for EHTML's ajax.js (e-json, e-form
// and the load* actions). Covers what EHTML uses: open, setRequestHeader,
// send, readyState/DONE, status, response (text, or a Blob with
// responseType "blob"), getAllResponseHeaders, onreadystatechange, load*/
// progress events, upload events (fired around the request) and timeout.
export default function installXMLHttpRequest() {
  const UNSENT = 0
  const OPENED = 1
  const HEADERS_RECEIVED = 2
  const LOADING = 3
  const DONE = 4

  class XMLHttpRequestUpload extends EventTarget {}

  class XMLHttpRequest extends EventTarget {
    static UNSENT = UNSENT
    static OPENED = OPENED
    static HEADERS_RECEIVED = HEADERS_RECEIVED
    static LOADING = LOADING
    static DONE = DONE

    UNSENT = UNSENT
    OPENED = OPENED
    HEADERS_RECEIVED = HEADERS_RECEIVED
    LOADING = LOADING
    DONE = DONE

    readyState = UNSENT
    status = 0
    statusText = ''
    response = ''
    responseText = ''
    responseType = ''
    responseURL = ''
    timeout = 0
    withCredentials = false
    upload = new XMLHttpRequestUpload()
    onreadystatechange = null
    onload = null
    onerror = null
    onabort = null
    ontimeout = null
    onloadend = null

    #method = 'GET'
    #url = ''
    #headers = new Headers()
    #responseHeaders = new Headers()
    #controller = null
    #mimeType = null

    open(method, url) {
      this.#method = String(method).toUpperCase()
      this.#url = new URL(url, document.baseURI).href
      this.#headers = new Headers()
      this.#setState(OPENED)
    }

    setRequestHeader(name, value) {
      this.#headers.set(name, value)
    }

    overrideMimeType(mimeType) {
      this.#mimeType = mimeType
    }

    getAllResponseHeaders() {
      let all = ''
      for (const [name, value] of this.#responseHeaders) {
        all += `${name}: ${value}\r\n`
      }
      return all
    }

    getResponseHeader(name) {
      return this.#responseHeaders.get(name)
    }

    abort() {
      if (this.#controller) {
        this.#controller.abort()
      }
    }

    send(body) {
      const controller = new AbortController()
      this.#controller = controller
      let timedOut = false
      const timer = this.timeout > 0
        ? setTimeout(() => { timedOut = true; controller.abort() }, this.timeout)
        : null
      const hasBody = body !== undefined && body !== null && this.#method !== 'GET' && this.#method !== 'HEAD'
      this.#fire('loadstart', this)
      if (hasBody) {
        this.#fire('loadstart', this.upload)
      }
      fetch(this.#url, {
        method: this.#method,
        headers: this.#headers,
        body: hasBody ? body : undefined,
        signal: controller.signal,
        credentials: this.withCredentials ? 'include' : 'same-origin'
      }).then(async response => {
        if (hasBody) {
          this.#fire('load', this.upload)
          this.#fire('loadend', this.upload)
        }
        this.status = response.status
        this.statusText = response.statusText
        this.responseURL = response.url
        this.#responseHeaders = response.headers
        this.#setState(HEADERS_RECEIVED)
        this.#setState(LOADING)
        if (this.responseType === 'blob') {
          this.response = await response.blob()
        } else if (this.responseType === 'arraybuffer') {
          this.response = await response.arrayBuffer()
        } else if (this.responseType === 'json') {
          const text = await response.text()
          try {
            this.response = JSON.parse(text)
          } catch {
            this.response = null
          }
        } else {
          this.responseText = await response.text()
          this.response = this.responseText
        }
        const total = Number(response.headers.get('content-length')) || 0
        this.#fire('progress', this, { lengthComputable: total > 0, loaded: total, total })
        clearTimeout(timer)
        this.#setState(DONE)
        this.#fire('load', this)
        this.#fire('loadend', this)
      }, error => {
        clearTimeout(timer)
        this.status = 0
        const type = timedOut ? 'timeout' : controller.signal.aborted ? 'abort' : 'error'
        // Unlike a browser (empty body), a request that never got an answer
        // carries a JSON error body: EHTML JSON.parse()s every body, and the
        // pages show body.error in a toast. Nothing is written to the screen.
        const message = type === 'timeout' ? 'The request timed out'
          : type === 'abort' ? 'The request was cancelled'
            : `Cannot reach the deployer server (${(error.cause && error.cause.code) || error.message})`
        this.responseText = JSON.stringify({ error: message })
        this.response = this.responseType === 'json' ? { error: message }
          : this.responseType === 'blob' || this.responseType === 'arraybuffer' ? null
            : this.responseText
        this.#setState(DONE)
        this.#fire(type, this)
        this.#fire('loadend', this)
      })
    }

    #setState(state) {
      this.readyState = state
      this.#fire('readystatechange', this)
    }

    #fire(type, target, init = {}) {
      const event = new Event(type)
      Object.assign(event, { lengthComputable: false, loaded: 0, total: 0 }, init)
      const handler = target[`on${type}`]
      if (typeof handler === 'function') {
        // as in a browser, an exception in a handler is reported (window
        // "error") and doesn't stop the request
        try {
          handler.call(target, event)
        } catch (error) {
          globalThis.reportError(error)
        }
      }
      target.dispatchEvent(event)
    }
  }

  globalThis.XMLHttpRequest = XMLHttpRequest
}

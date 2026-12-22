// EventSource over the window's fetch (a streaming response body), for
// EHTML's e-sse and the job log. Implements the text/event-stream format:
// event, data (multi-line), id and retry fields, comments, and reconnection
// unless the server answered with an error or close() was called.
export default function installEventSource() {
  class EventSource extends EventTarget {
    static CONNECTING = 0
    static OPEN = 1
    static CLOSED = 2

    CONNECTING = 0
    OPEN = 1
    CLOSED = 2

    readyState = 0
    onopen = null
    onmessage = null
    onerror = null

    #controller = null
    #lastEventId = ''
    #retry = 3000

    constructor(url, options = {}) {
      super()
      this.url = new URL(url, document.baseURI).href
      this.withCredentials = Boolean(options.withCredentials)
      this.#connect()
    }

    close() {
      this.readyState = 2
      if (this.#controller) {
        this.#controller.abort()
      }
    }

    async #connect() {
      if (this.readyState === 2) {
        return
      }
      this.readyState = 0
      this.#controller = new AbortController()
      const headers = { accept: 'text/event-stream', 'cache-control': 'no-cache' }
      if (this.#lastEventId) {
        headers['last-event-id'] = this.#lastEventId
      }
      try {
        const response = await fetch(this.url, { headers, signal: this.#controller.signal })
        const type = response.headers.get('content-type') || ''
        if (!response.ok || !type.startsWith('text/event-stream')) {
          this.readyState = 2
          this.#emit(new Event('error'))
          return
        }
        this.readyState = 1
        this.#emit(new Event('open'))
        await this.#read(response.body)
      } catch (error) {
        if (this.readyState === 2) {
          return
        }
      }
      if (this.readyState !== 2) {
        this.#emit(new Event('error'))
        setTimeout(() => this.#connect(), this.#retry)
      }
    }

    async #read(body) {
      const decoder = new TextDecoder()
      let buffer = ''
      let data = []
      let eventType = ''
      for await (const chunk of body) {
        buffer += decoder.decode(chunk, { stream: true })
        let index
        while ((index = buffer.search(/\r\n|\r|\n/)) >= 0) {
          const line = buffer.slice(0, index)
          buffer = buffer.slice(index + (buffer.startsWith('\r\n', index) ? 2 : 1))
          if (line === '') {
            if (data.length) {
              const event = new MessageEvent(eventType || 'message', {
                data: data.join('\n'),
                lastEventId: this.#lastEventId,
                origin: new URL(this.url).origin
              })
              this.#emit(event)
            }
            data = []
            eventType = ''
            continue
          }
          if (line.startsWith(':')) {
            continue
          }
          const colon = line.indexOf(':')
          const field = colon < 0 ? line : line.slice(0, colon)
          let value = colon < 0 ? '' : line.slice(colon + 1)
          if (value.startsWith(' ')) {
            value = value.slice(1)
          }
          if (field === 'data') data.push(value)
          else if (field === 'event') eventType = value
          else if (field === 'id') this.#lastEventId = value
          else if (field === 'retry' && /^\d+$/.test(value)) this.#retry = Number(value)
        }
        if (this.readyState === 2) {
          return
        }
      }
    }

    #emit(event) {
      const handler = this[`on${event.type}`]
      if (typeof handler === 'function') {
        handler.call(this, event)
      }
      this.dispatchEvent(event)
    }
  }

  globalThis.EventSource = EventSource
}

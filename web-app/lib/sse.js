import fs from 'fs'
import { StringDecoder } from 'string_decoder'

/**
 * Opens a Server-Sent Events response on an HTTP/2 stream.
 * Returns { send(event, data), close(), onClose(fn) }.
 * EHTML's <template is="e-sse"> + <e-json data-event-source> consume it:
 * every `data:` must be JSON.
 */
export function openSse(stream) {
  stream.respond({
    ':status': 200,
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store'
  })
  let closed = false
  const closeHandlers = []
  const markClosed = () => {
    if (!closed) {
      closed = true
      closeHandlers.forEach(fn => fn())
    }
  }
  stream.on('close', markClosed)
  stream.on('error', markClosed)

  // keep-alive comment so proxies/browsers don't time out idle streams
  const ping = setInterval(() => {
    if (!closed) {
      stream.write(': ping\n\n')
    }
  }, 15000)
  closeHandlers.push(() => clearInterval(ping))

  return {
    send(event, data) {
      if (closed) {
        return
      }
      stream.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    },
    close() {
      if (!closed) {
        stream.end()
        markClosed()
      }
    },
    onClose(fn) {
      closeHandlers.push(fn)
    },
    get closed() {
      return closed
    }
  }
}

/**
 * Follows a growing file and sends new text as `log` events, every `intervalMs`.
 * `isDone()` is checked after each read; when it's true and the file is fully sent,
 * `onDone()` is called and following stops.
 */
export function followFile(sse, file, { isDone, onDone, intervalMs = 400, fromOffset = 0 }) {
  let offset = fromOffset
  const decoder = new StringDecoder('utf8')
  let timer = null
  const readMore = () => {
    if (sse.closed) {
      return
    }
    let size = 0
    try {
      size = fs.statSync(file).size
    } catch {
      size = 0
    }
    if (size > offset) {
      const fd = fs.openSync(file, 'r')
      const length = Math.min(size - offset, 256 * 1024)
      const buffer = Buffer.alloc(length)
      fs.readSync(fd, buffer, 0, length, offset)
      fs.closeSync(fd)
      offset += length
      const text = decoder.write(buffer)
      if (text) {
        sse.send('log', { text })
      }
      if (offset < size) {
        timer = setTimeout(readMore, 0)
        return
      }
    }
    if (isDone && isDone()) {
      onDone && onDone()
      return
    }
    timer = setTimeout(readMore, intervalMs)
  }
  sse.onClose(() => clearTimeout(timer))
  readMore()
}

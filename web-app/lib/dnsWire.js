import dgram from 'dgram'

// A minimal DNS client over UDP: one question, no recursion asked. Node's dns
// module only talks to recursive resolvers and never shows the authority
// section, which is where a registry's answer (the delegation) is.

export const TYPES = { A: 1, NS: 2, CNAME: 5, TXT: 16 }
const TYPE_NAMES = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [v, k]))

function encodeName(name) {
  const parts = name.replace(/\.$/, '').split('.').filter(Boolean)
  const bytes = []
  for (const part of parts) {
    const label = Buffer.from(part, 'ascii')
    if (label.length > 63) {
      throw new Error(`DNS label too long: ${part}`)
    }
    bytes.push(label.length, ...label)
  }
  bytes.push(0)
  return Buffer.from(bytes)
}

export function encodeQuery(id, name, type) {
  const header = Buffer.alloc(12)
  header.writeUInt16BE(id, 0)
  header.writeUInt16BE(0x0000, 2) // standard query, recursion not desired
  header.writeUInt16BE(1, 4) // one question
  const question = Buffer.alloc(4)
  question.writeUInt16BE(type, 0)
  question.writeUInt16BE(1, 2) // class IN
  return Buffer.concat([header, encodeName(name), question])
}

/** Reads a (possibly compressed) name at offset: { name, next } */
function readName(buf, offset) {
  const labels = []
  let next = null
  let jumps = 0
  for (;;) {
    if (offset >= buf.length) {
      throw new Error('DNS name runs past the message')
    }
    const len = buf[offset]
    if (len === 0) {
      offset += 1
      break
    }
    if ((len & 0xc0) === 0xc0) {
      if (++jumps > 20) {
        throw new Error('DNS name compression loop')
      }
      if (next === null) {
        next = offset + 2
      }
      offset = ((len & 0x3f) << 8) | buf[offset + 1]
      continue
    }
    labels.push(buf.toString('ascii', offset + 1, offset + 1 + len))
    offset += 1 + len
  }
  return { name: labels.join('.').toLowerCase(), next: next === null ? offset : next }
}

function readRecords(buf, offset, count) {
  const records = []
  for (let i = 0; i < count; i++) {
    const { name, next } = readName(buf, offset)
    const type = buf.readUInt16BE(next)
    const ttl = buf.readUInt32BE(next + 4)
    const length = buf.readUInt16BE(next + 8)
    const start = next + 10
    let data = null
    if (type === TYPES.A && length === 4) {
      data = [...buf.subarray(start, start + 4)].join('.')
    } else if (type === TYPES.NS || type === TYPES.CNAME) {
      data = readName(buf, start).name
    } else if (type === TYPES.TXT) {
      const parts = []
      for (let p = start; p < start + length; p += 1 + buf[p]) {
        parts.push(buf.toString('utf8', p + 1, p + 1 + buf[p]))
      }
      data = parts.join('')
    }
    records.push({ name, type: TYPE_NAMES[type] || type, ttl, data })
    offset = start + length
  }
  return { records, offset }
}

export function decodeResponse(buf) {
  const id = buf.readUInt16BE(0)
  const flags = buf.readUInt16BE(2)
  const counts = [4, 6, 8, 10].map(o => buf.readUInt16BE(o))
  let offset = 12
  for (let i = 0; i < counts[0]; i++) {
    offset = readName(buf, offset).next + 4
  }
  const answers = readRecords(buf, offset, counts[1])
  const authority = readRecords(buf, answers.offset, counts[2])
  const additional = readRecords(buf, authority.offset, counts[3])
  return {
    id,
    rcode: flags & 0x0f,
    authoritative: Boolean(flags & 0x0400),
    truncated: Boolean(flags & 0x0200),
    answers: answers.records,
    authority: authority.records,
    additional: additional.records
  }
}

/** Asks one server (an IPv4 address) one question. */
export function query(server, name, type, { timeoutMs = 3000 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4')
    const id = Math.floor(Math.random() * 0xffff)
    const timer = setTimeout(() => {
      socket.close()
      reject(Object.assign(new Error(`${server} did not answer`), { code: 'ETIMEOUT' }))
    }, timeoutMs)
    socket.on('message', message => {
      let response
      try {
        response = decodeResponse(message)
      } catch (error) {
        return // not a DNS answer we can read: keep waiting
      }
      if (response.id !== id) {
        return
      }
      clearTimeout(timer)
      socket.close()
      resolve(response)
    })
    socket.on('error', error => {
      clearTimeout(timer)
      socket.close()
      reject(error)
    })
    socket.send(encodeQuery(id, name, TYPES[type] || type), 53, server)
  })
}

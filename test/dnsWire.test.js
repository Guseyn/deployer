import { test } from 'node:test'
import assert from 'node:assert/strict'

const { encodeQuery, decodeResponse } = await import('#web-app/lib/dnsWire.js')

// A registry-style referral for shop.example: no answers, NS in the authority
// section, the second name compressed (a pointer back into the message).
function referral() {
  const query = encodeQuery(0x1234, 'shop.example', 2)
  const header = Buffer.from(query.subarray(0, 12))
  header.writeUInt16BE(0x8000, 2) // a response
  header.writeUInt16BE(0, 6) // answers
  header.writeUInt16BE(2, 8) // authority
  const question = query.subarray(12)
  const ns = (rdata) => {
    const fixed = Buffer.alloc(10)
    fixed.writeUInt16BE(2, 0) // NS
    fixed.writeUInt16BE(1, 2)
    fixed.writeUInt32BE(172800, 4)
    fixed.writeUInt16BE(rdata.length, 8)
    return Buffer.concat([Buffer.from([0xc0, 12]), fixed, rdata]) // owner: pointer to the question name
  }
  const first = Buffer.from([3, ...Buffer.from('ns1'), 2, ...Buffer.from('do'), 3, ...Buffer.from('com'), 0])
  const firstOffset = 12 + question.length + 12
  const second = Buffer.from([3, ...Buffer.from('ns2'), 0xc0, firstOffset + 4]) // ns2 + "do.com" by pointer
  return Buffer.concat([header, question, ns(first), ns(second)])
}

test('a query asks one question without recursion', () => {
  const q = encodeQuery(7, 'Shop.Example.', 1)
  assert.equal(q.readUInt16BE(0), 7)
  assert.equal(q.readUInt16BE(2) & 0x0100, 0)
  assert.equal(q.readUInt16BE(4), 1)
  assert.deepEqual([...q.subarray(12, 26)], [4, ...Buffer.from('Shop'), 7, ...Buffer.from('Example'), 0])
})

test('a referral is read from the authority section, compressed names included', () => {
  const r = decodeResponse(referral())
  assert.equal(r.id, 0x1234)
  assert.deepEqual(r.answers, [])
  assert.deepEqual(r.authority.map(x => [x.name, x.type, x.ttl, x.data]), [
    ['shop.example', 'NS', 172800, 'ns1.do.com'],
    ['shop.example', 'NS', 172800, 'ns2.do.com']
  ])
})

/**
 * Small line diff (LCS) for previews: returns hunks of { type: ' ' | '+' | '-', text }.
 * Good enough for config files and scripts; capped so huge files don't freeze the worker.
 */
export function lineDiff(oldText, newText, { context = 3, maxLines = 4000 } = {}) {
  const a = (oldText || '').split('\n')
  const b = (newText || '').split('\n')
  if (a.length > maxLines || b.length > maxLines) {
    return [{ type: '~', text: `(file too large to diff: ${a.length} → ${b.length} lines)` }]
  }
  const n = a.length
  const m = b.length
  const lcs = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
    }
  }
  const ops = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: ' ', text: a[i] })
      i++
      j++
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      ops.push({ type: '-', text: a[i++] })
    } else {
      ops.push({ type: '+', text: b[j++] })
    }
  }
  while (i < n) ops.push({ type: '-', text: a[i++] })
  while (j < m) ops.push({ type: '+', text: b[j++] })

  // keep only changed lines with `context` lines around them
  const keep = new Array(ops.length).fill(false)
  ops.forEach((op, index) => {
    if (op.type !== ' ') {
      for (let k = Math.max(0, index - context); k <= Math.min(ops.length - 1, index + context); k++) {
        keep[k] = true
      }
    }
  })
  const out = []
  let skipped = false
  ops.forEach((op, index) => {
    if (keep[index]) {
      out.push(op)
      skipped = false
    } else if (!skipped) {
      out.push({ type: '~', text: '…' })
      skipped = true
    }
  })
  return out
}

export function diffText(oldText, newText) {
  return lineDiff(oldText, newText).map(op => (op.type === '~' ? op.text : `${op.type} ${op.text}`)).join('\n')
}

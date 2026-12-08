const fs = require('fs')
const path = require('path')

const ORDER = ['doctor', 'fetch', 'diff', 'extract', 'data', 'verify', 'release']

function worklistSummary (ctx) {
  let countOpen
  try { ({ countOpen } = require('../worklist')) } catch { return 'n/a' }
  const file = path.join(ctx.ws.work(ctx.to), 'worklist.md')
  if (!fs.existsSync(file)) return 'not written yet (run diff)'
  const { open, done } = countOpen(file)
  return `${open} open, ${done} done (${file})`
}

module.exports = {
  name: 'status',
  requires: [],
  record: false,
  async run (ctx) {
    const { stages } = ctx.state
    const names = [...ORDER.filter(n => stages[n]), ...Object.keys(stages).filter(n => !ORDER.includes(n))]
    ctx.log(`upgrade ${ctx.from} -> ${ctx.to}`)
    if (!names.length) ctx.log('  no stage has run yet; start with doctor')
    for (const n of names) {
      const s = stages[n]
      let line = `  ${n.padEnd(8)} ${s.ok ? 'ok' : 'failed'}${s.at ? '  ' + s.at : ''}`
      if (s.override) line += `  overridden by a person: ${s.override.reason} (${s.override.at})`
      ctx.log(line)
    }
    if (ctx.state.shas) ctx.log('  verified SHAs: ' + Object.entries(ctx.state.shas).map(([r, s]) => `${r}@${s.slice(0, 8)}`).join(' '))
    ctx.log('  worklist: ' + worklistSummary(ctx))
    return { ok: true, details: {} }
  }
}

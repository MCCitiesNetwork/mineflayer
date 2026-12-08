/* eslint-env mocha */
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { main } = require('../cli')
const { loadState, recordStage, recordOverride } = require('../lib/state')
const status = require('../lib/stages/status')

function capture () {
  const lines = []
  return { out: { write: s => lines.push(s) }, text: () => lines.join('') }
}

describe('cli', function () {
  const saved = process.env.MC_UPGRADE_HOME
  beforeEach(() => { process.env.MC_UPGRADE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-upgrade-cli-')) })
  after(() => { if (saved === undefined) delete process.env.MC_UPGRADE_HOME; else process.env.MC_UPGRADE_HOME = saved })

  let calls
  const stages = {
    a: { name: 'a', requires: [], run: async ctx => { calls.push(['a', ctx.from, ctx.to]); return { ok: true, details: { n: 1 } } } },
    b: { name: 'b', requires: ['a'], run: async () => { calls.push(['b']); return { ok: true, details: {} } } },
    bad: { name: 'bad', requires: [], run: async () => { throw new Error('kaboom') } },
    dyn: { name: 'dyn', requires: async ctx => ctx.to === '26.4' ? ['a'] : [], run: async () => ({ ok: true, details: {} }) }
  }
  beforeEach(() => { calls = [] })
  const go = (args, extra = {}) => { const c = capture(); return main(args, { stages, out: c.out, ...extra }).then(code => ({ code, text: c.text() })) }

  it('runs a stage, records it and exits 0', async () => {
    const r = await go(['a', '--from', '26.3', '--to', '26.4'])
    assert.strictEqual(r.code, 0)
    assert.deepStrictEqual(calls, [['a', '26.3', '26.4']])
    assert.deepStrictEqual(loadState('26.4').stages.a.details, { n: 1 })
  })

  it('refuses a stage whose requirement has not passed, without running it', async () => {
    const r = await go(['b', '--from', '26.3', '--to', '26.4'])
    assert.strictEqual(r.code, 1)
    assert.deepStrictEqual(calls, [])
    assert.match(r.text, /stage "a" has not run/)
  })

  it('accepts requirements computed from the context', async () => {
    assert.strictEqual((await go(['dyn', '--from', '26.3', '--to', '26.4'])).code, 1)
    assert.strictEqual((await go(['dyn', '--from', '26.3', '--to', '26.5'])).code, 0)
  })

  it('prints why a stage failed: its error and any problems it lists', async () => {
    stages.refuse = { name: 'refuse', requires: [], run: async () => ({ ok: false, details: { error: 'prismarine-chunk moved; run verify again' } }) }
    stages.check = { name: 'check', requires: [], run: async () => ({ ok: false, details: { problems: ['blocks: stone has id 2', 'items: air missing'] } }) }
    try {
      const r = await go(['refuse', '--from', '26.3', '--to', '26.4'])
      assert.strictEqual(r.code, 1)
      assert.match(r.text, /refuse: FAILED/)
      assert.match(r.text, /prismarine-chunk moved; run verify again/)
      const c = await go(['check', '--from', '26.3', '--to', '26.4'])
      assert.match(c.text, /blocks: stone has id 2/)
      assert.match(c.text, /items: air missing/)
    } finally { delete stages.refuse; delete stages.check }
  })

  it('records a thrown stage as failed with its message and exits 1', async () => {
    const r = await go(['bad', '--from', '26.3', '--to', '26.4'])
    assert.strictEqual(r.code, 1)
    assert.strictEqual(loadState('26.4').stages.bad.ok, false)
    assert.match(loadState('26.4').stages.bad.details.error, /kaboom/)
  })

  it('--force without a terminal refuses, runs nothing and records no override', async () => {
    const r = await go(['b', '--from', '26.3', '--to', '26.4', '--force', '--reason', 'x'], { stdin: { isTTY: false } })
    assert.strictEqual(r.code, 1)
    assert.deepStrictEqual(calls, [])
    assert.match(r.text, /interactive terminal/)
    assert.strictEqual(loadState('26.4').stages.a, undefined)
  })

  it('rejects an unknown stage and missing versions with usage', async () => {
    assert.match((await go(['nope', '--from', '26.3', '--to', '26.4'])).text, /usage/i)
    assert.strictEqual((await go(['a', '--from', '26.3'])).code, 1)
  })

  it('status lists stages, failures and overrides without recording itself', async () => {
    recordStage('26.4', 'doctor', true, {})
    recordStage('26.4', 'fetch', false, { error: 'no network' })
    recordOverride('26.4', 'fetch', 'jars copied by hand')
    const c = capture()
    const code = await main(['status', '--from', '26.3', '--to', '26.4'], { stages: { status }, out: c.out })
    assert.strictEqual(code, 0)
    assert.match(c.text(), /doctor\s+ok/)
    assert.match(c.text(), /fetch\s+failed.*overridden by a person: jars copied by hand/)
    assert.strictEqual(loadState('26.4').stages.status, undefined)
  })
})

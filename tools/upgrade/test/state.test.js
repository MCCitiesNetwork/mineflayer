/* eslint-env mocha */
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { PassThrough } = require('stream')
const { loadState, recordStage, recordOverride } = require('../lib/state')
const { requireStages, confirmOverride, GateError } = require('../lib/gate')

describe('state and gates', function () {
  const saved = process.env.MC_UPGRADE_HOME
  beforeEach(() => { process.env.MC_UPGRADE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-upgrade-state-')) })
  after(() => { if (saved === undefined) delete process.env.MC_UPGRADE_HOME; else process.env.MC_UPGRADE_HOME = saved })

  it('starts empty and persists recorded stages', () => {
    assert.deepStrictEqual(loadState('26.4'), { version: '26.4', stages: {} })
    recordStage('26.4', 'doctor', true, { jdk: 25 })
    const s = loadState('26.4')
    assert.strictEqual(s.stages.doctor.ok, true)
    assert.deepStrictEqual(s.stages.doctor.details, { jdk: 25 })
    assert.ok(!Number.isNaN(Date.parse(s.stages.doctor.at)))
  })

  it('requireStages throws naming the unmet stage', () => {
    recordStage('26.4', 'doctor', true, {})
    recordStage('26.4', 'fetch', false, { error: 'x' })
    assert.throws(() => requireStages('26.4', ['doctor', 'fetch']), e => e instanceof GateError && /fetch/.test(e.message) && !/doctor/.test(e.message))
  })

  it('requireStages throws for a stage that never ran', () => {
    assert.throws(() => requireStages('26.4', ['doctor']), /doctor/)
  })

  it('requireStages with force returns the unmet stages instead of throwing', () => {
    recordStage('26.4', 'doctor', true, {})
    assert.deepStrictEqual(requireStages('26.4', ['doctor', 'fetch'], { force: true }), ['fetch'])
  })

  it('a failed re-run replaces a passed entry', () => {
    recordStage('26.4', 'verify', true, { suites: 3 })
    recordStage('26.4', 'verify', false, { suites: 2 })
    assert.strictEqual(loadState('26.4').stages.verify.ok, false)
    assert.deepStrictEqual(loadState('26.4').stages.verify.details, { suites: 2 })
    assert.throws(() => requireStages('26.4', ['verify']), /verify/)
  })

  it('a recorded human override satisfies the gate and is kept on the entry', () => {
    recordStage('26.4', 'fetch', false, {})
    recordOverride('26.4', 'fetch', 'mirror down, jars copied by hand')
    requireStages('26.4', ['fetch'])
    const o = loadState('26.4').stages.fetch.override
    assert.strictEqual(o.by, 'human')
    assert.strictEqual(o.reason, 'mirror down, jars copied by hand')
  })

  it('a new run of a stage clears its old override', () => {
    recordOverride('26.4', 'fetch', 'r')
    recordStage('26.4', 'fetch', false, {})
    assert.throws(() => requireStages('26.4', ['fetch']), /fetch/)
  })

  describe('confirmOverride', function () {
    function tty (line) {
      const stdin = new PassThrough()
      stdin.isTTY = true
      const stdout = new PassThrough()
      stdout.resume()
      setImmediate(() => stdin.end(line + '\n'))
      return { stdin, stdout }
    }

    it('refuses without a TTY', async () => {
      await assert.rejects(confirmOverride('fetch', 'x', { stdin: { isTTY: false } }), e => e instanceof GateError && /interactive terminal/.test(e.message))
    })

    it('refuses without a reason', async () => {
      await assert.rejects(confirmOverride('fetch', '', tty('override fetch')), /reason/)
    })

    it('needs the exact phrase', async () => {
      await assert.rejects(confirmOverride('fetch', 'x', tty('yes')), GateError)
      await assert.rejects(confirmOverride('fetch', 'x', tty('override verify')), GateError)
      await confirmOverride('fetch', 'x', tty('override fetch'))
    })
  })
})

/* eslint-env mocha */
// Needs network, a JDK 25, the workspace repos and ~10 minutes: MC_UPGRADE_ACCEPTANCE=1 only.
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const { workspace } = require('../lib/workspace')
const doctor = require('../lib/stages/doctor')
const fetch = require('../lib/stages/fetch')
const { entityMetadataKeys } = require('../lib/entity-metadata')

const describeAcceptance = process.env.MC_UPGRADE_ACCEPTANCE ? describe : describe.skip

describeAcceptance('doctor + fetch 26.1 -> 26.3 (acceptance)', function () {
  this.timeout(60 * 60 * 1000)
  const ws = workspace()
  const ctx = { from: '26.1', to: '26.3', ws, state: { stages: {} }, log: () => {} }

  it('doctor prepares the workspace repos', async () => {
    const r = await doctor.run(ctx)
    assert.strictEqual(r.ok, true, r.details.error)
  })

  it('fetches server classes and reports for both versions and the decompiled 26.3 client', async () => {
    const r = await fetch.run(ctx)
    assert.strictEqual(r.ok, true, r.details.error)
    for (const ver of ['26.1', '26.3']) {
      const w = ws.work(ver)
      assert.ok(fs.existsSync(path.join(w, 'server', 'classes', 'net', 'minecraft', 'network', 'protocol', 'game')), ver + ' classes')
      assert.ok(fs.existsSync(path.join(w, 'reports', 'registries.json')), ver + ' reports')
    }
    assert.ok(fs.existsSync(path.join(ws.work('26.3'), 'client-src', 'client', 'net', 'minecraft', 'client', 'Minecraft.java')))
    assert.ok(!fs.existsSync(path.join(ws.work('26.1'), 'client-src')), 'only the target version is decompiled')
  })

  it('the decompiled sources reproduce the committed 26.3 entity metadata keys', async () => {
    const toolsJs = path.join(ws.repos.data, 'minecraft-data', 'tools', 'js')
    const { keys } = await entityMetadataKeys({ toolsJsDir: toolsJs, clientSrcDir: path.join(ws.work('26.3'), 'client-src', 'client'), version: '26.3' })
    const committed = JSON.parse(fs.readFileSync(path.join(ws.repos.data, 'minecraft-data', 'data', 'pc', '26.3', 'entities.json'), 'utf8'))
    assert.ok(committed.length > 100)
    for (const e of committed) assert.deepStrictEqual(keys[e.name], e.metadataKeys, e.name)
  })
})

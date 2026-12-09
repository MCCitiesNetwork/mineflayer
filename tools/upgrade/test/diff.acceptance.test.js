/* eslint-env mocha */
// Reproduces the 26.1 -> 26.3 findings. Needs fetch's outputs for 26.1 and 26.3
// (fetch.acceptance.test.js) and the workspace data repo: MC_UPGRADE_ACCEPTANCE=1 only.
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const { workspace } = require('../lib/workspace')
const { findJdk } = require('../lib/java')
const { git } = require('../lib/git')
const { packetOrder, compareIds } = require('../lib/diff/ids')
const { diffCodecs } = require('../lib/diff/codecs')
const { compareEnum, registryIds, ENUMS } = require('../lib/diff/registries')
const diff = require('../lib/stages/diff')
const { countOpen } = require('../lib/worklist')

const describeAcceptance = process.env.MC_UPGRADE_ACCEPTANCE ? describe : describe.skip

describeAcceptance('diff 26.1 -> 26.3 (acceptance)', function () {
  this.timeout(30 * 60 * 1000)
  const ws = workspace()
  const classes = ver => path.join(ws.work(ver), 'server', 'classes')
  let pre263ProtoYml
  before(async () => {
    // 9088ae9 vendored minecraft-data (a submodule before it), before any 26.3 change
    pre263ProtoYml = await git(ws.repos.data, 'show', '9088ae9:minecraft-data/data/pc/latest/proto.yml')
  })

  // SpectatorAction took SpectateEntity's place (the 26.3 round kept the spectate_entity row with the new
  // layout), so it shows as a stale comment, not as an added and a removed packet.
  it('finds what 26.3 added (PostEffects twice: configuration and play), removed and replaced', async () => {
    const order = await packetOrder(classes('26.3'), findJdk(25).javap)
    const ids = compareIds(order, pre263ProtoYml)
    assert.deepStrictEqual(ids.added.map(a => `${a.section} ${a.name}`), [
      'configuration.toClient ClientboundPostEffectsPacket',
      'play.toClient ClientboundAddTransientBlockPacket',
      'play.toClient ClientboundPostEffectsPacket',
      'play.toClient ClientboundSwingAnimationPacket',
      'play.toServer ServerboundPunchPacket'
    ])
    assert.deepStrictEqual(ids.removed.map(r => r.data), ['arm_animation'])
    assert.deepStrictEqual(ids.stale.map(s => `${s.data} -> ${s.jar}`), [
      'debug_entity_value -> ClientboundDebugEntityValuePacket',
      'open_horse_window -> ClientboundMountScreenOpenPacket',
      'spectate_entity -> ServerboundSpectatorActionPacket'
    ])
  })

  it('the current proto.yml matches the 26.3 jar, apart from two stale # MC comments', async () => {
    const order = await packetOrder(classes('26.3'), findJdk(25).javap)
    const current = fs.readFileSync(path.join(ws.repos.data, 'minecraft-data', 'data', 'pc', 'latest', 'proto.yml'), 'utf8')
    const ids = compareIds(order, current)
    assert.deepStrictEqual([ids.added, ids.removed, ids.moved], [[], [], []])
    assert.deepStrictEqual(ids.stale.map(s => `${s.comment} -> ${s.jar}`), [
      'ClientboundEntityEntityValuePacket -> ClientboundDebugEntityValuePacket',
      'ClientboundHorseScreenOpenPacket -> ClientboundMountScreenOpenPacket'
    ])
  })

  // The 26.3 round's diff-codecs.js reported 128 changed: on Windows its javap output kept
  // \r line ends, so field declarations never matched and 4 changes were missed, among them
  // ClientboundAnimatePacket dropping SWING_MAIN_HAND/SWING_OFF_HAND (the animate id change).
  it('finds the 132 changed and 80 added codec classes', async () => {
    const out = path.join(ws.work('26.3'), 'codec-diff-acceptance')
    const codecs = await diffCodecs(classes('26.1'), classes('26.3'), findJdk(25).javap, out)
    assert.strictEqual(codecs.changed.length, 132)
    assert.ok(codecs.changed.includes('net.minecraft.network.protocol.game.ClientboundAnimatePacket'))
    assert.strictEqual(codecs.added.length, 80)
    assert.ok(fs.existsSync(path.join(out, codecs.changed[0] + '.old.txt')))
  })

  it('finds the registry enum changes against the pre-26.3 proto.yml, and none against the current one', async () => {
    const report = JSON.parse(fs.readFileSync(path.join(ws.work('26.3'), 'reports', 'registries.json'), 'utf8'))
    const current = fs.readFileSync(path.join(ws.repos.data, 'minecraft-data', 'data', 'pc', 'latest', 'proto.yml'), 'utf8')
    for (const e of ENUMS) {
      const ids = registryIds(report, e.registry)
      const before = compareEnum(pre263ProtoYml, e.anchor, ids, e)
      assert.ok(before.missing.length > 0 || before.reordered, e.registry + ' changed in 26.3')
      assert.deepStrictEqual(compareEnum(current, e.anchor, ids, e), { missing: [], extra: [], reordered: false }, e.registry)
    }
  })

  it('the stage writes a worklist with every section', async () => {
    const lines = []
    const r = await diff.run({ from: '26.1', to: '26.3', ws, state: { stages: {} }, log: l => lines.push(l) })
    assert.strictEqual(r.ok, true, r.details.error)
    const text = fs.readFileSync(path.join(ws.work('26.3'), 'worklist.md'), 'utf8')
    for (const s of ['Packets', 'Codecs', 'Registries', 'Behaviour']) assert.match(text, new RegExp(`^## ${s}$`, 'm'))
    assert.ok(countOpen(path.join(ws.work('26.3'), 'worklist.md')).open > 0)
  })
})

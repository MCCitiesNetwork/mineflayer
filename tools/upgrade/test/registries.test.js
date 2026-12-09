/* eslint-env mocha */
const assert = require('assert')
const { compareEnum, registryIds } = require('../lib/diff/registries')

const yml = [
  '   Particle:',
  '      type: varint =>',
  '         - angry_villager',
  '         - block # a comment',
  '         - bubble',
  '      data: x',
  ''
].join('\n')
const anchor = '      type: varint =>\n'

describe('registry enums', function () {
  it('is clean when proto.yml matches the registry', () => {
    assert.deepStrictEqual(compareEnum(yml, anchor, ['minecraft:angry_villager', 'minecraft:block', 'minecraft:bubble'], { strip: /^minecraft:/ }),
      { missing: [], extra: [], reordered: false })
  })

  it('reports a missing entry, an extra entry and a reorder', () => {
    const r = compareEnum(yml, anchor, ['minecraft:bubble', 'minecraft:angry_villager', 'minecraft:new_one'], { strip: /^minecraft:/ })
    assert.deepStrictEqual(r, { missing: ['new_one'], extra: ['block'], reordered: true })
  })

  it('applies renames from registry name to proto name', () => {
    const r = compareEnum(yml, anchor, ['minecraft:angry_villager', 'minecraft:blocky', 'minecraft:bubble'], { strip: /^minecraft:/, renames: { blocky: 'block' } })
    assert.deepStrictEqual(r, { missing: [], extra: [], reordered: false })
  })

  it('throws when the anchor is missing or not unique', () => {
    assert.throws(() => compareEnum(yml, 'nope\n', []), /anchor/)
    assert.throws(() => compareEnum(yml + yml, anchor, []), /anchor/)
  })

  it('reads ids in protocol id order from a registries report', () => {
    const report = { 'minecraft:particle_type': { entries: { 'minecraft:b': { protocol_id: 1 }, 'minecraft:a': { protocol_id: 0 } } } }
    assert.deepStrictEqual(registryIds(report, 'minecraft:particle_type'), ['minecraft:a', 'minecraft:b'])
  })
})

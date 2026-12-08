/* eslint-env mocha */
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { checkIds, checkEntityMetadata } = require('../lib/check-ids')

const entries = names => ({ entries: Object.fromEntries(names.map((n, i) => ['minecraft:' + n, { protocol_id: i }])) })

function fixture (edit = () => {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-ids-'))
  const data = path.join(root, 'data')
  const reports = path.join(root, 'reports')
  fs.mkdirSync(data)
  fs.mkdirSync(reports)
  const d = {
    blocks: [{ id: 0, name: 'air', minStateId: 0, maxStateId: 0, defaultState: 0 }, { id: 1, name: 'lever', minStateId: 1, maxStateId: 3, defaultState: 2 }],
    items: [{ id: 0, name: 'air' }, { id: 1, name: 'lever' }],
    entities: [{ id: 0, name: 'pig' }],
    particles: [{ id: 0, name: 'ash' }],
    sounds: [{ id: 0, name: 'block.lever.click' }]
  }
  edit(d)
  for (const [f, v] of Object.entries(d)) fs.writeFileSync(path.join(data, f + '.json'), JSON.stringify(v))
  fs.writeFileSync(path.join(reports, 'registries.json'), JSON.stringify({
    'minecraft:block': entries(['air', 'lever']),
    'minecraft:item': entries(['air', 'lever']),
    'minecraft:entity_type': entries(['pig']),
    'minecraft:particle_type': entries(['ash']),
    'minecraft:sound_event': entries(['block.lever.click'])
  }))
  fs.writeFileSync(path.join(reports, 'blocks.json'), JSON.stringify({
    'minecraft:air': { states: [{ id: 0, default: true }] },
    'minecraft:lever': { states: [{ id: 1 }, { id: 2, default: true }, { id: 3 }] }
  }))
  return { data, reports }
}

describe('checkEntityMetadata', function () {
  it('names every entity without metadata keys: all of them inherit Entity\'s', () => {
    const problems = checkEntityMetadata([{ name: 'pig', metadataKeys: ['shared_flags', 'saddle'] }, { name: 'boat', metadataKeys: [] }, { name: 'cow' }])
    assert.strictEqual(problems.length, 1)
    assert.match(problems[0], /boat, cow/)
    assert.match(problems[0], /extractPcEntityMetadata/)
  })

  it('finds nothing when every entity has keys', () => {
    assert.deepStrictEqual(checkEntityMetadata([{ name: 'pig', metadataKeys: ['shared_flags'] }]), [])
  })
})

describe('checkIds', function () {
  it('finds nothing when the data matches the reports', () => {
    const { data, reports } = fixture()
    assert.deepStrictEqual(checkIds(data, reports), [])
  })

  it('reports a block whose state range differs from blocks.json', () => {
    const { data, reports } = fixture(d => { d.blocks[1].minStateId = 2 })
    const problems = checkIds(data, reports)
    assert.strictEqual(problems.length, 1)
    assert.match(problems[0], /lever/)
    assert.match(problems[0], /state/)
  })

  it('reports a wrong default state, a wrong id, and entries missing on either side', () => {
    const { data, reports } = fixture(d => {
      d.blocks[1].defaultState = 1
      d.items[1].id = 5
      d.particles.push({ id: 1, name: 'made_up' })
      d.sounds = []
    })
    const problems = checkIds(data, reports)
    assert.strictEqual(problems.length, 4, problems.join('\n'))
    assert.ok(problems.some(p => /lever.*default/.test(p)))
    assert.ok(problems.some(p => /items.*lever.*5.*1/.test(p)))
    assert.ok(problems.some(p => /particles.*made_up/.test(p)))
    assert.ok(problems.some(p => /sounds.*block\.lever\.click/.test(p)))
  })
})

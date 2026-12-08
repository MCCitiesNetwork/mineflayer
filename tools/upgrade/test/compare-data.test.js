/* eslint-env mocha */
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { compareDataDirs } = require('../lib/compare-data')

function dirWith (files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-upgrade-cmp-'))
  for (const [name, value] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), JSON.stringify(value))
  return dir
}

describe('compareDataDirs', function () {
  it('reports missing, extra and the first differing path', () => {
    const exp = dirWith({ 'a.json': { x: [1, 2] }, 'b.json': {} })
    const act = dirWith({ 'a.json': { x: [1, 3] }, 'c.json': {} })
    assert.deepStrictEqual(compareDataDirs(exp, act), [
      { file: 'a.json', kind: 'different', detail: 'x[1]: 2 != 3' },
      { file: 'b.json', kind: 'missing' },
      { file: 'c.json', kind: 'extra' }
    ])
  })

  it('treats equal JSON with different formatting and key order as equal', () => {
    const exp = dirWith({ 'a.json': { x: 1, y: [{ z: 'q' }] } })
    const act = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-upgrade-cmp-'))
    fs.writeFileSync(path.join(act, 'a.json'), '{\n  "y": [ { "z": "q" } ],\n  "x": 1\n}\n')
    assert.deepStrictEqual(compareDataDirs(exp, act), [])
  })

  it('skips ignored paths but still reports other differences in the same file', () => {
    const ignore = [{ file: 'blocks.json', path: /^\[\d+\]\.drops$/ }]
    const exp = dirWith({ 'blocks.json': [{ name: 'a', drops: [1] }, { name: 'b', drops: [] }] })
    const sameButDrops = dirWith({ 'blocks.json': [{ name: 'a', drops: [] }, { name: 'b', drops: [7, 8] }] })
    assert.deepStrictEqual(compareDataDirs(exp, sameButDrops, { ignore }), [])
    const nameChanged = dirWith({ 'blocks.json': [{ name: 'a', drops: [] }, { name: 'c', drops: [] }] })
    assert.deepStrictEqual(compareDataDirs(exp, nameChanged, { ignore }), [{ file: 'blocks.json', kind: 'different', detail: '[1].name: "b" != "c"' }])
  })

  it('names a missing key, an array length change and a type change', () => {
    const exp = dirWith({ 'a.json': { k: { m: 1 } }, 'b.json': [1, 2], 'c.json': { t: '1' } })
    const act = dirWith({ 'a.json': { k: {} }, 'b.json': [1, 2, 3], 'c.json': { t: 1 } })
    assert.deepStrictEqual(compareDataDirs(exp, act), [
      { file: 'a.json', kind: 'different', detail: 'k.m: 1 != undefined' },
      { file: 'b.json', kind: 'different', detail: 'length: 2 != 3' },
      { file: 'c.json', kind: 'different', detail: 't: "1" != 1' }
    ])
  })
})

describe('NONDETERMINISTIC', function () {
  const { NONDETERMINISTIC } = require('../lib/compare-data')
  it('covers block drops and nothing else in blocks.json', () => {
    const rule = NONDETERMINISTIC.find(r => r.file === 'blocks.json')
    assert.ok(rule.path.test('[95].drops'))
    assert.ok(!rule.path.test('[95].name'))
    assert.ok(!rule.path.test('[95].drops[0]x'))
  })
})

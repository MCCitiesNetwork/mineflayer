/* eslint-env mocha */
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { writeWorklist, countOpen, BEHAVIOUR_CHECKS } = require('../lib/worklist')

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mc-upgrade-wl-')), 'worklist.md')

describe('worklist', function () {
  it('countOpen counts open and done boxes', () => {
    const f = tmpFile()
    fs.writeFileSync(f, '# x\n- [ ] a\n- [x] b\n- [ ] c\n  - [X] d\nnot a box\n')
    assert.deepStrictEqual(countOpen(f), { open: 2, done: 2 })
  })

  it('writes sections with checkbox items and refs', () => {
    const f = tmpFile()
    writeWorklist(f, [{ title: 'Packets', items: [{ text: 'play.toClient: added foo', ref: 'a/b.txt' }] }, { title: 'Codecs', items: [] }])
    const text = fs.readFileSync(f, 'utf8')
    assert.match(text, /^## Packets$/m)
    assert.match(text, /^- \[ \] play\.toClient: added foo \(a\/b\.txt\)$/m)
    assert.match(text, /^## Codecs\n\nNothing to do\.$/m)
  })

  it('a rewrite keeps the ticks of items that are still listed', () => {
    const f = tmpFile()
    writeWorklist(f, [{ title: 'P', items: [{ text: 'one' }, { text: 'two' }] }])
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('- [ ] one', '- [x] one'))
    writeWorklist(f, [{ title: 'P', items: [{ text: 'one' }, { text: 'three' }] }])
    const text = fs.readFileSync(f, 'utf8')
    assert.match(text, /^- \[x\] one$/m)
    assert.match(text, /^- \[ \] three$/m)
    assert.doesNotMatch(text, /two/)
  })

  it('a write keeps the sections it was not given, replacing the ones it was in place', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wl-')), 'worklist.md')
    writeWorklist(file, [{ title: 'Packets', items: [{ text: 'p1' }] }, { title: 'Codecs', items: [{ text: 'c1' }] }], { title: 'T' })
    writeWorklist(file, [{ title: 'Extractor', items: [{ text: 'port it' }] }])
    writeWorklist(file, [{ title: 'Packets', items: [{ text: 'p2' }] }])
    const text = fs.readFileSync(file, 'utf8')
    assert.deepStrictEqual(text.match(/^## .*/gm), ['## Packets', '## Codecs', '## Extractor'])
    assert.match(text, /^# T$/m)
    assert.match(text, /- \[ \] p2/)
    assert.doesNotMatch(text, /p1/)
    assert.deepStrictEqual(countOpen(file), { open: 3, done: 0 })
  })

  it('names a decompiled source file for every behaviour check', () => {
    assert.ok(BEHAVIOUR_CHECKS.length >= 5)
    for (const c of BEHAVIOUR_CHECKS) assert.match(c.file, /^net\/minecraft\/.+\.java$/)
  })
})

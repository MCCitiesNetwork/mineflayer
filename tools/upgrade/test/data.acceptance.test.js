/* eslint-env mocha */
// extract + data for 26.3 on a scratch clone of the workspace's node-minecraft-data,
// checked out before the 26.3 round (9088ae9): the stage must scaffold the version
// and reproduce the round's data commit (f3322b9) byte for byte. Needs fetch's 26.3
// outputs and network access to GitHub: MC_UPGRADE_ACCEPTANCE=1 only.
const assert = require('assert')
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { workspace } = require('../lib/workspace')
const { run } = require('../lib/proc')
const { git, changes } = require('../lib/git')
const { GENERATED_FILES } = require('../lib/compare-data')
const extract = require('../lib/stages/extract')
const data = require('../lib/stages/data')

const describeAcceptance = process.env.MC_UPGRADE_ACCEPTANCE ? describe : describe.skip
const sha = buf => crypto.createHash('sha1').update(buf).digest('hex')
const atRound = async (repo, file) => sha((await run('git', ['show', `f3322b9:minecraft-data/data/${file}`], { cwd: repo })).stdout)

describeAcceptance('extract + data 26.3 (acceptance)', function () {
  this.timeout(30 * 60 * 1000)
  const ws = workspace()
  let scratch, ctx
  before(async () => {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-upgrade-data-'))
    await run('git', ['-c', 'core.autocrlf=false', 'clone', '-q', '--no-checkout', ws.repos.data, scratch])
    await git(scratch, 'checkout', '-q', '-b', 'acceptance', '9088ae9')
    ctx = { from: '26.1', to: '26.3', ws: { ...ws, repos: { ...ws.repos, data: scratch } }, state: { stages: {} }, log: () => {} }
  })
  after(() => { if (scratch) fs.rmSync(scratch, { recursive: true, force: true }) })

  it('extract writes all 16 files', async () => {
    const r = await extract.run(ctx)
    assert.strictEqual(r.ok, true, JSON.stringify(r.details))
    assert.deepStrictEqual(r.details.missing, [])
  })

  it('with the pre-26.3 metadata extractor, data fails naming the entities it found no keys for', async () => {
    const r = await data.run(ctx)
    assert.strictEqual(r.ok, false)
    assert.ok(r.details.scaffold && r.details.commit, 'two commits: scaffold and data')
    assert.ok(r.details.problems.some(p => /no metadata keys/.test(p)), r.details.problems.join('\n'))
  })

  // 2cdb43d is the round's port of extractPcEntityMetadata.js to 26.3: the agent's work here
  it('after porting the extractor, data reproduces the round\'s data commit', async () => {
    const tool = 'minecraft-data/tools/js/extractPcEntityMetadata.js'
    await git(scratch, 'checkout', '2cdb43d', '--', tool)
    await git(scratch, 'commit', '-q', '-m', 'tools: read 26.3 entity types for the metadata extractor')
    const r = await data.run(ctx)
    assert.deepStrictEqual(r.details.problems, [])
    assert.strictEqual(r.ok, true)
    assert.match(r.details.source, /^upstream/)
    assert.deepStrictEqual(r.details.upstreamVsLocal, [], 'local extractor output differs from upstream beyond drops')
    assert.strictEqual(r.details.scaffold, undefined, 'already scaffolded')
    assert.ok(r.details.commit, 'entities.json changed')
    for (const f of GENERATED_FILES) {
      const actual = sha(fs.readFileSync(path.join(scratch, 'minecraft-data', 'data', 'pc', '26.3', f + '.json')))
      assert.strictEqual(actual, await atRound(scratch, `pc/26.3/${f}.json`), f + '.json')
    }
    assert.strictEqual(sha(fs.readFileSync(path.join(scratch, 'minecraft-data', 'data', 'dataPaths.json'))), await atRound(scratch, 'dataPaths.json'), 'dataPaths.json')
    assert.deepStrictEqual(await changes(scratch), [])
  })

  it('a second run changes nothing', async () => {
    const before = await git(scratch, 'rev-parse', 'HEAD')
    const r = await data.run(ctx)
    assert.strictEqual(r.ok, true)
    assert.strictEqual(r.details.commit, null)
    assert.strictEqual(await git(scratch, 'rev-parse', 'HEAD'), before)
  })
})

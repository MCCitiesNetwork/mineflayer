/* eslint-env mocha */
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { workspace } = require('../lib/workspace')
const { git } = require('../lib/git')
const { loadState } = require('../lib/state')
const { SUITES, mochaCounts, linkLocal, placeClone } = require('../lib/suites')
const verify = require('../lib/stages/verify')

const ID = ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid']

async function repo (dir) {
  fs.mkdirSync(dir, { recursive: true })
  await git(dir, 'init', '-q')
  fs.writeFileSync(path.join(dir, 'file.txt'), 'one\n')
  await git(dir, 'add', '.')
  await git(dir, ...ID, 'commit', '-q', '-m', 'one')
  return dir
}

// A suite that prints mocha-like counts and exits with the given code.
const fake = (name, cwd, out, code = 0, extra = '') => ({
  name, cwd, cmd: process.execPath, args: ['-e', `${extra}console.log(${JSON.stringify(out)}); process.exit(${code})`], counts: mochaCounts
})

describe('verify', function () {
  this.timeout(30000)
  const saved = process.env.MC_UPGRADE_HOME
  let ws, ctx
  beforeEach(async () => {
    process.env.MC_UPGRADE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-upgrade-verify-'))
    const base = workspace()
    ws = {
      ...base,
      mineflayer: await repo(path.join(base.home, 'mineflayer')),
      repos: { data: await repo(path.join(base.home, 'data')), protocol: await repo(path.join(base.home, 'protocol')), chunk: await repo(path.join(base.home, 'chunk')) }
    }
    ctx = suites => ({ from: '9.8', to: '9.9', ws, state: { stages: {} }, log: () => {}, deps: { suites: () => suites, linkLocal: async () => {}, jdk: async () => ({ home: 'jdk' }) } })
  })
  after(() => { if (saved === undefined) delete process.env.MC_UPGRADE_HOME; else process.env.MC_UPGRADE_HOME = saved })

  it('fails when any suite fails and still runs the rest', async () => {
    const r = await verify.run(ctx([
      fake('a', ws.repos.data, '  2 passing'),
      fake('b', ws.repos.protocol, '  1 passing\n  1 failing', 1),
      fake('c', ws.repos.chunk, '  3 passing\n  1 pending')
    ]))
    assert.strictEqual(r.ok, false)
    assert.deepStrictEqual(r.details.suites.map(s => [s.name, s.ok, s.passing, s.failing, s.pending]), [
      ['a', true, 2, 0, 0], ['b', false, 1, 1, 0], ['c', true, 3, 0, 1]
    ])
    assert.strictEqual(loadState('9.9').shas, undefined, 'no SHAs recorded for a failed verify')
  })

  it('fails a test suite that exits 0 having run no tests (a version filter that matched nothing)', async () => {
    const r = await verify.run(ctx([fake('external 9.9', ws.mineflayer, '  0 passing')]))
    assert.strictEqual(r.ok, false)
    assert.strictEqual(r.details.suites[0].note, 'no tests ran')
  })

  it('refuses a repo with uncommitted changes, naming it, and runs nothing', async () => {
    fs.writeFileSync(path.join(ws.repos.protocol, 'file.txt'), 'two\n')
    const marker = path.join(ws.home, 'ran')
    const r = await verify.run(ctx([fake('a', ws.repos.data, '  1 passing', 0, `require('fs').writeFileSync(${JSON.stringify(marker)}, '');`)]))
    assert.strictEqual(r.ok, false)
    assert.ok(r.details.error.includes(ws.repos.protocol), r.details.error)
    assert.ok(!fs.existsSync(marker))
  })

  // an untracked file is installed and tested, but is not in the commit verify records
  it('refuses untracked files in any repo, naming the repo and the file', async () => {
    fs.writeFileSync(path.join(ws.repos.data, 'protocol.json'), '{}')
    const r = await verify.run(ctx([fake('a', ws.repos.data, '  1 passing')]))
    assert.strictEqual(r.ok, false)
    assert.ok(r.details.error.includes(ws.repos.data), r.details.error)
    assert.match(r.details.error, /protocol\.json/)
    assert.match(r.details.error, /info[\\/]exclude/)
  })

  it('fails, recording nothing, when a repo gets a new commit while the suites run', async () => {
    const commit = `require('child_process').execFileSync('git', ['-C', ${JSON.stringify(ws.repos.chunk)}, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'mid-run']);`
    const r = await verify.run(ctx([fake('a', ws.repos.data, '  1 passing', 0, commit)]))
    assert.strictEqual(r.ok, false)
    assert.match(r.details.error, /prismarine-chunk .*moved/)
    assert.strictEqual(loadState('9.9').shas, undefined)
  })

  it('requires diff as well as data, so the worklist cannot be skipped', () => {
    assert.deepStrictEqual(verify.requires, ['data', 'diff'])
  })

  it('fails when a suite leaves tracked changes behind (generated files not committed)', async () => {
    const file = path.join(ws.repos.data, 'file.txt')
    const r = await verify.run(ctx([fake('build', ws.repos.data, '', 0, `require('fs').writeFileSync(${JSON.stringify(file)}, 'regenerated');`)]))
    assert.strictEqual(r.ok, false)
    assert.deepStrictEqual(Object.keys(r.details.dirtyAfter), [ws.repos.data])
  })

  it('records the four repos commit SHAs on success', async () => {
    const r = await verify.run(ctx([fake('a', ws.repos.data, '  1 passing')]))
    assert.strictEqual(r.ok, true, JSON.stringify(r.details))
    const want = {}
    for (const [name, dir] of [['node-minecraft-data', ws.repos.data], ['node-minecraft-protocol', ws.repos.protocol], ['prismarine-chunk', ws.repos.chunk], ['mineflayer', ws.mineflayer]]) {
      want[name] = await git(dir, 'rev-parse', 'HEAD')
    }
    assert.deepStrictEqual(loadState('9.9').shas, want)
    assert.deepStrictEqual(r.details.shas, want)
  })

  it('runs the data build and generate step first, then the rest, mineflayer internal tests one process per version', () => {
    const suites = SUITES({ to: '26.3', ws: workspace() }, { home: '/jdk' })
    const versions = require('../../../lib/version').testedVersions
    assert.deepStrictEqual(suites.filter(s => s.serial).map(s => s.name), ['data: build protocol.json', 'node-minecraft-data: generate'])
    assert.deepStrictEqual(suites.filter(s => !s.serial).map(s => s.name), [
      'data: tools/js tests', 'node-minecraft-data: mocha', 'protocol: standard', 'protocol: tests 26.3', 'chunk: tests',
      'mineflayer: standard', ...versions.map(v => `mineflayer: internal tests ${v}`), 'mineflayer: external tests 26.3'
    ])
    const internal = suites.find(s => s.name === 'mineflayer: internal tests 1.21.11')
    assert.deepStrictEqual(internal.args.slice(-3), ['test/internalTest.js', '-g', '1\\.21\\.11v'])
    for (const s of suites.filter(s => / 26\.3$/.test(s.name) && !/internal/.test(s.name))) {
      assert.deepStrictEqual(s.args.slice(-2), ['-g', '26\\.3v'])
      assert.strictEqual(s.env.JAVA_HOME, '/jdk')
      // these start a real server; mineflayer's CI retries them too (--retries 3)
      assert.deepStrictEqual(s.args.slice(-4, -2), ['--retries', '3'])
    }
  })

  it('runs the parallel suites concurrently and reports them in list order', async () => {
    const sleepy = (name, ms) => ({ ...fake(name, ws.repos.data, '  1 passing', 0, `const t = Date.now(); while (Date.now() - t < ${ms});`) })
    const c = ctx([sleepy('a', 800), sleepy('b', 800), sleepy('c', 800), sleepy('d', 100)])
    c.deps.concurrency = 4
    const start = Date.now()
    const r = await verify.run(c)
    assert.strictEqual(r.ok, true, JSON.stringify(r.details))
    assert.ok(Date.now() - start < 2200, `took ${Date.now() - start}ms`)
    assert.deepStrictEqual(r.details.suites.map(s => s.name), ['a', 'b', 'c', 'd'])
  })

  it('finishes the serial suites before any parallel one starts', async () => {
    const marker = path.join(ws.home, 'built')
    const serial = { ...fake('build', ws.repos.data, '', 0, `const t = Date.now(); while (Date.now() - t < 500); require('fs').writeFileSync(${JSON.stringify(marker)}, '');`), counts: undefined, serial: true }
    const check = fake('uses the build', ws.repos.data, '  1 passing', 0, `if (!require('fs').existsSync(${JSON.stringify(marker)})) process.exit(1);`)
    const c = ctx([check, serial])
    c.deps.concurrency = 4
    const r = await verify.run(c)
    assert.strictEqual(r.ok, true, JSON.stringify(r.details.suites))
  })

  // chunk's tests reach minecraft-data through prismarine-registry, which resolves the top-level
  // copy: without the local clone there it is npm's, which has no data for a new version
  it('installs the local data clone into mineflayer, minecraft-protocol and prismarine-chunk', async () => {
    const calls = []
    const w = { ...workspace(), repos: { data: '/r/data', protocol: '/r/protocol', chunk: '/r/chunk' }, mineflayer: '/r/mineflayer' }
    const placed = []
    await linkLocal({ ws: w }, {
      npm: async (args, { cwd }) => calls.push([cwd, args.filter(a => a.startsWith('/r/'))]),
      exists: () => true,
      toolsDeps: async () => {},
      place: (src, consumer, name) => { placed.push([src, consumer, name]); return false }
    })
    assert.deepStrictEqual(calls, [
      ['/r/mineflayer', ['/r/data', '/r/protocol', '/r/chunk']],
      ['/r/protocol', ['/r/data']],
      ['/r/chunk', ['/r/data']]
    ])
    // and then makes sure each landed from the clone
    assert.deepStrictEqual(placed, [
      ['/r/data', '/r/mineflayer', 'minecraft-data'],
      ['/r/protocol', '/r/mineflayer', 'minecraft-protocol'],
      ['/r/chunk', '/r/mineflayer', 'prismarine-chunk'],
      ['/r/data', '/r/protocol', 'minecraft-data'],
      ['/r/data', '/r/chunk', 'minecraft-data'],
      ['/r/protocol', '/r/protocol', 'minecraft-protocol'],
      ['/r/chunk', '/r/chunk', 'prismarine-chunk'],
      ['/r/mineflayer', '/r/mineflayer', 'mineflayer']
    ])
  })

  describe('placeClone', () => {
    let root, clone, consumer
    const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text) }
    const at = sha => ({ head: () => sha })
    beforeEach(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-upgrade-place-'))
      clone = path.join(root, 'clone')
      consumer = path.join(root, 'consumer')
      write(path.join(clone, 'index.js'), 'local')
      write(path.join(clone, 'data', 'pc', 'new', 'protocol.json'), '{}')
      write(path.join(clone, 'node_modules', 'dep', 'index.js'), 'clone dep')
      write(path.join(clone, 'tools', 'js', 'node_modules', 'x.js'), 'tool dep')
      write(path.join(clone, '.git', 'HEAD'), 'ref')
      write(path.join(consumer, 'node_modules', 'minecraft-data', 'index.js'), 'github')
      write(path.join(consumer, 'node_modules', 'minecraft-data', 'stale.js'), 'github only')
      write(path.join(consumer, 'node_modules', 'minecraft-data', 'node_modules', 'nested', 'index.js'), 'nested dep')
    })
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }))
    const installed = (...p) => path.join(consumer, 'node_modules', 'minecraft-data', ...p)

    // minecraft-protocol's "file:." self-dependency makes npm swap the clone for its github: spec
    it('copies the clone over a copy npm took from elsewhere, without node_modules or .git', () => {
      assert.strictEqual(placeClone(clone, consumer, 'minecraft-data', at('aaa')), true)
      assert.strictEqual(fs.readFileSync(installed('index.js'), 'utf8'), 'local')
      assert.ok(fs.existsSync(installed('data', 'pc', 'new', 'protocol.json')))
      assert.ok(!fs.existsSync(installed('stale.js')))
      assert.ok(!fs.existsSync(installed('.git')))
      assert.ok(!fs.existsSync(installed('tools', 'js', 'node_modules')))
      assert.ok(!fs.existsSync(installed('node_modules', 'dep')))
      assert.strictEqual(fs.readFileSync(installed('node_modules', 'nested', 'index.js'), 'utf8'), 'nested dep')
    })

    it('leaves a copy it placed from the same commit', () => {
      placeClone(clone, consumer, 'minecraft-data', at('aaa'))
      write(installed('index.js'), 'kept')
      assert.strictEqual(placeClone(clone, consumer, 'minecraft-data', at('aaa')), false)
      assert.strictEqual(fs.readFileSync(installed('index.js'), 'utf8'), 'kept')
    })

    it('copies a clone into its own node_modules (a "file:." self-dependency)', () => {
      assert.strictEqual(placeClone(clone, clone, 'self', at('aaa')), true)
      const self = path.join(clone, 'node_modules', 'self')
      assert.strictEqual(fs.readFileSync(path.join(self, 'index.js'), 'utf8'), 'local')
      assert.ok(!fs.existsSync(path.join(self, 'node_modules')))
      assert.ok(!fs.existsSync(path.join(self, '.git')))
    })

    // npm keeps an earlier copy of a folder dependency whose version has not changed
    it('recopies once the clone has moved to another commit', () => {
      placeClone(clone, consumer, 'minecraft-data', at('aaa'))
      write(path.join(clone, 'index.js'), 'newer')
      assert.strictEqual(placeClone(clone, consumer, 'minecraft-data', at('bbb')), true)
      assert.strictEqual(fs.readFileSync(installed('index.js'), 'utf8'), 'newer')
    })
  })

  it('reads mocha counts', () => {
    assert.deepStrictEqual(mochaCounts('\n  1657 passing (3m)\n  2 pending\n  1 failing\n'), { passing: 1657, failing: 1, pending: 2 })
    assert.deepStrictEqual(mochaCounts('no tests'), { passing: 0, failing: 0, pending: 0 })
  })
})

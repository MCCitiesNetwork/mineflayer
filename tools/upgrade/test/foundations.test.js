/* eslint-env mocha */
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const http = require('http')
const crypto = require('crypto')

const { run, npm } = require('../lib/proc')
const { download } = require('../lib/download')
const { findJdk } = require('../lib/java')
const { workspace } = require('../lib/workspace')
const { getVersionJson, UnknownVersionError } = require('../lib/mojang')

const sha1 = s => crypto.createHash('sha1').update(s).digest('hex')

function tmpDir () {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'mc-upgrade-test-'))
}

describe('foundations', function () {
  describe('download', function () {
    let server, url, hits, handler
    before(done => {
      server = http.createServer((req, res) => { hits++; handler(req, res) })
      server.listen(0, '127.0.0.1', () => {
        url = `http://127.0.0.1:${server.address().port}/file`
        done()
      })
    })
    after(done => server.close(done))
    beforeEach(() => {
      hits = 0
      handler = (req, res) => res.end('abc')
    })

    it('rejects a sha1 mismatch and leaves no file', async () => {
      const dest = path.join(tmpDir(), 'f.bin')
      await assert.rejects(download(url, dest, '0'.repeat(40)), /sha1/)
      assert.ok(!fs.existsSync(dest) && !fs.existsSync(dest + '.part'))
    })

    it('re-fetches a cached file whose sha1 no longer matches', async () => {
      const dest = path.join(tmpDir(), 'f.bin')
      fs.writeFileSync(dest, 'zzz')
      await download(url, dest, sha1('abc'))
      assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'abc')
      assert.strictEqual(hits, 1)
    })

    it('reuses a cached file whose sha1 matches', async () => {
      const dest = path.join(tmpDir(), 'f.bin')
      fs.writeFileSync(dest, 'abc')
      assert.strictEqual(await download(url, dest, sha1('abc')), dest)
      assert.strictEqual(hits, 0)
    })

    it('rejects a download cut off part-way and leaves no file', async () => {
      handler = (req, res) => {
        res.writeHead(200, { 'content-length': '100' })
        res.write('abc')
        setTimeout(() => res.destroy(), 20)
      }
      const dest = path.join(tmpDir(), 'f.bin')
      await assert.rejects(download(url, dest))
      assert.ok(!fs.existsSync(dest) && !fs.existsSync(dest + '.part'))
    })

    it('rejects an HTTP error status naming it', async () => {
      handler = (req, res) => { res.statusCode = 404; res.end('no') }
      await assert.rejects(download(url, path.join(tmpDir(), 'f.bin')), /404/)
    })
  })

  describe('findJdk', function () {
    function fakeJdk (home, version) {
      fs.mkdirSync(path.join(home, 'bin'), { recursive: true })
      const exe = process.platform === 'win32' ? '.exe' : ''
      for (const t of ['java', 'javac', 'javap', 'jar']) fs.writeFileSync(path.join(home, 'bin', t + exe), '')
      fs.writeFileSync(path.join(home, 'release'), `IMPLEMENTOR="Test"\nJAVA_VERSION="${version}"\n`)
    }

    it('finds a JDK under a root with a space in its path', () => {
      const tmp = tmpDir()
      fakeJdk(path.join(tmp, 'Program Files', 'Vendor', 'jdk-21.0.1'), '21.0.1')
      fakeJdk(path.join(tmp, 'Program Files', 'Vendor', 'jdk-25.0.2'), '25.0.2')
      const jdk = findJdk(25, [path.join(tmp, 'Program Files', '*', 'jdk-*')], {})
      assert.strictEqual(jdk.home, path.join(tmp, 'Program Files', 'Vendor', 'jdk-25.0.2'))
      assert.ok(jdk.javac.startsWith(jdk.home))
    })

    it('prefers JAVA_HOME when its major matches', () => {
      const tmp = tmpDir()
      fakeJdk(path.join(tmp, 'a'), '25.0.1')
      fakeJdk(path.join(tmp, 'b', 'jdk-25'), '25.0.2')
      const jdk = findJdk(25, [path.join(tmp, 'b', '*')], { JAVA_HOME: path.join(tmp, 'a') })
      assert.strictEqual(jdk.home, path.join(tmp, 'a'))
    })

    it('reads a Java 8 style version string', () => {
      const tmp = tmpDir()
      fakeJdk(path.join(tmp, 'jdk8'), '1.8.0_452')
      assert.strictEqual(findJdk(8, [path.join(tmp, '*')], {}).home, path.join(tmp, 'jdk8'))
    })

    it('throws naming the major when none matches', () => {
      const tmp = tmpDir()
      fakeJdk(path.join(tmp, 'jdk-21'), '21.0.1')
      assert.throws(() => findJdk(99, [path.join(tmp, '*')], {}), /JDK 99/)
    })
  })

  describe('run', function () {
    it('rejects with exit code and stderr', async () => {
      await assert.rejects(run(process.execPath, ['-e', 'console.error("boom");process.exit(3)']), e => e.code === 3 && /boom/.test(e.stderr))
    })

    it('passes arguments with spaces through untouched', async () => {
      const { stdout } = await run(process.execPath, ['-e', 'console.log(process.argv[1])', 'a b "c"'])
      assert.strictEqual(stdout.trim(), 'a b "c"')
    })

    it('npm runs without a shell on every platform', async function () {
      this.timeout(30000)
      const { stdout } = await npm(['--version'])
      assert.match(stdout.trim(), /^\d+\.\d+\.\d+/)
    })

    it('rejects when the command does not exist', async () => {
      await assert.rejects(run(path.join(tmpDir(), 'nope'), []))
    })
  })

  describe('workspace', function () {
    it('defaults to a sibling mc-upgrade folder and honours MC_UPGRADE_HOME', () => {
      const ws = workspace({})
      assert.strictEqual(ws.home, path.resolve(ws.mineflayer, '..', 'mc-upgrade'))
      assert.ok(fs.existsSync(path.join(ws.mineflayer, 'lib', 'plugins', 'digging.js')))
      const custom = workspace({ MC_UPGRADE_HOME: path.join(os.tmpdir(), 'x y') })
      assert.strictEqual(custom.home, path.join(os.tmpdir(), 'x y'))
      assert.strictEqual(custom.repos.data, path.join(custom.home, 'repos', 'node-minecraft-data'))
      assert.strictEqual(custom.repos.protocol, path.join(custom.home, 'repos', 'node-minecraft-protocol'))
      assert.strictEqual(custom.repos.chunk, path.join(custom.home, 'repos', 'prismarine-chunk'))
      assert.strictEqual(custom.cache, path.join(custom.home, 'cache'))
      assert.strictEqual(custom.work('26.3'), path.join(custom.home, 'work', '26.3'))
    })
  })

  describe('mojang', function () {
    const manifest = { latest: {}, versions: ['26.4-rc-2', '26.3', '26.2', '26.1', '1.21.11'].map(id => ({ id, url: 'http://x/' + id })) }

    it('rejects an unknown version listing nearby ids', async () => {
      await assert.rejects(getVersionJson('26.9', { manifest }), e => e instanceof UnknownVersionError && /26\.3/.test(e.message))
    })
  })
})

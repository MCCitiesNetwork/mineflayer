/* eslint-env mocha */
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const doctor = require('../lib/stages/doctor')
const { workspace } = require('../lib/workspace')

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mc-upgrade-doctor-'))
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

const fakeManifest = { latest: {}, versions: ['26.4-rc-2', '26.3', '26.2', '26.1'].map(id => ({ id, url: 'x' })) }
const fakeMojang = {
  getManifest: async () => fakeManifest,
  getVersionJson: async (id, opts) => {
    if (!fakeManifest.versions.some(v => v.id === id)) return require('../lib/mojang').getVersionJson(id, { manifest: fakeManifest })
    return { id, javaVersion: { majorVersion: 25 } }
  }
}

function ctxWith (over, deps) {
  const lines = []
  return { from: '26.1', to: '26.3', ws: workspace({ MC_UPGRADE_HOME: tmp() }), state: { stages: {} }, log: l => lines.push(l), deps: { mojang: fakeMojang, ...deps }, ...over }
}

describe('doctor', function () {
  it('fails on an unknown version with nearby ids', async () => {
    const r = await doctor.run(ctxWith({ to: '26.9' }))
    assert.strictEqual(r.ok, false)
    assert.match(r.details.error, /26\.9.*26\.3/s)
  })

  it('fails naming the missing JDK major', async () => {
    const r = await doctor.run(ctxWith({}, { findJdk: major => { throw new Error(`JDK ${major} not found`) } }))
    assert.strictEqual(r.ok, false)
    assert.match(r.details.error, /JDK 25/)
  })

  describe('prepareRepo', function () {
    let origin
    beforeEach(() => {
      // a bare "origin" with one commit on master
      const seed = tmp()
      git(seed, 'init', '-q', '-b', 'master')
      fs.writeFileSync(path.join(seed, 'a.txt'), 'a\r\nb\r\n')
      git(seed, 'add', '.')
      git(seed, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'seed')
      origin = path.join(tmp(), 'origin.git')
      git(seed, 'clone', '-q', '--bare', seed, origin)
    })

    it('clones with autocrlf off and creates the fixes branch from origin/master', async () => {
      const dir = path.join(tmp(), 'repo')
      const r = await doctor.prepareRepo(dir, origin, 'pc26.4-fixes')
      assert.strictEqual(git(dir, 'config', 'core.autocrlf'), 'false')
      assert.strictEqual(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'pc26.4-fixes')
      assert.strictEqual(r.sha, git(dir, 'rev-parse', 'origin/master'))
      assert.strictEqual(r.branch, 'pc26.4-fixes')
    })

    it('keeps an existing fixes branch and its commits', async () => {
      const dir = path.join(tmp(), 'repo')
      await doctor.prepareRepo(dir, origin, 'pc26.4-fixes')
      fs.writeFileSync(path.join(dir, 'b.txt'), 'b')
      git(dir, 'add', '.')
      git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'work')
      const head = git(dir, 'rev-parse', 'HEAD')
      const r = await doctor.prepareRepo(dir, origin, 'pc26.4-fixes')
      assert.strictEqual(r.sha, head)
    })

    it('refuses to switch branches over uncommitted changes, naming the repo', async () => {
      const dir = path.join(tmp(), 'repo')
      await doctor.prepareRepo(dir, origin, 'pc26.4-fixes')
      git(dir, 'checkout', '-q', 'master')
      fs.writeFileSync(path.join(dir, 'a.txt'), 'changed')
      await assert.rejects(doctor.prepareRepo(dir, origin, 'pc26.4-fixes'), new RegExp('uncommitted.*' + path.basename(dir)))
    })
  })
})

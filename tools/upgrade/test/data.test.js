/* eslint-env mocha */
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { git, changes } = require('../lib/git')
const data = require('../lib/stages/data')

const ID = ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid']

async function dataRepo (branch) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-upgrade-data-'))
  await git(dir, 'init', '-q', '-b', branch)
  fs.mkdirSync(path.join(dir, 'minecraft-data', 'data'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'minecraft-data', 'data', 'dataPaths.json'), '{"pc":{}}\n')
  fs.writeFileSync(path.join(dir, 'minecraft-data', 'README.md'), 'versions: 9.8\n<!--NEXT PC-->\n')
  await git(dir, 'add', '.')
  await git(dir, ...ID, 'commit', '-q', '-m', 'one')
  return dir
}

describe('data', function () {
  this.timeout(30000)

  // incrementVersion.js adds a version missing from the README to its list
  it('commits the scaffold README bump with the data, leaving the tree clean', async () => {
    const repo = await dataRepo('pc9.9-fixes')
    fs.writeFileSync(path.join(repo, 'minecraft-data', 'README.md'), 'versions: 9.8, 9.9\n<!--NEXT PC-->\n')
    fs.mkdirSync(path.join(repo, 'minecraft-data', 'data', 'pc', '9.9'), { recursive: true })
    fs.writeFileSync(path.join(repo, 'minecraft-data', 'data', 'pc', '9.9', 'version.json'), '{}')
    await git(repo, 'config', 'user.name', 'test')
    await git(repo, 'config', 'user.email', 'test@example.invalid')
    const sha = await data.commitData(repo, 'scaffold')
    assert.ok(sha)
    assert.deepStrictEqual(await changes(repo), [])
  })

  it('refuses when node-minecraft-data is on master, without touching it', async () => {
    const repo = await dataRepo('master')
    const ctx = {
      from: '9.8',
      to: '9.9',
      ws: { repos: { data: repo }, cache: repo, work: () => repo },
      log: () => {},
      deps: { upstream: { downloadUpstream: async () => { throw new Error('ran past the branch check') } } }
    }
    const r = await data.run(ctx)
    assert.strictEqual(r.ok, false)
    assert.match(r.details.error, /master/)
  })
})

/* eslint-env mocha */
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { workspace } = require('../lib/workspace')
const { git } = require('../lib/git')
const { recordShas, loadState } = require('../lib/state')
const release = require('../lib/stages/release')

const ID = ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid']

async function repo (dir, branch) {
  fs.mkdirSync(dir, { recursive: true })
  await git(dir, 'init', '-q', '-b', branch)
  fs.writeFileSync(path.join(dir, 'file.txt'), 'one\n')
  await git(dir, 'add', '.')
  await git(dir, ...ID, 'commit', '-q', '-m', 'one')
  return dir
}

describe('release', function () {
  this.timeout(30000)
  const saved = process.env.MC_UPGRADE_HOME
  let ws, ctx, lines
  beforeEach(async () => {
    process.env.MC_UPGRADE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-upgrade-release-'))
    const base = workspace()
    ws = {
      ...base,
      mineflayer: await repo(path.join(base.home, 'mineflayer'), 'pc9_9'),
      repos: {
        data: await repo(path.join(base.home, 'data'), 'pc9.9-fixes'),
        protocol: await repo(path.join(base.home, 'protocol'), 'pc9.9-fixes'),
        chunk: await repo(path.join(base.home, 'chunk'), 'pc9.9-fixes')
      }
    }
    const shas = {}
    for (const [name, dir] of [['node-minecraft-data', ws.repos.data], ['node-minecraft-protocol', ws.repos.protocol], ['prismarine-chunk', ws.repos.chunk], ['mineflayer', ws.mineflayer]]) {
      shas[name] = await git(dir, 'rev-parse', 'HEAD')
    }
    recordShas('9.9', shas)
    lines = []
    ctx = () => ({ from: '9.8', to: '9.9', ws, state: loadState('9.9'), log: l => lines.push(l), deps: { prNumber: async repo => ({ 'node-minecraft-data': 1, mineflayer: 7 })[repo] || null } })
  })
  after(() => { if (saved === undefined) delete process.env.MC_UPGRADE_HOME; else process.env.MC_UPGRADE_HOME = saved })

  it('refuses after a new commit in any repo, naming it and sending the user back to verify', async () => {
    fs.writeFileSync(path.join(ws.repos.chunk, 'file.txt'), 'two\n')
    await git(ws.repos.chunk, ...ID, 'commit', '-q', '-am', 'two')
    const r = await release.run(ctx())
    assert.strictEqual(r.ok, false)
    assert.match(r.details.error, /prismarine-chunk/)
    assert.match(r.details.error, /verify/)
  })

  it('refuses uncommitted changes, naming the repo', async () => {
    fs.writeFileSync(path.join(ws.mineflayer, 'file.txt'), 'two\n')
    const r = await release.run(ctx())
    assert.strictEqual(r.ok, false)
    assert.match(r.details.error, /mineflayer/)
  })

  it('refuses untracked files, naming the repo', async () => {
    fs.writeFileSync(path.join(ws.repos.data, 'protocol.json'), '{}')
    const r = await release.run(ctx())
    assert.strictEqual(r.ok, false)
    assert.match(r.details.error, /node-minecraft-data/)
  })

  it('refuses a repo on master, main or a detached HEAD: it would print a push to it', async () => {
    await git(ws.mineflayer, 'branch', '-m', 'master')
    let r = await release.run(ctx())
    assert.strictEqual(r.ok, false)
    assert.match(r.details.error, /mineflayer.*master/)
    await git(ws.mineflayer, 'branch', '-m', 'pc9_9')
    await git(ws.repos.chunk, 'checkout', '-q', '--detach')
    r = await release.run(ctx())
    assert.strictEqual(r.ok, false)
    assert.match(r.details.error, /prismarine-chunk/)
  })

  it('refuses when verify recorded no SHAs', async () => {
    const c = ctx()
    delete c.state.shas
    const r = await release.run(c)
    assert.strictEqual(r.ok, false)
    assert.match(r.details.error, /verify/)
  })

  it('prints pushes, PRs and merges in order, merges as human steps with --merge', async () => {
    const r = await release.run(ctx())
    assert.strictEqual(r.ok, true, JSON.stringify(r.details))
    const out = lines.join('\n')
    const at = s => { const i = out.indexOf(s); assert.ok(i >= 0, `missing: ${s}\n${out}`); return i }
    const pushData = at(`git -C ${ws.repos.data} push -u origin pc9.9-fixes`)
    at(`git -C ${ws.mineflayer} push -u origin pc9_9`)
    const pr = at('gh pr create --repo MCCitiesNetwork/node-minecraft-data --base master --head pc9.9-fixes')
    const human = at('a person runs this')
    const mergeData = at('gh pr merge 1 --repo MCCitiesNetwork/node-minecraft-data --merge')
    const mergeProtocol = at('gh pr merge <PR number> --repo MCCitiesNetwork/node-minecraft-protocol --merge')
    at('gh pr merge <PR number> --repo MCCitiesNetwork/prismarine-chunk --merge')
    const switchDeps = at('npm pkg set dependencies.minecraft-data=github:MCCitiesNetwork/node-minecraft-data#master')
    const mergeMf = at('gh pr merge 7 --repo MCCitiesNetwork/mineflayer --merge')
    assert.ok(pushData < pr && pr < human && human < mergeData && mergeData < mergeProtocol && mergeProtocol < switchDeps && switchDeps < mergeMf)
    for (const line of out.split('\n').filter(l => /gh pr merge/.test(l))) assert.match(line, /--merge$/)
  })
})

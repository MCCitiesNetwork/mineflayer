const fs = require('fs')
const path = require('path')
const mojang = require('../mojang')
const { findJdk } = require('../java')
const { run } = require('../proc')
const { git, changes } = require('../git')
const { recordShas } = require('../state')
const { SUITES, linkLocal } = require('../suites')

const repoList = ws => [
  ['node-minecraft-data', ws.repos.data],
  ['node-minecraft-protocol', ws.repos.protocol],
  ['prismarine-chunk', ws.repos.chunk],
  ['mineflayer', ws.mineflayer]
]
const tracked = lines => lines.filter(l => !l.startsWith('??'))
const defaultJdk = async ctx => findJdk((await mojang.getVersionJson(ctx.to)).javaVersion.majorVersion)

// Tests the local work: every suite runs, even after one fails. A commit SHA
// only names tracked content, so tracked changes block the run; untracked files
// are reported. Anything a suite leaves behind (a regenerated protocol.json, a
// new generated file) fails verify: generated output has to be committed.
module.exports = {
  name: 'verify',
  requires: ['data'],
  async run (ctx) {
    const deps = { suites: SUITES, linkLocal, jdk: defaultJdk, ...ctx.deps }
    const repos = repoList(ctx.ws)
    const before = {}
    const untracked = {}
    for (const [, dir] of repos) {
      before[dir] = await changes(dir)
      const dirty = tracked(before[dir])
      if (dirty.length) return { ok: false, details: { error: `${dir} has uncommitted changes; commit them first:\n${dirty.slice(0, 10).join('\n')}` } }
      if (before[dir].length) untracked[dir] = before[dir]
    }

    const jdk = await deps.jdk(ctx)
    ctx.log('installing the workspace clones into mineflayer and minecraft-protocol')
    await deps.linkLocal(ctx)

    const logDir = path.join(ctx.ws.work(ctx.to), 'verify')
    fs.mkdirSync(logDir, { recursive: true })
    const suites = []
    for (const [i, suite] of deps.suites(ctx, jdk).entries()) {
      ctx.log(suite.name)
      let ok = true
      let out
      try {
        out = await run(suite.cmd, suite.args, { cwd: suite.cwd, env: suite.env })
      } catch (e) {
        ok = false
        out = { stdout: e.stdout || '', stderr: (e.stderr || '') + (e.code === undefined ? e.message : '') }
      }
      const log = path.join(logDir, `${String(i + 1).padStart(2, '0')}-${suite.name.replace(/[^\w.]+/g, '-')}.log`)
      fs.writeFileSync(log, `${suite.cmd} ${suite.args.join(' ')}\n(cwd ${suite.cwd})\n\n${out.stdout}\n${out.stderr}`)
      const counts = suite.counts ? suite.counts(out.stdout) : { passing: 0, failing: 0, pending: 0 }
      // a version filter that matches nothing passes with no tests: that is not a pass
      const empty = !!suite.counts && ok && counts.passing === 0
      suites.push({ name: suite.name, ok: ok && !empty, ...counts, ...(empty ? { note: 'no tests ran' } : {}), log })
    }

    const dirtyAfter = {}
    for (const [, dir] of repos) {
      const left = (await changes(dir)).filter(l => !before[dir].includes(l))
      if (left.length) dirtyAfter[dir] = left
    }
    const shas = {}
    for (const [name, dir] of repos) shas[name] = await git(dir, 'rev-parse', 'HEAD')
    const ok = suites.every(s => s.ok) && !Object.keys(dirtyAfter).length
    if (ok) recordShas(ctx.to, shas)
    return { ok, details: { suites, shas, dirtyAfter, untracked, logs: logDir } }
  }
}

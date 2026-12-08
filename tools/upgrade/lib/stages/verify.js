const fs = require('fs')
const os = require('os')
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
const defaultJdk = async ctx => findJdk((await mojang.getVersionJson(ctx.to)).javaVersion.majorVersion)

// Tests the local work: every suite runs, even after one fails. A commit SHA
// only names committed content, so uncommitted changes and untracked files block
// the run (the local copies verify installs would include them). Anything a suite
// leaves behind (a regenerated protocol.json, a new generated file) fails verify:
// generated output has to be committed. A repo that moves while the suites run
// fails it too: the recorded SHAs are the ones tested.
module.exports = {
  name: 'verify',
  requires: ['data', 'diff'],
  async run (ctx) {
    const deps = { suites: SUITES, linkLocal, jdk: defaultJdk, concurrency: Math.max(2, Math.floor(os.cpus().length / 2)), ...ctx.deps }
    const repos = repoList(ctx.ws)
    for (const [, dir] of repos) {
      const dirty = await changes(dir)
      if (dirty.length) {
        return { ok: false, details: { error: `${dir} has uncommitted changes or untracked files; commit them, or list files that are not part of the work in ${path.join(dir, '.git', 'info', 'exclude')}:\n${dirty.slice(0, 10).join('\n')}` } }
      }
    }
    const shas = {}
    for (const [name, dir] of repos) shas[name] = await git(dir, 'rev-parse', 'HEAD')

    const jdk = await deps.jdk(ctx)
    ctx.log('installing the workspace clones into mineflayer and minecraft-protocol')
    await deps.linkLocal(ctx)

    const logDir = path.join(ctx.ws.work(ctx.to), 'verify')
    fs.mkdirSync(logDir, { recursive: true })
    const list = deps.suites(ctx, jdk)
    const suites = new Array(list.length)
    const runOne = async i => {
      const suite = list[i]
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
      suites[i] = { name: suite.name, ok: ok && !empty, ...counts, ...(empty ? { note: 'no tests ran' } : {}), log }
      ctx.log(`${suite.name}: ${suites[i].ok ? 'ok' : 'FAILED'} (${counts.passing} passing, ${counts.failing} failing)`)
    }
    // The serial suites (the data build, generated indexes) first, in order; the rest
    // read their output and run in a pool.
    const indexes = list.map((s, i) => i)
    for (const i of indexes.filter(i => list[i].serial)) await runOne(i)
    const queue = indexes.filter(i => !list[i].serial)
    const worker = async () => { while (queue.length) await runOne(queue.shift()) }
    await Promise.all(Array.from({ length: Math.max(1, deps.concurrency) }, worker))

    const dirtyAfter = {}
    for (const [, dir] of repos) {
      const left = await changes(dir)
      if (left.length) dirtyAfter[dir] = left
    }
    const moved = []
    for (const [name, dir] of repos) {
      const now = await git(dir, 'rev-parse', 'HEAD')
      if (now !== shas[name]) moved.push(`${name} (${dir}) moved from ${shas[name].slice(0, 9)} to ${now.slice(0, 9)} during verify`)
    }
    const ok = suites.every(s => s.ok) && !Object.keys(dirtyAfter).length && !moved.length
    if (ok) recordShas(ctx.to, shas)
    return { ok, details: { suites, shas, dirtyAfter, logs: logDir, ...(moved.length ? { error: `${moved.join('; ')}; run verify again` } : {}) } }
  }
}

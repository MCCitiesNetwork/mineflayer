const fs = require('fs')
const path = require('path')
const { run } = require('../proc')
const { git, refExists, changes, head, currentBranch } = require('../git')

// Workspace repos: our hard forks under MCCitiesNetwork.
const REPOS = { data: 'node-minecraft-data', protocol: 'node-minecraft-protocol', chunk: 'prismarine-chunk' }

function defaultDeps () {
  return {
    mojang: require('../mojang'),
    findJdk: require('../java').findJdk,
    repoUrl: name => `https://github.com/MCCitiesNetwork/${name}.git`
  }
}

// Clones url into dir if missing (autocrlf off: line-ending conversion makes
// thousands of phantom changes after the data build), then makes `branch`
// current, creating it from origin/<branch> or origin/master.
async function prepareRepo (dir, url, branch) {
  if (!fs.existsSync(path.join(dir, '.git'))) {
    fs.mkdirSync(path.dirname(dir), { recursive: true })
    await run('git', ['clone', '-q', '-c', 'core.autocrlf=false', url, dir])
  }
  await git(dir, 'fetch', '-q', 'origin')
  if (!await refExists(dir, `refs/heads/${branch}`)) {
    if (await refExists(dir, `refs/remotes/origin/${branch}`)) await git(dir, 'branch', '-q', '--track', branch, `origin/${branch}`)
    else await git(dir, 'branch', '-q', '--no-track', branch, 'origin/master')
  }
  if (await currentBranch(dir) !== branch) {
    const dirty = await changes(dir)
    if (dirty.length) throw new Error(`uncommitted changes in ${dir}; commit or stash them, then rerun doctor:\n${dirty.join('\n')}`)
    await git(dir, 'checkout', '-q', branch)
  }
  return { branch, sha: await head(dir) }
}

module.exports = {
  name: 'doctor',
  requires: [],
  prepareRepo,
  REPOS,
  async run (ctx) {
    const deps = { ...defaultDeps(), ...ctx.deps }
    const fail = (error, extra = {}) => ({ ok: false, details: { error, ...extra } })

    let toJson
    try {
      const manifest = await deps.mojang.getManifest()
      await deps.mojang.getVersionJson(ctx.from, { manifest })
      toJson = await deps.mojang.getVersionJson(ctx.to, { manifest })
    } catch (e) { return fail(e.message) }

    const javaMajor = toJson.javaVersion.majorVersion
    let jdk
    try { jdk = deps.findJdk(javaMajor) } catch (e) { return fail(e.message) }
    ctx.log(`JDK ${javaMajor}: ${jdk.home}`)

    const problems = []
    if (Number(process.versions.node.split('.')[0]) < 22) problems.push(`Node ${process.versions.node} is too old; need 22 or newer`)
    for (const [cmd, args, hint] of [['git', ['--version'], 'install git'], ['gh', ['auth', 'status'], 'install the GitHub CLI and run `gh auth login`']]) {
      try { await run(cmd, args) } catch (e) { problems.push(`${cmd} ${args.join(' ')} failed: ${hint}`) }
    }

    const repos = {}
    for (const [key, name] of Object.entries(REPOS)) {
      try {
        repos[name] = await prepareRepo(ctx.ws.repos[key], deps.repoUrl(name), `pc${ctx.to}-fixes`)
        ctx.log(`${name}: ${repos[name].branch} @ ${repos[name].sha.slice(0, 8)}`)
      } catch (e) { problems.push(`${name}: ${e.message}`) }
    }

    const details = { jdk: jdk.home, javaMajor, repos }
    return problems.length ? fail(problems.join('\n'), details) : { ok: true, details }
  }
}

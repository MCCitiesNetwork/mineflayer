const { run } = require('../proc')
const { git, changes, currentBranch, notWorkBranch } = require('../git')

const ORG = 'MCCitiesNetwork'
// mineflayer's dependency name -> MCN fork
const FORK_DEPS = { 'minecraft-data': 'node-minecraft-data', 'minecraft-protocol': 'node-minecraft-protocol', 'prismarine-chunk': 'prismarine-chunk' }

const repoList = ws => [
  ['node-minecraft-data', ws.repos.data],
  ['node-minecraft-protocol', ws.repos.protocol],
  ['prismarine-chunk', ws.repos.chunk],
  ['mineflayer', ws.mineflayer]
]

// The open PR from a branch, read-only; null when there is none yet.
async function prNumber (repo, branch) {
  const { stdout } = await run('gh', ['pr', 'list', '--repo', `${ORG}/${repo}`, '--head', branch, '--state', 'open', '--json', 'number', '--jq', '.[0].number'])
  return stdout.trim() ? Number(stdout.trim()) : null
}

// Prints the release steps for a verified upgrade. It runs none of them: the
// pushes are the agent's or a person's to run, the merges a person's.
module.exports = {
  name: 'release',
  requires: ['verify'],
  async run (ctx) {
    const deps = { prNumber, ...ctx.deps }
    const repos = repoList(ctx.ws)
    const shas = ctx.state.shas
    if (!shas) return { ok: false, details: { error: 'verify has recorded no commit SHAs; run verify' } }
    for (const [name, dir] of repos) {
      const dirty = await changes(dir)
      if (dirty.length) return { ok: false, details: { error: `${name} (${dir}) has uncommitted changes or untracked files; commit them and run verify again` } }
      const branchProblem = await notWorkBranch(dir)
      if (branchProblem) return { ok: false, details: { error: `${name} (${dir}) ${branchProblem}; create one, run verify again, then release` } }
      const head = await git(dir, 'rev-parse', 'HEAD')
      if (head !== shas[name]) return { ok: false, details: { error: `${name} (${dir}) is at ${head.slice(0, 9)}, verify tested ${String(shas[name]).slice(0, 9)}; run verify again` } }
    }

    const branch = {}
    const pr = {}
    for (const [name, dir] of repos) {
      branch[name] = await currentBranch(dir)
      pr[name] = (await deps.prNumber(name, branch[name])) || '<PR number>'
    }
    const merge = name => `   gh pr merge ${pr[name]} --repo ${ORG}/${name} --merge`
    const steps = [
      `Release steps for ${ctx.to}. This stage runs none of them; every repo is at the commit verify tested.`,
      '',
      '1. Push the branches:',
      ...repos.map(([name, dir]) => `   git -C ${dir} push -u origin ${branch[name]}`),
      '',
      '2. Open a PR per repo where there is none (gh defaults to the upstream parent, so name the repo):',
      ...repos.map(([name]) => `   gh pr create --repo ${ORG}/${name} --base master --head ${branch[name]} --fill`),
      '',
      '3. Wait for CI to pass on every PR.',
      '',
      '4. Merge the forks, node-minecraft-data first, then the other two in either order.',
      '   Merge commits (--merge) keep the SHAs other repos pin valid. a person runs this:',
      merge('node-minecraft-data'),
      merge('node-minecraft-protocol'),
      merge('prismarine-chunk'),
      '',
      `5. Point mineflayer at the merged forks, in ${ctx.ws.mineflayer}:`,
      ...Object.entries(FORK_DEPS).map(([dep, fork]) => `   npm pkg set dependencies.${dep}=github:${ORG}/${fork}#master`),
      '   npm install',
      '   git commit -am "deps: MCN forks at master"',
      `   git push origin ${branch.mineflayer}`,
      '   Wait for mineflayer\'s CI to pass.',
      '',
      '6. Merge mineflayer. a person runs this:',
      merge('mineflayer')
    ]
    for (const line of steps) ctx.log(line)
    return { ok: true, details: { branches: branch, prs: pr, steps } }
  }
}

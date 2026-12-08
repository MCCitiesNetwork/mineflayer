const { run } = require('./proc')

async function git (cwd, ...args) {
  return (await run('git', args, { cwd })).stdout.trim()
}

async function refExists (cwd, ref) {
  try {
    await git(cwd, 'rev-parse', '--verify', '--quiet', ref)
    return true
  } catch { return false }
}

// Uncommitted changes, untracked files included, as `git status --porcelain` lines.
async function changes (cwd) {
  const out = await git(cwd, 'status', '--porcelain')
  return out ? out.split('\n') : []
}

const head = cwd => git(cwd, 'rev-parse', 'HEAD')
const currentBranch = cwd => git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD')

module.exports = { git, refExists, changes, head, currentBranch }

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

// Why a repo's branch is not one to commit the upgrade on or push from: the
// default branch or a detached HEAD. null when it is.
async function notWorkBranch (cwd) {
  const branch = await currentBranch(cwd)
  if (branch === 'HEAD') return 'is on a detached HEAD'
  let remoteDefault = null
  try { remoteDefault = (await git(cwd, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')).replace(/^origin\//, '') } catch {}
  if (['master', 'main', remoteDefault].includes(branch)) return `is on ${branch}, not a branch of its own for the upgrade`
  return null
}

module.exports = { git, refExists, changes, head, currentBranch, notWorkBranch }

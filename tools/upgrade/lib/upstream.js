// The PrismarineJS generator's CI uploads one artifact per version, data-<ver>,
// holding <ver>/*.json. Only runs on its default branch count: feature-branch
// runs upload artifacts with the same name from unmerged generator changes.
const fs = require('fs')
const path = require('path')
const { run } = require('./proc')

const REPO = 'PrismarineJS/minecraft-data-generator'

async function ghApi (p) {
  const { stdout } = await run('gh', ['api', p])
  return JSON.parse(stdout)
}

async function findUpstreamArtifact (ver, { api = ghApi } = {}) {
  const { default_branch: branch } = await api(`repos/${REPO}`)
  const name = `data-${ver}`
  const { artifacts } = await api(`repos/${REPO}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=100`)
  const usable = artifacts
    .filter(a => a.name === name && !a.expired && a.workflow_run && a.workflow_run.head_branch === branch)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
  if (!usable.length) return null
  const a = usable[0]
  return { id: a.id, runId: a.workflow_run.id, name, createdAt: a.created_at }
}

// Downloads the artifact into <dir>/<name>-<runId>/ once; resolves with the
// folder holding the json files, or null when there is no artifact.
async function downloadUpstream (ver, dir, { api = ghApi, gh = args => run('gh', args) } = {}) {
  const a = await findUpstreamArtifact(ver, { api })
  if (!a) return null
  const target = path.join(dir, `${a.name}-${a.runId}`)
  const files = path.join(target, ver)
  if (fs.existsSync(files)) return files
  const tmp = target + '.tmp'
  fs.rmSync(tmp, { recursive: true, force: true })
  await gh(['run', 'download', String(a.runId), '-R', REPO, '-n', a.name, '-D', tmp])
  if (!fs.existsSync(path.join(tmp, ver))) throw new Error(`${a.name} from run ${a.runId} has no ${ver}/ folder`)
  fs.renameSync(tmp, target)
  return files
}

module.exports = { findUpstreamArtifact, downloadUpstream, REPO }

/* eslint-env mocha */
const assert = require('assert')
const { findUpstreamArtifact } = require('../lib/upstream')

const artifact = (id, runId, branch, created, expired = false) => ({ id, name: 'data-26.3', expired, created_at: created, workflow_run: { id: runId, head_branch: branch } })

describe('findUpstreamArtifact', function () {
  it('takes the newest unexpired artifact from a default-branch run, never a feature branch', async () => {
    const calls = []
    const api = async p => {
      calls.push(p)
      if (p === 'repos/PrismarineJS/minecraft-data-generator') return { default_branch: 'main' }
      return {
        artifacts: [
          artifact(5, 50, 'feat/block-selection-shapes', '2026-11-30T00:00:00Z'),
          artifact(4, 40, 'main', '2026-11-20T00:00:00Z', true),
          artifact(3, 30, 'main', '2026-11-14T00:00:00Z'),
          artifact(2, 20, 'main', '2026-10-01T00:00:00Z')
        ]
      }
    }
    assert.deepStrictEqual(await findUpstreamArtifact('26.3', { api }), { id: 3, runId: 30, name: 'data-26.3', createdAt: '2026-11-14T00:00:00Z' })
    assert.ok(calls.some(c => c.includes('actions/artifacts?name=data-26.3')))
  })

  it('returns null when there is none', async () => {
    const api = async p => p.endsWith('generator') ? { default_branch: 'main' } : { artifacts: [artifact(5, 50, 'feat/x', '2026-11-30T00:00:00Z')] }
    assert.strictEqual(await findUpstreamArtifact('26.4', { api }), null)
  })
})

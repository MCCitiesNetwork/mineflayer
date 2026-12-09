/* eslint-env mocha */
// The hard stops are Claude Code permission rules in the project's .claude/settings.json.
// Rule syntax per https://code.claude.com/docs/en/permissions:
//  - `*` may appear anywhere in a Bash/PowerShell rule; deny rules match every
//    subcommand of a compound command and look past leading VAR=value assignments.
//  - File writes (Edit, Write, NotebookEdit, shell redirects) are checked against
//    Edit(path) rules only; Write(path) rules are never matched.
//  - A path outside the project needs a // (filesystem root) anchor; on Windows
//    the drive letter follows, as in //c/...
const assert = require('assert')
const fs = require('fs')
const path = require('path')

const SETTINGS = path.join(__dirname, '..', '..', '..', '.claude', 'settings.json')

describe('.claude/settings.json hard stops', function () {
  const deny = () => JSON.parse(fs.readFileSync(SETTINGS, 'utf8')).permissions.deny

  it('denies overriding a gate, editing state and merging, from Bash and PowerShell', () => {
    for (const tool of ['Bash', 'PowerShell']) {
      for (const pattern of ['*cli.js*--force*', '*state.json*', 'gh pr merge*', 'gh api *pulls/*/merge*']) {
        const rule = `${tool}(${pattern})`
        assert.ok(deny().includes(rule), rule)
      }
    }
  })

  it('denies file-tool writes to any upgrade state file, on Linux/macOS roots and Windows drives', () => {
    for (const rule of ['Edit(//**/work/*/state.json)', 'Edit(//c/**/work/*/state.json)', 'Edit(//d/**/work/*/state.json)']) {
      assert.ok(deny().includes(rule), rule)
    }
  })

  it('contains no Write(path) rules, which Claude Code would silently ignore', () => {
    assert.deepStrictEqual(deny().filter(r => r.startsWith('Write(')), [])
  })
})

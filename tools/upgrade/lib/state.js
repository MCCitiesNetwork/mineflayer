const fs = require('fs')
const path = require('path')
const { workspace } = require('./workspace')

// Gate results for one target version, in work/<version>/state.json.
// Only the CLI writes this file; Claude Code's permission rules deny agents
// any other way of editing it (see .claude/settings.json).
function stateFile (ver) {
  return path.join(workspace().work(ver), 'state.json')
}

function loadState (ver) {
  const file = stateFile(ver)
  if (!fs.existsSync(file)) return { version: ver, stages: {} }
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function saveState (ver, state) {
  const file = stateFile(ver)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file + '.tmp', JSON.stringify(state, null, 2) + '\n')
  fs.renameSync(file + '.tmp', file)
  return state
}

function update (ver, fn) {
  const state = loadState(ver)
  fn(state)
  return saveState(ver, state)
}

// Replaces any earlier entry for the stage, override included.
function recordStage (ver, name, ok, details) {
  return update(ver, s => { s.stages[name] = { ok, at: new Date().toISOString(), details } })
}

// A person accepted a stage that did not pass (confirmOverride first).
function recordOverride (ver, name, reason) {
  return update(ver, s => {
    const entry = s.stages[name] || { ok: false, at: null, details: {} }
    entry.override = { by: 'human', at: new Date().toISOString(), reason }
    s.stages[name] = entry
  })
}

function recordShas (ver, shas) {
  return update(ver, s => { s.shas = shas })
}

module.exports = { loadState, recordStage, recordOverride, recordShas, stateFile }

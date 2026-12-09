const readline = require('readline')
const { loadState } = require('./state')

class GateError extends Error {
  constructor (message) {
    super(message)
    this.name = 'GateError'
  }
}

const met = entry => !!entry && (entry.ok || !!entry.override)

// Throws naming the first stage that has not passed (and was not overridden).
// With force, returns the unmet stages for the caller to override instead.
function requireStages (ver, names, opts = {}) {
  const state = loadState(ver)
  const unmet = names.filter(n => !met(state.stages[n]))
  if (unmet.length && !opts.force) {
    const n = unmet[0]
    const why = state.stages[n] ? 'failed' : 'has not run'
    throw new GateError(`stage "${n}" ${why} for ${ver}; run it first (node tools/upgrade/cli.js ${n} ...)`)
  }
  return unmet
}

// A person, at an interactive terminal, types "override <stage>". Never
// satisfiable from an agent's shell, which has no TTY.
async function confirmOverride (stage, reason, { stdin = process.stdin, stdout = process.stdout } = {}) {
  if (!stdin.isTTY) throw new GateError('override needs an interactive terminal: a person has to run this command themselves')
  if (!reason || !reason.trim()) throw new GateError('override needs --reason "<why>"')
  const rl = readline.createInterface({ input: stdin, output: stdout, terminal: false })
  try {
    stdout.write(`Stage "${stage}" has not passed. Reason given: ${reason}\nType "override ${stage}" to accept it anyway: `)
    const line = await new Promise((resolve) => {
      rl.once('line', resolve)
      rl.once('close', () => resolve(''))
    })
    if (line.trim() !== `override ${stage}`) throw new GateError(`override of "${stage}" not confirmed`)
  } finally {
    rl.close()
  }
}

module.exports = { GateError, requireStages, confirmOverride }

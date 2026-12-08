#!/usr/bin/env node
// Minecraft version upgrade tooling for the bot stack. See docs/upgrading.md.
//
//   node tools/upgrade/cli.js <stage> --from <old> --to <new> [--force --reason <text>]
//
// Each stage records its result in $MC_UPGRADE_HOME/work/<new>/state.json and
// refuses to start until the stages it requires have passed. --force lets a
// person accept an unmet requirement: it asks for a typed confirmation on an
// interactive terminal, so an agent's shell can never use it.
const fs = require('fs')
const path = require('path')
const { workspace } = require('./lib/workspace')
const { loadState, recordStage, recordOverride } = require('./lib/state')
const { requireStages, confirmOverride, GateError } = require('./lib/gate')

const STAGE_DIR = path.join(__dirname, 'lib', 'stages')

function defaultStages () {
  const stages = {}
  for (const f of fs.readdirSync(STAGE_DIR).filter(f => f.endsWith('.js'))) {
    const s = require(path.join(STAGE_DIR, f))
    stages[s.name] = s
  }
  return stages
}

function parseArgs (argv) {
  const opts = { stage: argv[0] }
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--force') opts.force = true
    else if (['--from', '--to', '--reason'].includes(a)) opts[a.slice(2)] = argv[++i]
    else throw new Error(`unknown argument ${a}`)
  }
  return opts
}

function usage (stages) {
  return `usage: node tools/upgrade/cli.js <stage> --from <old version> --to <new version> [--force --reason "<why>"]\nstages: ${Object.keys(stages).join(', ')}\n`
}

async function main (argv, { stages = defaultStages(), stdin = process.stdin, out = process.stdout } = {}) {
  const log = s => out.write(s + '\n')
  let opts
  try {
    opts = parseArgs(argv)
  } catch (e) {
    out.write(e.message + '\n' + usage(stages))
    return 1
  }
  const stage = stages[opts.stage]
  if (!stage || !opts.from || !opts.to) {
    out.write(usage(stages))
    return 1
  }

  const ctx = { from: opts.from, to: opts.to, ws: workspace(), state: loadState(opts.to), log }
  try {
    const requires = typeof stage.requires === 'function' ? await stage.requires(ctx) : (stage.requires || [])
    const unmet = requireStages(opts.to, requires, { force: opts.force })
    for (const name of unmet) {
      await confirmOverride(name, opts.reason, { stdin, stdout: out })
      recordOverride(opts.to, name, opts.reason)
      log(`override of "${name}" recorded`)
    }
  } catch (e) {
    if (!(e instanceof GateError)) throw e
    log(`refused: ${e.message}`)
    return 1
  }

  ctx.state = loadState(opts.to)
  let result
  try {
    result = await stage.run(ctx)
  } catch (e) {
    result = { ok: false, details: { error: e.stack || e.message } }
    log(`${stage.name} failed: ${e.message}`)
  }
  if (stage.record !== false) recordStage(opts.to, stage.name, result.ok, result.details)
  log(`${stage.name}: ${result.ok ? 'ok' : 'FAILED'}`)
  if (!result.ok) {
    const d = result.details || {}
    if (d.error && !d.error.includes('\n    at ')) log(`  ${d.error}`) // a thrown error was printed above
    const problems = Array.isArray(d.problems) ? d.problems : []
    for (const p of problems.slice(0, 20)) log(`  ${p}`)
    if (problems.length > 20) log(`  ... ${problems.length - 20} more (see status)`)
  }
  return result.ok ? 0 : 1
}

module.exports = { main }

if (require.main === module) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code }, e => {
    console.error(e)
    process.exitCode = 1
  })
}

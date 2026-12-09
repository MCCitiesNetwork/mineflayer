const { spawn } = require('child_process')

// Runs cmd with an argument array (never through a shell). Resolves with the
// captured output; rejects on a non-zero exit with .code, .stdout and .stderr.
// opts.stdio 'inherit' streams output to the terminal instead of capturing it.
function run (cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const inherit = opts.stdio === 'inherit'
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: opts.env,
      stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    })
    const out = []
    const err = []
    if (!inherit) {
      child.stdout.on('data', d => out.push(d))
      child.stderr.on('data', d => err.push(d))
    }
    child.on('error', e => {
      e.stderr = e.stderr || ''
      reject(e)
    })
    child.on('close', (code, signal) => {
      const stdout = Buffer.concat(out).toString()
      const stderr = Buffer.concat(err).toString()
      if (code === 0) return resolve({ stdout, stderr })
      const e = new Error(`${cmd} ${args.join(' ')} exited with ${code ?? signal}${stderr ? ':\n' + stderr.trim() : ''}`)
      e.code = code
      e.signal = signal
      e.stdout = stdout
      e.stderr = stderr
      reject(e)
    })
  })
}

// npm's own CLI script, run with this node: npm is a .cmd on Windows, which
// cannot be spawned without a shell.
function npmCli () {
  const fs = require('fs')
  const path = require('path')
  const bin = path.dirname(process.execPath)
  const candidates = [
    process.env.npm_execpath,
    path.join(bin, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(bin, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
  ].filter(p => p && /npm-cli\.js$/.test(p))
  const found = candidates.find(p => fs.existsSync(p))
  if (!found) throw new Error(`npm-cli.js not found next to ${process.execPath}`)
  return found
}

function npm (args, opts) {
  return run(process.execPath, [npmCli(), ...args], opts)
}

module.exports = { run, npm }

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

module.exports = { run }

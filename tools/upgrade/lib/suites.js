// The test suites verify runs, in order, against the workspace clones.
// Tools run as `node <bin>` from each repo's own node_modules: npm's .cmd
// shims would need a shell on Windows.
const path = require('path')
const { npm } = require('./proc')
const { ensureToolsDeps } = require('./entity-metadata')
const fs = require('fs')
const { execFileSync } = require('child_process')

function mochaCounts (stdout = '') {
  const n = re => { const m = re.exec(stdout); return m ? Number(m[1]) : 0 }
  return { passing: n(/(\d+) passing/), failing: n(/(\d+) failing/), pending: n(/(\d+) pending/) }
}

const mocha = dir => path.join(dir, 'node_modules', 'mocha', 'bin', 'mocha.js')
const standard = dir => path.join(dir, 'node_modules', 'standard', 'bin', 'cmd.cjs')

// The environment with the version's JDK first on the path, for the suites that start a server.
function javaEnv (jdk, base = process.env) {
  const env = { ...base, JAVA_HOME: jdk.home }
  const key = Object.keys(env).find(k => k.toLowerCase() === 'path') || 'PATH'
  env[key] = path.join(jdk.home, 'bin') + path.delimiter + (env[key] || '')
  return env
}

function SUITES (ctx, jdk) {
  const { data, protocol, chunk } = ctx.ws.repos
  const mf = ctx.ws.mineflayer
  const toolsJs = path.join(data, 'minecraft-data', 'tools', 'js')
  const node = process.execPath
  // mocha's -g is a regular expression: escape the dots
  const grepFor = v => ['-g', `${v.replace(/\./g, '\\.')}v`]
  const grep = grepFor(ctx.to)
  // suites that start a real server: retried, as mineflayer's CI does, for start-up races under load
  const serverRun = [...RETRIES, ...grep]
  // the versions mineflayer tests, read from the checkout under test
  const { testedVersions } = require(path.join(mf, 'lib', 'version.js'))
  const env = javaEnv(jdk)
  return [
    { name: 'data: build protocol.json', cwd: toolsJs, cmd: node, args: ['compileProtocol.js'], serial: true },
    { name: 'data: tools/js tests', cwd: toolsJs, cmd: node, args: [mocha(toolsJs), '--exit', '--reporter', 'spec'], counts: mochaCounts },
    { name: 'node-minecraft-data: generate', cwd: data, cmd: node, args: [path.join('bin', 'generate_data.js')], serial: true },
    { name: 'node-minecraft-data: mocha', cwd: data, cmd: node, args: [mocha(data), '--exit'], counts: mochaCounts },
    { name: 'protocol: standard', cwd: protocol, cmd: node, args: [standard(protocol)] },
    { name: `protocol: tests ${ctx.to}`, cwd: protocol, cmd: node, args: [mocha(protocol), '--recursive', '--reporter', 'spec', '--exit', ...serverRun], env, counts: mochaCounts },
    { name: 'chunk: tests', cwd: chunk, cmd: node, args: [mocha(chunk), '--reporter', 'spec', '--exit'], counts: mochaCounts },
    { name: 'mineflayer: standard', cwd: mf, cmd: node, args: [standard(mf)] },
    // one process per version, as CI does: they run in parallel
    ...testedVersions.map(v => ({ name: `mineflayer: internal tests ${v}`, cwd: mf, cmd: node, args: [mocha(mf), '--reporter', 'spec', '--exit', 'test/internalTest.js', ...grepFor(v)], counts: mochaCounts })),
    { name: `mineflayer: external tests ${ctx.to}`, cwd: mf, cmd: node, args: [mocha(mf), '--reporter', './test/common/durationsReporter.js', '--exit', ...serverRun], env, counts: mochaCounts }
  ]
}

const RETRIES = ['--retries', '3']

const INSTALL = ['install', '--no-save', '--no-audit', '--no-fund']

// Written into each placed copy: the clone and commit it was copied from.
const STAMP = '.mc-upgrade-source'

const gitHead = dir => execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()

// Copies a clone over node_modules/<name>, leaving out its node_modules and .git and keeping
// the installed copy's own node_modules (dependencies npm nested there).
function copyClone (src, dest) {
  fs.mkdirSync(dest, { recursive: true })
  for (const entry of fs.readdirSync(dest)) {
    if (entry !== 'node_modules') fs.rmSync(path.join(dest, entry), { recursive: true, force: true })
  }
  // entry by entry, so a repo can be copied into its own node_modules (a "file:." self-dependency)
  const skip = /(^|[\\/])(node_modules|\.git)([\\/]|$)/
  for (const entry of fs.readdirSync(src)) {
    if (entry === 'node_modules' || entry === '.git') continue
    fs.cpSync(path.join(src, entry), path.join(dest, entry), { recursive: true, filter: s => !skip.test(path.relative(src, s)) })
  }
}

// npm's install does not leave the clone's current commit in place reliably:
// minecraft-protocol's "file:." self-dependency re-requests its github: minecraft-data spec
// and npm REPLACEs the clone with it, and npm keeps an earlier copy of a folder dependency
// whose version has not changed. Copies the clone over unless the copy is stamped with the
// clone's HEAD (verify runs on clean trees, so HEAD names the content); returns whether it did.
function placeClone (src, consumer, name, { head = gitHead } = {}) {
  const dest = path.join(consumer, 'node_modules', name)
  const stamp = `${path.resolve(src)}@${head(src)}`
  const stampFile = path.join(dest, STAMP)
  if (fs.existsSync(stampFile) && fs.readFileSync(stampFile, 'utf8') === stamp) return false
  copyClone(src, dest)
  fs.writeFileSync(stampFile, stamp)
  return true
}

// Installs the workspace clones (copies, not links: --install-links) into
// mineflayer, minecraft-protocol and prismarine-chunk, without touching
// package.json or the lock file, so the suites test the local work rather than
// what is on GitHub or npm. chunk has no direct minecraft-data dependency: its
// tests reach it through prismarine-registry, which takes the top-level copy.
async function linkLocal (ctx, { npm: npmRun = npm, exists = fs.existsSync, toolsDeps = ensureToolsDeps, place = placeClone } = {}) {
  const { data, protocol, chunk } = ctx.ws.repos
  for (const dir of [data, chunk]) {
    if (!exists(path.join(dir, 'node_modules'))) await npmRun(INSTALL, { cwd: dir })
  }
  await toolsDeps(path.join(data, 'minecraft-data', 'tools', 'js'))
  await npmRun([...INSTALL, '--install-links', data, protocol, chunk], { cwd: ctx.ws.mineflayer })
  await npmRun([...INSTALL, '--install-links', data], { cwd: protocol })
  await npmRun([...INSTALL, '--install-links', data], { cwd: chunk })
  const placements = [
    [data, ctx.ws.mineflayer, 'minecraft-data'],
    [protocol, ctx.ws.mineflayer, 'minecraft-protocol'],
    [chunk, ctx.ws.mineflayer, 'prismarine-chunk'],
    [data, protocol, 'minecraft-data'],
    [data, chunk, 'minecraft-data'],
    // their own tests (and mineflayer's examples) require themselves through a "file:." self-dependency
    [protocol, protocol, 'minecraft-protocol'],
    [chunk, chunk, 'prismarine-chunk'],
    [ctx.ws.mineflayer, ctx.ws.mineflayer, 'mineflayer']
  ]
  for (const [src, consumer, name] of placements) {
    if (place(src, consumer, name)) ctx.log?.(`copied the ${name} clone into ${path.basename(consumer)}: npm had left another copy`)
  }
}

module.exports = { SUITES, linkLocal, placeClone, mochaCounts, javaEnv }

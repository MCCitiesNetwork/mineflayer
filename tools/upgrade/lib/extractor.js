const fs = require('fs')
const net = require('net')
const path = require('path')
const { run } = require('./proc')
const { download } = require('./download')

const SRC = path.join(__dirname, '..', 'extractor', 'src')

// Needed to compile the vendored sources but not shipped by Mojang.
const COMPILE_ONLY = [
  { name: 'org.jetbrains:annotations:26.1.0', url: 'https://repo1.maven.org/maven2/org/jetbrains/annotations/26.1.0/annotations-26.1.0.jar', sha1: 'c1e9226d7ca6661020c58c94397da0cc3673d5e4' }
]

async function compileOnlyJars (cacheDir) {
  const jars = []
  for (const lib of COMPILE_ONLY) {
    jars.push(await download(lib.url, path.join(cacheDir, 'maven', path.basename(lib.url)), lib.sha1))
  }
  return jars
}

function javaFiles (dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name)
    return e.isDirectory() ? javaFiles(p) : e.name.endsWith('.java') ? [p] : []
  })
}

// A java @argfile: one quoted argument per line, forward slashes (backslash escapes inside quotes).
function writeArgFile (file, args) {
  fs.writeFileSync(file, args.map(a => '"' + a.replace(/\\/g, '/').replace(/"/g, '\\"') + '"').join('\n') + '\n')
  return '@' + file
}

// Compiles the vendored generator sources and the launcher into outDir.
async function buildExtractor ({ jdk, classpath, outDir }) {
  outDir = path.resolve(outDir)
  classpath = classpath.map(p => path.resolve(p))
  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(outDir, { recursive: true })
  const argFile = writeArgFile(path.join(outDir, '..', 'javac.args'), [
    '-encoding', 'UTF-8', '-nowarn', '-proc:none',
    '-d', outDir,
    '-cp', classpath.join(path.delimiter),
    ...javaFiles(SRC)
  ])
  try {
    await run(jdk.javac, [argFile])
  } catch (e) {
    const err = new Error(`javac failed compiling the extractor:\n${(e.stdout || '') + (e.stderr || '')}`)
    err.javacOutput = (e.stdout || '') + (e.stderr || '')
    throw err
  }
  return outDir
}

function freePort () {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

// Runs the launcher in a fresh runDir; resolves with the .json files written to outDir.
// The JVM's output goes to runDir/extractor.log.
async function runExtractor ({ jdk, classpath, classesDir, runDir, outDir }) {
  // java runs with cwd = runDir, so every path it is given must be absolute
  ;[classesDir, runDir, outDir] = [classesDir, runDir, outDir].map(p => path.resolve(p))
  classpath = classpath.map(p => path.resolve(p))
  fs.rmSync(runDir, { recursive: true, force: true })
  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(runDir, { recursive: true })
  const argFile = writeArgFile(path.join(runDir, 'java.args'), [
    '-Djava.awt.headless=true',
    '--add-opens', 'java.base/java.lang=ALL-UNNAMED',
    '-cp', [classesDir, ...classpath].join(path.delimiter),
    'mcn.extractor.Launcher', outDir, String(await freePort())
  ])
  const logFile = path.join(runDir, 'extractor.log')
  try {
    const { stdout, stderr } = await run(jdk.java, [argFile], { cwd: runDir })
    fs.writeFileSync(logFile, stdout + stderr)
  } catch (e) {
    fs.writeFileSync(logFile, (e.stdout || '') + (e.stderr || ''))
    const tail = ((e.stdout || '') + (e.stderr || '')).split('\n').filter(l => /\[extractor\]|Exception|Error|at dev\.u9g|at mcn\./.test(l)).slice(-40).join('\n')
    throw new Error(`extractor failed (exit ${e.code}); full log: ${logFile}\n${tail}`)
  }
  return fs.readdirSync(outDir).filter(f => f.endsWith('.json')).sort()
}

module.exports = { buildExtractor, runExtractor, compileOnlyJars, COMPILE_ONLY }

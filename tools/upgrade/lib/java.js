const fs = require('fs')
const os = require('os')
const path = require('path')

const EXE = process.platform === 'win32' ? '.exe' : ''

function defaultRoots (major) {
  return [
    `C:/Program Files/*/jdk-${major}*`,
    `/usr/lib/jvm/*${major}*`,
    path.join(os.homedir(), '.sdkman', 'candidates', 'java', `${major}*`)
  ]
}

// Expands a path pattern whose segments may contain '*' (one segment each).
function expand (pattern) {
  const parts = path.resolve(pattern).split(/[\\/]+/)
  let found = [parts[0] + path.sep]
  for (const part of parts.slice(1)) {
    if (!part) continue
    if (!part.includes('*')) {
      found = found.map(p => path.join(p, part)).filter(p => fs.existsSync(p))
      continue
    }
    const re = new RegExp('^' + part.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', 'i')
    found = found.flatMap(p => {
      try {
        return fs.readdirSync(p).filter(n => re.test(n)).sort().map(n => path.join(p, n))
      } catch { return [] }
    })
  }
  return found
}

// Major version from a JDK's release file: "25.0.2" -> 25, "1.8.0_452" -> 8.
function jdkMajor (home) {
  let text
  try { text = fs.readFileSync(path.join(home, 'release'), 'utf8') } catch { return null }
  const m = /^JAVA_VERSION="([^"]+)"/m.exec(text)
  if (!m) return null
  const parts = m[1].split(/[._]/).map(Number)
  return parts[0] === 1 ? parts[1] : parts[0]
}

function describe (home) {
  const bin = t => path.join(home, 'bin', t + EXE)
  return { home, java: bin('java'), javac: bin('javac'), javap: bin('javap'), jar: bin('jar') }
}

function isJdk (home, major) {
  return jdkMajor(home) === major && fs.existsSync(path.join(home, 'bin', 'javac' + EXE))
}

// Finds a JDK (not a JRE: javac must exist) of the given major version.
function findJdk (major, roots = defaultRoots(major), env = process.env) {
  if (env.JAVA_HOME && isJdk(env.JAVA_HOME, major)) return describe(env.JAVA_HOME)
  for (const root of roots) {
    for (const home of expand(root).reverse()) {
      if (isJdk(home, major)) return describe(home)
    }
  }
  throw new Error(`JDK ${major} not found (looked in JAVA_HOME and ${roots.join(', ')}). Install a JDK ${major} or set JAVA_HOME to one.`)
}

module.exports = { findJdk, jdkMajor }

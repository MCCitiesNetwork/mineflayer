const fs = require('fs')
const path = require('path')
const { run } = require('./proc')
const { download } = require('./download')
const { writeArgFile } = require('./argfile')

const VINEFLOWER = {
  url: 'https://repo1.maven.org/maven2/org/vineflower/vineflower/1.12.0/vineflower-1.12.0.jar',
  sha1: '85570609a0a5941a7d2918b6260b209de810f66f'
}

// One declaration per line: minecraft-data's extractPcEntityMetadata reads
// "public class X extends Y" from a single line, and Vineflower wraps lines
// longer than 160 characters by default.
const OPTIONS = ['-dgs=1', '--folder', '--skip-extra-files=true', '-only=net/minecraft/', '--preferred-line-length=100000', '-log=WARN']

const DECLARATION = /^\s*(?:(?:public|protected|private|abstract|final|static|sealed|non-sealed|strictfp)\s+)*(?:class|interface|enum|record|@interface)\s/

// Vineflower puts long implements/extends lists on separate lines whatever the
// preferred line length; the entity metadata extractor needs each type
// declaration on one line, so join everything up to its opening brace.
function joinDeclarationLines (source) {
  const lines = source.split('\n')
  const out = []
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]
    if (DECLARATION.test(line) && !line.includes('{') && !line.includes(';')) {
      while (i + 1 < lines.length && !line.includes('{')) line += ' ' + lines[++i].trim()
    }
    out.push(line)
  }
  return out.join('\n')
}

function normalizeTree (dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) normalizeTree(p)
    else if (e.name.endsWith('.java')) {
      const src = fs.readFileSync(p, 'utf8')
      const joined = joinDeclarationLines(src)
      if (joined !== src) fs.writeFileSync(p, joined)
    }
  }
}

// Decompiles the net/minecraft classes of jar into outDir with Vineflower,
// libraries given as external references for better type resolution.
async function decompile (jdk, jar, outDir, { cacheDir, libraries = [] }) {
  const vineflower = await download(VINEFLOWER.url, path.join(cacheDir, 'vineflower-1.12.0.jar'), VINEFLOWER.sha1)
  const tmp = outDir + '.tmp'
  fs.rmSync(tmp, { recursive: true, force: true })
  fs.mkdirSync(tmp, { recursive: true })
  const argFile = writeArgFile(path.join(path.dirname(outDir), 'vineflower.args'), [
    '-jar', vineflower,
    ...OPTIONS,
    ...libraries.map(l => '-e=' + path.resolve(l)),
    path.resolve(jar), tmp
  ])
  await run(jdk.java, [argFile])
  normalizeTree(tmp)
  fs.rmSync(outDir, { recursive: true, force: true })
  fs.renameSync(tmp, outDir)
}

module.exports = { decompile, joinDeclarationLines, VINEFLOWER, OPTIONS: [...OPTIONS, 'joined-declarations'] }

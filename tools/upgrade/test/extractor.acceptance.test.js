/* eslint-env mocha */
// Needs network, a JDK 25 and ~10 minutes: runs only with MC_UPGRADE_ACCEPTANCE=1.
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const { run } = require('../lib/proc')
const { workspace } = require('../lib/workspace')
const { findJdk } = require('../lib/java')
const { fetchClient } = require('../lib/client')
const { buildExtractor, runExtractor, compileOnlyJars } = require('../lib/extractor')
const { compareDataDirs, GENERATED_FILES, NONDETERMINISTIC } = require('../lib/compare-data')

// Files where our output may differ from upstream's, each explained in tools/upgrade/extractor/README.md.
const KNOWN_26_3_DIFFS = []
const UPSTREAM_RUN = '43550989174'

const describeAcceptance = process.env.MC_UPGRADE_ACCEPTANCE ? describe : describe.skip

describeAcceptance('extractor (acceptance)', function () {
  this.timeout(30 * 60 * 1000)
  const ws = workspace()
  const work = path.join(ws.work('26.3'), 'extractor-acceptance')

  async function upstreamDir () {
    const dir = path.join(ws.cache, 'upstream-generator', 'data-26.3')
    if (!fs.existsSync(path.join(dir, '26.3', 'blocks.json'))) {
      fs.rmSync(dir, { recursive: true, force: true })
      await run('gh', ['run', 'download', UPSTREAM_RUN, '-R', 'PrismarineJS/minecraft-data-generator', '-n', 'data-26.3', '-D', dir])
    }
    return path.join(dir, '26.3')
  }

  it('reproduces the upstream generator 26.3 artifacts', async function () {
    const jdk = findJdk(25)
    const client = await fetchClient('26.3', path.join(ws.work('26.3'), 'client'))
    const classpath = [client.jar, ...client.classpath]
    const classesDir = await buildExtractor({ jdk, classpath: [...classpath, ...await compileOnlyJars(ws.cache)], outDir: path.join(work, 'classes') })
    const outDir = path.join(work, 'out')
    const files = await runExtractor({ jdk, classpath, classesDir, runDir: path.join(work, 'run'), outDir })
    assert.deepStrictEqual(files, GENERATED_FILES.map(f => f + '.json').sort())
    const diffs = compareDataDirs(await upstreamDir(), outDir, { ignore: NONDETERMINISTIC })
    assert.deepStrictEqual(diffs.filter(d => !KNOWN_26_3_DIFFS.includes(d.file)), [])
  })
})

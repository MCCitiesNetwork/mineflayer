const fs = require('fs')
const path = require('path')
const mojang = require('../mojang')
const { findJdk } = require('../java')
const { fetchClient } = require('../client')
const { buildExtractor, runExtractor, compileOnlyJars } = require('../extractor')
const { GENERATED_FILES } = require('../compare-data')
const { writeWorklist } = require('../worklist')

// Builds the vendored generator sources (tools/upgrade/extractor) against the new
// client jar and runs them in a vanilla server, writing work/<to>/extracted/.
module.exports = {
  name: 'extract',
  requires: ['fetch'],
  async run (ctx) {
    const deps = { mojang, findJdk, fetchClient, buildExtractor, runExtractor, ...ctx.deps }
    const vj = await deps.mojang.getVersionJson(ctx.to)
    const jdk = deps.findJdk(vj.javaVersion.majorVersion)
    const work = ctx.ws.work(ctx.to)
    const worklist = path.join(work, 'worklist.md')
    const outDir = path.join(work, 'extracted')

    const client = await deps.fetchClient(ctx.to, path.join(work, 'client'), { versionJson: vj })
    const classpath = [client.jar, ...client.classpath]
    let classesDir
    try {
      ctx.log('compiling the extractor')
      classesDir = await deps.buildExtractor({ jdk, classpath: [...classpath, ...await compileOnlyJars(ctx.ws.cache)], outDir: path.join(work, 'extractor', 'classes') })
    } catch (e) {
      const log = path.join(work, 'extractor', 'javac.log')
      fs.mkdirSync(path.dirname(log), { recursive: true })
      fs.writeFileSync(log, e.javacOutput || e.message)
      writeWorklist(worklist, [{
        title: 'Extractor',
        note: `The vendored generator does not compile against the ${ctx.to} client. See tools/upgrade/extractor/README.md, "Porting".`,
        items: [{ text: `port the extractor sources (tools/upgrade/extractor/src) to ${ctx.to}`, ref: 'extractor/javac.log' }]
      }])
      return { ok: false, details: { error: 'the extractor does not compile; a worklist item was added', log } }
    }

    ctx.log('running the extractor in a vanilla server')
    const files = await deps.runExtractor({ jdk, classpath, classesDir, runDir: path.join(work, 'extractor', 'run'), outDir })
    const missing = GENERATED_FILES.filter(f => !files.includes(f + '.json'))
    writeWorklist(worklist, [{ title: 'Extractor', note: `The extractor compiled and ran for ${ctx.to}.`, items: [] }])
    return { ok: missing.length === 0, details: { outDir, files: files.length, missing } }
  }
}

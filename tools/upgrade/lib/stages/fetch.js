const fs = require('fs')
const path = require('path')
const { run } = require('../proc')
const { download } = require('../download')
const { findJdk } = require('../java')
const mojang = require('../mojang')
const { fetchClient } = require('../client')
const { decompile, VINEFLOWER, OPTIONS } = require('../decompile')

// A step whose output dir carries a marker with the sha1 of its input is
// skipped on re-runs; a changed input (or a half-finished run) redoes it.
async function once (dir, sha1, label, log, fn) {
  const marker = path.join(dir, '.source-sha1')
  if (fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === sha1) {
    log(`${label}: up to date`)
    return
  }
  log(`${label}...`)
  fs.rmSync(dir, { recursive: true, force: true })
  await fn()
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(marker, sha1)
}

// The server jar is a bundler: the real server jar sits at META-INF/versions/<ver>/.
async function unpackServerClasses (jdk, serverJar, work, classesDir) {
  const entries = (await run(jdk.jar, ['tf', serverJar])).stdout.split(/\r?\n/)
  const inner = entries.find(e => /^META-INF\/versions\/[^/]+\/[^/]+\.jar$/.test(e))
  if (!inner) throw new Error(`${serverJar} has no META-INF/versions/*/*.jar; not a bundler jar?`)
  const bundle = path.join(work, 'server', 'bundle')
  fs.rmSync(bundle, { recursive: true, force: true })
  fs.mkdirSync(bundle, { recursive: true })
  await run(jdk.jar, ['xf', serverJar, inner], { cwd: bundle })
  fs.mkdirSync(classesDir, { recursive: true })
  await run(jdk.jar, ['xf', path.join(bundle, inner)], { cwd: classesDir })
  fs.rmSync(bundle, { recursive: true, force: true })
}

// Vanilla's data generator reports: registries, blocks (state ids), packets, commands.
async function generateReports (jdk, serverJar, work, reportsDir) {
  const runDir = path.join(work, 'server', 'run')
  const gen = path.join(work, 'server', 'generated')
  fs.mkdirSync(runDir, { recursive: true })
  fs.rmSync(gen, { recursive: true, force: true })
  await run(jdk.java, ['-DbundlerMainClass=net.minecraft.data.Main', '-jar', serverJar, '--reports', '--output', gen], { cwd: runDir })
  fs.renameSync(path.join(gen, 'reports'), reportsDir)
  fs.rmSync(gen, { recursive: true, force: true })
}

module.exports = {
  name: 'fetch',
  requires: ['doctor'],
  async run (ctx) {
    const deps = { mojang, findJdk, ...ctx.deps }
    const manifest = await deps.mojang.getManifest()
    const details = {}
    for (const ver of [ctx.from, ctx.to]) {
      const vj = await deps.mojang.getVersionJson(ver, { manifest })
      const jdk = deps.findJdk(vj.javaVersion.majorVersion)
      const work = ctx.ws.work(ver)
      const server = vj.downloads.server
      ctx.log(`${ver}: server jar`)
      const serverJar = await download(server.url, path.join(work, 'server.jar'), server.sha1)
      const classesDir = path.join(work, 'server', 'classes')
      const reportsDir = path.join(work, 'reports')
      await once(classesDir, server.sha1, `${ver}: server classes`, ctx.log, () => unpackServerClasses(jdk, serverJar, work, classesDir))
      await once(reportsDir, server.sha1, `${ver}: vanilla reports`, ctx.log, () => generateReports(jdk, serverJar, work, reportsDir))
      details[ver] = { serverJar, serverSha1: server.sha1, classesDir, reportsDir }

      if (ver === ctx.to) {
        ctx.log(`${ver}: client jar and libraries`)
        const client = await fetchClient(ver, path.join(work, 'client'), { versionJson: vj })
        const srcDir = path.join(work, 'client-src', 'client')
        await once(srcDir, [vj.downloads.client.sha1, VINEFLOWER.sha1, ...OPTIONS].join(' '), `${ver}: decompiling the client (several minutes)`, ctx.log,
          () => decompile(jdk, client.jar, srcDir, { cacheDir: ctx.ws.cache, libraries: client.classpath }))
        Object.assign(details[ver], { clientJar: client.jar, libraries: client.classpath.length, clientSrc: srcDir })
      }
    }
    return { ok: true, details }
  }
}

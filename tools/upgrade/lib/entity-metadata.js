const fs = require('fs')
const os = require('os')
const path = require('path')
const { run, npm } = require('./proc')

async function ensureToolsDeps (toolsJsDir) {
  if (!fs.existsSync(path.join(toolsJsDir, 'node_modules', 'glob'))) {
    await npm(['install', '--no-audit', '--no-fund'], { cwd: toolsJsDir })
  }
}

// Runs minecraft-data's tools/js/extractPcEntityMetadata.js on decompiled client
// sources without writing anything. It looks for ./mcsrc-<version>/ in its working
// directory, so it runs in a temp dir where mcsrc-<version> is a junction to the
// folder holding clientSrcDir (which must be named "client"). The junction has to
// be mcsrc-<version> itself: glob's ** does not descend into linked directories.
// Resolves with { keys: {[entityName]: metadataKeys[]}, serializers: string[] }.
async function entityMetadataKeys ({ toolsJsDir, clientSrcDir, version }) {
  await ensureToolsDeps(toolsJsDir)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-upgrade-meta-'))
  if (path.basename(clientSrcDir) !== 'client') throw new Error(`clientSrcDir must be a folder named client: ${clientSrcDir}`)
  const link = path.join(tmp, `mcsrc-${version}`)
  fs.symlinkSync(path.dirname(path.resolve(clientSrcDir)), link, 'junction')
  const outFile = path.join(tmp, 'out.json')
  // Same key naming as the extractor's own updateMcDataEntitiesJSON.
  const script = `
    const [extractor, version, outFile] = process.argv.slice(1)
    const r = require(extractor).extractPcEntityMetadata(version, version, { write: false, cloneIfMissing: false })
    const keys = {}
    for (const [name, cls] of Object.entries(r.entityNameToClass)) {
      const reg = r.classNameToRegistryName[cls]
      keys[name] = (r.flat[reg] || []).map(e => e[0].replace('DATA_', '').replace('_ID', '').replace('ID_', '').toLowerCase())
    }
    require('fs').writeFileSync(outFile, JSON.stringify({ keys, serializers: r.serializers }))
  `
  try {
    await run(process.execPath, ['-e', script, path.join(toolsJsDir, 'extractPcEntityMetadata.js'), version, outFile], { cwd: tmp })
    return JSON.parse(fs.readFileSync(outFile, 'utf8'))
  } finally {
    fs.unlinkSync(link) // remove the junction itself before deleting tmp, never its target
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

module.exports = { entityMetadataKeys, ensureToolsDeps }

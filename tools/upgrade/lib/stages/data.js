const fs = require('fs')
const path = require('path')
const { run } = require('../proc')
const { git, changes, notWorkBranch } = require('../git')
const upstream = require('../upstream')
const { entityMetadataKeys } = require('../entity-metadata')
const { compareDataDirs, GENERATED_FILES, NONDETERMINISTIC } = require('../compare-data')
const { checkIds, checkEntityMetadata } = require('../check-ids')

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'))
// keep whatever final newline the file had
const writeJsonLike = (file, value, original) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + (original.endsWith('\n') ? '\n' : ''))

// The stage writes under minecraft-data/data, and incrementVersion.js adds a
// version the README does not list yet to it; commit just those.
async function commitData (repo, message) {
  if (!(await changes(repo)).length) return null
  await git(repo, 'add', '--all', '--', 'minecraft-data/data', 'minecraft-data/README.md')
  await git(repo, 'commit', '-q', '-m', message)
  return (await git(repo, 'rev-parse', 'HEAD')).trim()
}

// incrementVersion.js writes the new protocolVersions.json entry without dataVersion or usesNetty.
// Version comparisons go through dataVersion, so without it every version compares as at least
// the new one and every "<new>..latest" feature is on for all of them. Fills both in from the
// jar's version.json (world_version), in the order the other release entries have. Returns
// whether the file changed.
function completeProtocolVersion (mcData, version, jarVersion) {
  const file = path.join(mcData, 'data', 'pc', 'common', 'protocolVersions.json')
  const text = fs.readFileSync(file, 'utf8')
  const list = JSON.parse(text)
  const i = list.findIndex(e => e.minecraftVersion === version)
  if (i < 0) throw new Error(`protocolVersions.json has no entry for ${version}`)
  const e = list[i]
  if (e.dataVersion === jarVersion.world_version && e.usesNetty === true) return false
  if (!Number.isInteger(jarVersion.world_version)) throw new Error(`the jar's version.json has no world_version for ${version}`)
  const { minecraftVersion, version: protocol, dataVersion, usesNetty, ...rest } = e
  list[i] = { minecraftVersion, version: protocol, dataVersion: jarVersion.world_version, usesNetty: true, ...rest }
  writeJsonLike(file, list, text)
  return true
}

const depsOf = ctx => ({ upstream, entityMetadataKeys, ...ctx.deps })

// Puts the new version's registry data into node-minecraft-data the way
// upstream's helper-bot (.github/helper-bot/handleMcpcGeneratedArtifacts.js)
// does, then checks it against the vanilla server's reports.
module.exports = {
  name: 'data',
  commitData,
  completeProtocolVersion,
  async requires (ctx) {
    return (await depsOf(ctx).upstream.findUpstreamArtifact(ctx.to)) ? ['fetch'] : ['fetch', 'extract']
  },
  async run (ctx) {
    const deps = depsOf(ctx)
    const repo = ctx.ws.repos.data
    const mcData = path.join(repo, 'minecraft-data')
    const work = ctx.ws.work(ctx.to)
    const details = {}

    const dirty = await changes(repo)
    if (dirty.length) return { ok: false, details: { error: `${repo} has uncommitted changes; commit or stash them first`, dirty } }
    const branchProblem = await notWorkBranch(repo)
    if (branchProblem) return { ok: false, details: { error: `${repo} ${branchProblem}; run doctor, which checks out pc${ctx.to}-fixes` } }

    ctx.log('looking for the upstream generator artifact')
    const upstreamDir = await deps.upstream.downloadUpstream(ctx.to, path.join(ctx.ws.cache, 'upstream-generator'))
    const extracted = path.join(work, 'extracted')
    const hasLocal = GENERATED_FILES.every(f => fs.existsSync(path.join(extracted, f + '.json')))
    if (!upstreamDir && !hasLocal) return { ok: false, details: { error: `no upstream artifact for ${ctx.to} and no extract output; run extract` } }
    const source = upstreamDir || extracted
    details.source = upstreamDir ? `upstream (${upstreamDir})` : `local (${extracted})`
    if (upstreamDir && hasLocal) details.upstreamVsLocal = compareDataDirs(upstreamDir, extracted, { ignore: NONDETERMINISTIC })

    const dataPathsFile = path.join(mcData, 'data', 'dataPaths.json')
    const original = fs.readFileSync(dataPathsFile, 'utf8')
    const jarVersion = readJson(path.join(work, 'server', 'classes', 'version.json'))
    if (!JSON.parse(original).pc[ctx.to]) {
      const protocol = jarVersion.protocol_version
      ctx.log(`scaffolding pc ${ctx.to} (protocol ${protocol})`)
      await run(process.execPath, [path.join('tools', 'js', 'incrementVersion.js'), 'pc', ctx.to, String(protocol)], { cwd: mcData })
      // incrementVersion.js drops the file's final newline; keep the file as it was
      writeJsonLike(dataPathsFile, readJson(dataPathsFile), original)
      completeProtocolVersion(mcData, ctx.to, jarVersion)
      details.scaffold = await commitData(repo, `pc ${ctx.to}: scaffold (tools/js/incrementVersion.js pc ${ctx.to} ${protocol})`)
    } else if (completeProtocolVersion(mcData, ctx.to, jarVersion)) {
      details.dataVersion = await commitData(repo, `pc ${ctx.to}: dataVersion ${jarVersion.world_version} in protocolVersions.json (the jar's world_version)`)
    }

    ctx.log(`copying the ${GENERATED_FILES.length} data files`)
    const dest = path.join(mcData, 'data', 'pc', ctx.to)
    fs.mkdirSync(dest, { recursive: true })
    const dataPathsText = fs.readFileSync(dataPathsFile, 'utf8')
    const dataPaths = JSON.parse(dataPathsText)
    for (const f of GENERATED_FILES) {
      fs.copyFileSync(path.join(source, f + '.json'), path.join(dest, f + '.json'))
      dataPaths.pc[ctx.to][f] = 'pc/' + ctx.to
    }
    writeJsonLike(dataPathsFile, dataPaths, dataPathsText)

    // minecraft-data's enchantments schema has neither field (the 26.3 round removed them too)
    const enchFile = path.join(dest, 'enchantments.json')
    const enchText = fs.readFileSync(enchFile, 'utf8')
    const enchantments = JSON.parse(enchText)
    for (const e of enchantments) { delete e.supportedItems; delete e.rarity }
    writeJsonLike(enchFile, enchantments, enchText)

    // Same result as extractPcEntityMetadata's write mode for entities.json, without
    // its other write (protocol.json) and without cloning extracted_minecraft_data.
    ctx.log('entity metadata keys from the decompiled client')
    const { keys } = await deps.entityMetadataKeys({ toolsJsDir: path.join(mcData, 'tools', 'js'), clientSrcDir: path.join(work, 'client-src', 'client'), version: ctx.to })
    const entFile = path.join(dest, 'entities.json')
    const entText = fs.readFileSync(entFile, 'utf8')
    const entities = JSON.parse(entText)
    for (const e of entities) e.metadataKeys = keys[e.name] || []
    writeJsonLike(entFile, entities, entText)

    ctx.log('checking ids and block states against the reports')
    details.problems = [...checkIds(dest, path.join(work, 'reports')), ...checkEntityMetadata(entities)]
    const check = details.problems.length
      ? `The id check against the ${ctx.to} server's data reports found ${details.problems.length} problems:\n${details.problems.slice(0, 20).join('\n')}`
      : `Checked against the ${ctx.to} server's data reports: block, item, entity_type, particle and\nsound ids match registries.json, and every block's state range and default state match blocks.json.`
    details.commit = await commitData(repo, `pc ${ctx.to}: registry data from ${upstreamDir ? 'minecraft-data-generator' : 'the local extractor'}\n\n${check}`)
    return { ok: details.problems.length === 0, details }
  }
}

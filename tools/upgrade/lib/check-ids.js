// Checks generated registry data against the vanilla server's own reports:
// ids of blocks, items, entities, particles and sounds against registries.json,
// and every block's state range and default state against blocks.json.
// Returns a list of problems, empty when everything matches.
const fs = require('fs')
const path = require('path')

const REGISTRIES = { blocks: 'minecraft:block', items: 'minecraft:item', entities: 'minecraft:entity_type', particles: 'minecraft:particle_type', sounds: 'minecraft:sound_event' }

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const bare = name => name.replace(/^minecraft:/, '')

function checkIds (dataDir, reportsDir) {
  const problems = []
  const registries = readJson(path.join(reportsDir, 'registries.json'))
  for (const [file, registry] of Object.entries(REGISTRIES)) {
    const data = readJson(path.join(dataDir, file + '.json'))
    const want = new Map(Object.entries(registries[registry].entries).map(([name, e]) => [bare(name), e.protocol_id]))
    const have = new Map(data.map(e => [e.name, e.id]))
    for (const [name, id] of have) {
      if (!want.has(name)) problems.push(`${file}: ${name} (id ${id}) is not in ${registry}`)
      else if (want.get(name) !== id) problems.push(`${file}: ${name} has id ${id}, ${registry} has ${want.get(name)}`)
    }
    for (const name of want.keys()) if (!have.has(name)) problems.push(`${file}: ${name} from ${registry} is missing`)
  }

  const reportBlocks = readJson(path.join(reportsDir, 'blocks.json'))
  for (const block of readJson(path.join(dataDir, 'blocks.json'))) {
    const report = reportBlocks['minecraft:' + block.name]
    if (!report) continue // already reported as missing from the registry
    const ids = report.states.map(s => s.id)
    const min = Math.min(...ids)
    const max = Math.max(...ids)
    const def = (report.states.find(s => s.default) || {}).id
    if (block.minStateId !== min || block.maxStateId !== max) problems.push(`blocks: ${block.name} has states ${block.minStateId}..${block.maxStateId}, the report has ${min}..${max}`)
    if (block.defaultState !== def) problems.push(`blocks: ${block.name} has default state ${block.defaultState}, the report has ${def}`)
  }
  return problems
}

// Every entity inherits Entity's synched data, so an entity without metadata keys
// means minecraft-data's extractor did not understand the new sources (it fails
// quietly, as it did for 26.3 before tools/js was taught the new entity types).
function checkEntityMetadata (entities) {
  const empty = entities.filter(e => !e.metadataKeys || !e.metadataKeys.length).map(e => e.name)
  if (!empty.length) return []
  return [`entities: no metadata keys for ${empty.length} entities (${empty.join(', ')}); port minecraft-data/tools/js/extractPcEntityMetadata.js to the new sources`]
}

module.exports = { checkIds, checkEntityMetadata }

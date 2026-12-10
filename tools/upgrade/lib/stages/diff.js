const fs = require('fs')
const path = require('path')
const mojang = require('../mojang')
const { findJdk } = require('../java')
const { packetOrder, compareIds } = require('../diff/ids')
const { diffCodecs } = require('../diff/codecs')
const { compareEnum, registryIds, ENUMS } = require('../diff/registries')
const { writeWorklist, BEHAVIOUR_CHECKS } = require('../worklist')

const hex = i => '0x' + i.toString(16).padStart(2, '0')

function packetItems (ids, reportRef) {
  const items = []
  for (const a of ids.added) items.push({ text: `${a.section}: new packet ${a.name} at ${hex(a.index)}; add its type and # MC comment to proto.yml` })
  for (const r of ids.removed) items.push({ text: `${r.section}: packet ${r.data} (${r.name}) is gone from the jar; remove it from proto.yml` })
  for (const s of ids.stale) items.push({ text: `${s.section}: ${s.data} has # MC: ${s.comment}, the jar has ${s.jar} at that place: renamed or replaced. Compare its codec with the row's layout, then fix the layout and the comment` })
  const sections = [...new Set([...ids.added, ...ids.removed, ...ids.moved].map(m => m.section))]
  for (const s of sections) {
    const n = ids.mismatched.filter(m => m.section === s).length
    if (n) items.push({ text: `${s}: ${n} rows of the packet table differ from the jar's order; renumber after adding/removing packets`, ref: reportRef })
  }
  return items
}

function registryItems (results) {
  const items = []
  for (const { registry, r } of results) {
    if (r.missing.length) items.push({ text: `${registry}: add ${r.missing.length} entries to proto.yml: ${r.missing.join(', ')}` })
    if (r.extra.length) items.push({ text: `${registry}: remove ${r.extra.length} entries gone from the registry: ${r.extra.join(', ')}` })
    if (r.reordered) items.push({ text: `${registry}: existing entries are in a different order; follow the registry's protocol ids` })
  }
  return items
}

module.exports = {
  name: 'diff',
  requires: ['fetch'],
  async run (ctx) {
    const deps = { mojang, findJdk, ...ctx.deps }
    const vj = await deps.mojang.getVersionJson(ctx.to)
    const javap = deps.findJdk(vj.javaVersion.majorVersion).javap
    const work = ctx.ws.work(ctx.to)
    const classes = ver => path.join(ctx.ws.work(ver), 'server', 'classes')
    const protoYml = fs.readFileSync(path.join(ctx.ws.repos.data, 'minecraft-data', 'data', 'pc', 'latest', 'proto.yml'), 'utf8')

    ctx.log('packet ids')
    const ids = compareIds(await packetOrder(classes(ctx.to), javap), protoYml)
    const idsReport = path.join(work, 'ids-report.json')
    fs.writeFileSync(idsReport, JSON.stringify(ids, null, 2))

    ctx.log('codecs (javap on every STREAM_CODEC class and chunk wire class of both jars)')
    const codecDir = path.join(work, 'codec-diff')
    const codecs = await diffCodecs(classes(ctx.from), classes(ctx.to), javap, codecDir)

    ctx.log('registry enums')
    const report = JSON.parse(fs.readFileSync(path.join(work, 'reports', 'registries.json'), 'utf8'))
    const enums = ENUMS.map(e => ({ registry: e.registry, r: compareEnum(protoYml, e.anchor, registryIds(report, e.registry), e) }))

    const rel = p => path.relative(work, p).replace(/\\/g, '/')
    const clientSrc = path.join(work, 'client-src', 'client')
    writeWorklist(path.join(work, 'worklist.md'), [
      { title: 'Packets', note: `Packet registration order in the ${ctx.to} jar against proto.yml (data/pc/latest). Full report: ids-report.json.`, items: packetItems(ids, rel(idsReport)) },
      {
        title: 'Codecs',
        note: `Network codecs whose bytecode changed between ${ctx.from} and ${ctx.to} (${codecs.changed.length} changed, ${codecs.added.length} added, ${codecs.removed.length} removed). Compare <class>.old.txt with .new.txt; fix proto.yml where the wire format changed.`,
        items: [
          ...codecs.changed.map(c => ({ text: `codec changed: ${c}`, ref: `codec-diff/${c}.new.txt` })),
          ...codecs.added.map(c => ({ text: `new codec class: ${c}` })),
          ...codecs.removed.map(c => ({ text: `codec class removed: ${c}` }))
        ]
      },
      { title: 'Registries', note: 'Registry-backed enums in proto.yml against reports/registries.json.', items: registryItems(enums) },
      {
        title: 'Behaviour',
        note: `Read these in the decompiled ${ctx.to} client and check mineflayer still does what vanilla does.`,
        items: BEHAVIOUR_CHECKS.map(c => ({ text: `${c.what}${c.member ? ` (${c.member})` : ''}`, ref: rel(path.join(clientSrc, c.file)) }))
      }
    ], { title: `Upgrade worklist ${ctx.from} -> ${ctx.to}` })

    return {
      ok: true,
      details: {
        packets: { added: ids.added.length, removed: ids.removed.length, mismatched: ids.mismatched.length },
        codecs: { changed: codecs.changed.length, added: codecs.added.length, removed: codecs.removed.length },
        registries: Object.fromEntries(enums.map(e => [e.registry, { missing: e.r.missing.length, extra: e.r.extra.length, reordered: e.r.reordered }])),
        worklist: path.join(work, 'worklist.md')
      }
    }
  }
}

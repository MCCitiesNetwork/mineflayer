// Registry-backed enums in proto.yml (lists written as "- name" lines under a
// header) compared with the vanilla registries report.

// Registry entries in protocol id order, from reports/registries.json.
function registryIds (report, registry) {
  const entries = report[registry] && report[registry].entries
  if (!entries) throw new Error(`registry ${registry} not in the registries report`)
  return Object.entries(entries).sort((a, b) => a[1].protocol_id - b[1].protocol_id).map(e => e[0])
}

// The "- name" lines directly after the (unique) anchor text.
function enumAfter (protoYmlText, anchor) {
  const text = protoYmlText.replace(/\r\n/g, '\n')
  const at = text.indexOf(anchor)
  if (at < 0 || text.indexOf(anchor, at + 1) >= 0) throw new Error(`anchor not found exactly once in proto.yml: ${JSON.stringify(anchor)}`)
  const names = []
  for (const line of text.slice(at + anchor.length).split('\n')) {
    const m = /^\s+- (\S+)/.exec(line)
    if (!m) break
    names.push(m[1])
  }
  return names
}

// missing: registry entries proto.yml lacks; extra: proto.yml entries the
// registry no longer has; reordered: the shared entries are in another order.
function compareEnum (protoYmlText, anchor, ids, { strip, renames = {} } = {}) {
  const proto = enumAfter(protoYmlText, anchor)
  const reg = ids.map(n => strip ? n.replace(strip, '') : n).map(n => renames[n] ?? n)
  const inProto = new Set(proto)
  const inReg = new Set(reg)
  const sharedReg = reg.filter(n => inProto.has(n))
  const sharedProto = proto.filter(n => inReg.has(n))
  return {
    missing: reg.filter(n => !inProto.has(n)),
    extra: proto.filter(n => !inReg.has(n)),
    reordered: sharedReg.join() !== sharedProto.join()
  }
}

// The enums checked on every upgrade. renames map registry names to the names
// proto.yml has always used.
const ENUMS = [
  {
    registry: 'minecraft:data_component_type',
    anchor: '   SlotComponentType: varint =>\n',
    strip: /^minecraft:/
  },
  {
    registry: 'minecraft:particle_type',
    anchor: '      # See client/net/minecraft/core/particles/ParticleTypes.java\n      type: varint =>\n',
    strip: /^minecraft:/,
    renames: { trial_spawner_detection: 'trial_spawner_detected_player', trial_spawner_detection_ominous: 'trial_spawner_detected_player_ominous' }
  },
  {
    registry: 'minecraft:command_argument_type',
    anchor: '            parser: varint =>\n',
    renames: { 'minecraft:team_color': 'minecraft:color', 'minecraft:nbt_compound_tag': 'minecraft:nbt' }
  }
]

module.exports = { registryIds, enumAfter, compareEnum, ENUMS }

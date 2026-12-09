// History (tools/upgrade/history/26.3): a one-off from the 26.3 round, kept as a worked example; not part of the tooling.
// One-off: add the 26.3 packets to minecraft-data's pc latest/proto.yml at the positions
// the 26.3 server jar registers them (see cmp-ids.js). usage: node patch-26.3-ids.js <proto.yml>
const fs = require('fs')
const file = process.argv[2]
let src = fs.readFileSync(file, 'utf8')
if (src.includes('\r\n')) throw new Error('expected LF line endings')

function section (name) {
  const start = src.indexOf(`\n^${name}:\n`)
  if (start < 0) throw new Error('no section ' + name)
  const next = src.indexOf('\n^', start + 1)
  return { start, end: next < 0 ? src.length : next }
}
// the packet id table at the end of a section
function table (name) {
  const s = section(name)
  const marker = '\n   packet:\n      name: varint =>\n'
  const i = src.indexOf(marker, s.start)
  if (i < 0 || i > s.end) throw new Error('no packet table in ' + name)
  return { start: i, end: s.end }
}
// replace exactly one occurrence of `a` inside section `name` (or only its packet table)
function inSection (name, a, b, scope = section) {
  const { start, end } = scope(name)
  const body = src.slice(start, end)
  const i = body.indexOf(a)
  if (i < 0 || body.indexOf(a, i + 1) >= 0) throw new Error(`${name}: expected exactly one match for ${JSON.stringify(a)}`)
  src = src.slice(0, start) + body.slice(0, i) + b + body.slice(i + a.length) + src.slice(end)
}
const after = (name, line, added) => inSection(name, line + '\n', line + '\n' + added + '\n', table)

// --- shared type for the common post_effects packet (configuration and play)
inSection('types',
  '   packet_common_clear_dialog:\n      # empty\n',
  '   packet_common_clear_dialog:\n      # empty\n' +
  '   # MC: ClientboundPostEffectsPacket\n' +
  '   packet_common_post_effects:\n' +
  '      postEffects: string[]varint\n')

// --- configuration, clientbound: post_effects after add_resource_pack
after('configuration.toClient.types', '         - add_resource_pack', '         - post_effects')
after('configuration.toClient.types', '         if add_resource_pack: packet_common_add_resource_pack', '         if post_effects: packet_common_post_effects')

// --- play, clientbound
inSection('play.toClient.types', '   packet:\n      name: varint =>\n',
  '   # MC: ClientboundAddTransientBlockPacket\n' +
  '   packet_add_transient_block:\n' +
  '      location: position\n' +
  '      type: varint\n' +
  '   # MC: ClientboundSwingAnimationPacket\n' +
  '   packet_swing_animation:\n' +
  '      entityId: varint\n' +
  '      hand: varint =>\n' +
  '         - main_hand\n' +
  '         - off_hand\n' +
  '      animation:\n' +
  '         type: varint =>\n' +
  '            - none\n' +
  '            - whack\n' +
  '            - stab\n' +
  '         duration: varint\n' +
  '   packet:\n      name: varint =>\n')
after('play.toClient.types', '      - explosion', '      - add_transient_block')
after('play.toClient.types', '      - add_resource_pack', '      - post_effects')
after('play.toClient.types', '      - store_cookie', '      - swing_animation')
after('play.toClient.types', '         if explosion: packet_explosion', '         if add_transient_block: packet_add_transient_block')
after('play.toClient.types', '         if add_resource_pack: packet_common_add_resource_pack', '         if post_effects: packet_common_post_effects')
after('play.toClient.types', '         if store_cookie: packet_common_store_cookie', '         if swing_animation: packet_swing_animation')

// --- play, serverbound: punch replaces swing (arm_animation)
inSection('play.toServer.types',
  '   # MC: ServerboundSwingPacket\n   packet_arm_animation:\n      hand: varint =>\n         - main_hand\n         - off_hand\n',
  '   # MC: ServerboundPunchPacket\n   packet_punch:\n      # Empty\n')
inSection('play.toServer.types', '      - arm_animation\n', '', table)
inSection('play.toServer.types', '         if arm_animation: packet_arm_animation\n', '', table)
after('play.toServer.types', '      - pong', '      - punch')
after('play.toServer.types', '         if pong: packet_pong', '         if punch: packet_punch')

fs.writeFileSync(file, src)
console.log('patched')

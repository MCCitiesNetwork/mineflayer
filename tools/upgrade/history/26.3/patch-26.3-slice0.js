// History (tools/upgrade/history/26.3): a one-off from the 26.3 round, kept as a worked example; not part of the tooling.
// One-off: 26.3 structure changes found by the slice-0 codec audit (registries, entity movement,
// particles, explosion). usage: node patch-26.3-slice0.js <proto.yml> <toolsDir>
// toolsDir holds particle_type-26.3.txt and command_argument_type-26.3.txt (registry order from the
// 26.3 data reports).
const fs = require('fs')
const [file, tools] = process.argv.slice(2)
let s = fs.readFileSync(file, 'utf8')
if (s.includes('\r\n')) throw new Error('expected LF line endings')
function rep (a, b) {
  const i = s.indexOf(a)
  if (i < 0 || s.indexOf(a, i + 1) >= 0) throw new Error('need exactly one match: ' + a.slice(0, 80))
  s = s.slice(0, i) + b + s.slice(i + a.length)
}
// Rewrite an enum list (lines `<indent>- name [# comment]`) in the jar's registry order.
// Existing entries keep their line (name and comment); `renames` maps jar name -> our name.
function mergeEnum (headerAnchor, indent, jarFile, strip, renames = {}) {
  const h = s.indexOf(headerAnchor)
  if (h < 0 || s.indexOf(headerAnchor, h + 1) >= 0) throw new Error('header ' + headerAnchor)
  const start = h + headerAnchor.length
  let end = start
  const old = []
  while (s.slice(end).startsWith(indent + '- ')) {
    const nl = s.indexOf('\n', end)
    const line = s.slice(end, nl)
    old.push([line.slice(indent.length + 2).split(' #')[0].trim(), line])
    end = nl + 1
  }
  const jar = fs.readFileSync(`${tools}/${jarFile}`, 'utf8').trim().split('\n').map(n => n.replace(strip, '')).map(n => renames[n] ?? n)
  const byName = Object.fromEntries(old)
  const missing = old.map(o => o[0]).filter(n => !jar.includes(n))
  if (missing.length) throw new Error(`${jarFile}: not in jar: ${missing}`)
  if (jar.filter(n => n in byName).join() !== old.map(o => o[0]).join()) throw new Error(jarFile + ': existing entries reordered')
  s = s.slice(0, start) + jar.map(n => (byName[n] ?? `${indent}- ${n}`) + '\n').join('') + s.slice(end)
  return jar.filter(n => !(n in byName))
}
console.log('particles added:', mergeEnum('      # See client/net/minecraft/core/particles/ParticleTypes.java\n      type: varint =>\n', '         ', 'particle_type-26.3.txt', /^minecraft:/,
  { trial_spawner_detection: 'trial_spawner_detected_player', trial_spawner_detection_ominous: 'trial_spawner_detected_player_ominous' }).join(' '))
console.log('parsers added:', mergeEnum('            parser: varint =>\n', '            ', 'command_argument_type-26.3.txt', /^$/,
  { 'minecraft:team_color': 'minecraft:color', 'minecraft:nbt_compound_tag': 'minecraft:nbt' }).join(' '))

// particle data for the new geyser particles (GeyserParticleOptions, GeyserBaseParticleOptions)
rep(`         if block or block_marker or falling_dust or dust_pillar or block_crumble: varint
`, `         if block or block_marker or falling_dust or dust_pillar or block_crumble: varint
         if geyser or geyser_plume:
            waterBlocks: i32
         if geyser_base or geyser_poof:
            waterBlocks: i32
            burstImpulseBase: f32
`)
// the new argument parsers are singletons without properties
rep(`               if minecraft:dialog: void
`, `               if minecraft:dialog: void
               if minecraft:context_float_provider or minecraft:context_int_provider or minecraft:slot_source or minecraft:feature or minecraft:swing_animation: void
`)

// protodef cannot take an array count from a field, so the stepped case is one fixed-count case per
// step count (1..63; the 6-bit field cannot hold more).
const stepCases = Array.from({ length: 63 }, (_, i) => i + 1)
  .map(n => `         if ${n}:
            steps: ["array", { "count": ${n}, "type": "EntityMoveStep" }]
`).join('')
// Inlined in both packets: an anonymous field of a named container type is not merged into the packet,
// and keeping dX/dY/dZ at the top level keeps the linear case compatible with older versions.
const moveDeltaType = ''
const moveDelta = `      # VecDelta, behind a varint packing (stepCount << 1) | onGround. Modelled as one byte, which is
      # exact while stepCount < 64; the server sends at most one step per tick between updates.
      # With steps, each delta is relative to the previous step.
      flags: ["bitfield", [
         { "name": "varintContinuation", "size": 1, "signed": false },
         { "name": "stepCount", "size": 6, "signed": false },
         { "name": "onGround", "size": 1, "signed": false }
      ]]
      _: flags/stepCount ?
         if 0:
            dX: i16
            dY: i16
            dZ: i16
${stepCases}`
rep(`   packet_rel_entity_move:
      entityId: varint
      dX: i16
      dY: i16
      dZ: i16
      onGround: bool
`, `   packet_rel_entity_move:
      entityId: varint
${moveDelta}`)
rep(`   packet_entity_move_look:
      entityId: varint
      dX: i16
      dY: i16
      dZ: i16
      yaw: i8
      pitch: i8
      onGround: bool
`, `   packet_entity_move_look:
      entityId: varint
${moveDelta}      yaw: i8
      pitch: i8
`)
rep(`   packet_entity_look:
      entityId: varint
      yaw: i8
      pitch: i8
      onGround: bool
`, `   packet_entity_look:
      entityId: varint
      onGround: bool
      yaw: i8
      pitch: i8
`)
// ClientboundEntityPositionSyncPacket: PositionPath (linear Vec3, or stepped list) instead of position + velocity
rep(`   packet_sync_entity_position:
      entityId: varint
      x: f64
      y: f64
      z: f64
      dx: f64
      dy: f64
      dz: f64
      yaw: f32
      pitch: f32
      onGround: bool
`, `   packet_sync_entity_position:
      entityId: varint
      # PositionPath
      pathType: varint =>
         - linear
         - stepped
      _: pathType ?
         if linear:
            x: f64
            y: f64
            z: f64
         if stepped:
            steps: []varint
               x: f64
               y: f64
               z: f64
               tickOffset: varint
      yaw: f32
      pitch: f32
      onGround: bool
`)
rep(`      blockParticles: ExplosionParticleEntry[]varint
`, `      blockParticles: ExplosionParticleEntry[]varint
      playSound: bool
`)
rep(`   packet_world_particles:
      longDistance: bool
      alwaysShow: bool
      x: f64
      y: f64
      z: f64
      offsetX: f32
      offsetY: f32
      offsetZ: f32
      velocityOffset: f32
      amount: i32
      particle: Particle
`, `   packet_world_particles:
      particle: Particle
      longDistance: bool
      alwaysShow: bool
      x: f64
      y: f64
      z: f64
      offsetX: f32
      offsetY: f32
      offsetZ: f32
      velocityOffsetX: f32
      velocityOffsetY: f32
      velocityOffsetZ: f32
      amount: varint
      randomizationType: varint =>
         - default
         - alternative
         - alternative_with_speed
`)
// shared step type for the move packets (VecDelta.Stepped.DeltaStep: varint ticks, then 3 shorts)
rep(`   # MC: ClientboundMoveEntityPacket.Pos
`, `   EntityMoveStep:
      tickOffset: varint
      dX: i16
      dY: i16
      dZ: i16
${moveDeltaType}   # MC: ClientboundMoveEntityPacket.Pos
`)
fs.writeFileSync(file, s)
console.log('patched')

// History (tools/upgrade/history/26.3): a one-off from the 26.3 round, kept as a worked example; not part of the tooling.
// One-off: 26.3 structure changes found by the slice-1/2 codec audits and checked against the jar
// (login, spawn info, teams, advancements, teleport confirm, sign update, entity metadata, consume
// effects, path debug). usage: node patch-26.3-slice1.js <proto.yml>
const fs = require('fs')
const file = process.argv[2]
let s = fs.readFileSync(file, 'utf8')
if (s.includes('\r\n')) throw new Error('expected LF line endings')
function rep (a, b) {
  const i = s.indexOf(a)
  if (i < 0 || s.indexOf(a, i + 1) >= 0) throw new Error('need exactly one match: ' + a.slice(0, 80))
  s = s.slice(0, i) + b + s.slice(i + a.length)
}
// the teams flags block carries trailing spaces upstream; drop them so the anchor below matches
s = s.replace(/(flags: \["bitflags", \{)[ ]+\n(\s+"type": "u8",)[ ]+\n(\s+"flags": \["friendly_fire", "see_friendly_invisible"\])[ ]+\n/, '$1\n$2\n$3\n')
// login success: trailing session id (ClientboundLoginFinishedPacket)
rep(`   packet_success:
      uuid: UUID
      username: string
      properties: []varint
         name: string
         value: string
         signature?: string
`, `   packet_success:
      uuid: UUID
      username: string
      properties: []varint
         name: string
         value: string
         signature?: string
      sessionId: UUID
`)
// CommonPlayerSpawnInfo: GameType is an idMapper varint, previous one OPTIONAL_VAR_INT (0 = none, else id + 1)
rep(`      gamemode: i8 =>
         - survival
         - creative
         - adventure
         - spectator
      previousGamemode: u8
`, `      gamemode: varint =>
         - survival
         - creative
         - adventure
         - spectator
      # 0 = none, else gamemode id + 1
      previousGamemode: optvarint
`)
// ClientboundLoginPacket: onlineMode before enforcesSecureChat
rep(`      worldState: SpawnInfo
      enforcesSecureChat: bool
`, `      worldState: SpawnInfo
      onlineMode: bool
      enforcesSecureChat: bool
`)
// ClientboundSetPlayerTeamPacket$Parameters: name, prefix, suffix, visibility, collision, optional TeamColor, flags
rep(`         if add or change:
            name: anonymousNbt
            flags: ["bitflags", {
               "type": "u8",
               "flags": ["friendly_fire", "see_friendly_invisible"]
            }]
            nameTagVisibility: varint =>
               - always
               - never
               - hide_for_other_teams
               - hide_for_own_team
            collisionRule: varint =>
               - always
               - never
               - push_other_teams
               - push_own_team
            formatting: varint
            prefix: anonymousNbt
            suffix: anonymousNbt
`, `         if add or change:
            name: anonymousNbt
            prefix: anonymousNbt
            suffix: anonymousNbt
            nameTagVisibility: varint =>
               - always
               - never
               - hide_for_other_teams
               - hide_for_own_team
            collisionRule: varint =>
               - always
               - never
               - push_other_teams
               - push_own_team
            # TeamColor id (0 black .. 15 white); absent means no colour
            formatting?: varint
            flags: ["bitflags", {
               "type": "u8",
               "flags": ["friendly_fire", "see_friendly_invisible"]
            }]
`)
// advancements: x/y left DisplayInfo; PositionedAdvancement appends them after the whole advancement
rep(`               backgroundTexture: flags/has_background_texture ?
                  if 1: string
                  default: void
               xCord: f32
               yCord: f32
            requirements: []varint
               _: string[]varint
            sendsTelemtryData: bool
`, `               backgroundTexture: flags/has_background_texture ?
                  if 1: string
                  default: void
            requirements: []varint
               _: string[]varint
            sendsTelemtryData: bool
            xCord: f32
            yCord: f32
`)
// ServerboundAcceptTeleportationPacket: id plus the resolved position and rotation
rep(`   packet_teleport_confirm:
      teleportId: varint
`, `   packet_teleport_confirm:
      teleportId: varint
      x: f64
      y: f64
      z: f64
      yaw: f32
      pitch: f32
`)
// ServerboundSignUpdatePacket: 4 lines, then SignTextSlot (idMapper varint: 0 back, 1 front; byte-compatible with bool)
rep(`      location: position
      isFrontText: bool
      text1: string
      text2: string
      text3: string
      text4: string
`, `      location: position
      text1: string
      text2: string
      text3: string
      text4: string
      isFrontText: bool
`)
// EntityDataSerializers: DYE_COLOR registered after HUMANOID_ARM
rep(`      - humanoid_arm
      value: type ?
`, `      - humanoid_arm
      - dye_color
      value: type ?
`)
rep(`         if humanoid_arm: varint =>
            - left
            - right
`, `         if humanoid_arm: varint =>
            - left
            - right
         if dye_color: varint
`)
// TeleportRandomlyConsumeEffect: directionalParticles after diameter
rep(`         if teleport_randomly:
            diameter: f32
`, `         if teleport_randomly:
            diameter: f32
            directionalParticles: bool
`)
// PathType: BIG_MOBS_CLOSE_TO_DANGER (id 26) was missing
rep(`         - danger_trapdoor
      f: f32
`, `         - danger_trapdoor
         - big_mobs_close_to_danger
      f: f32
`)
fs.writeFileSync(file, s)
console.log('patched')

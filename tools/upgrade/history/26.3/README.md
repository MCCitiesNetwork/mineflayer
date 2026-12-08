# 26.3: what changed and where the fix landed

The 26.1 -> 26.3 round, done by hand before `tools/upgrade` existed. The scripts here are one-offs
from that round, kept unchanged (apart from a header line) as worked examples; they are not part
of the tooling and their paths refer to the round's own layout.

Repos: **data** = node-minecraft-data (proto.yml, features.json, registry data), **protocol** =
node-minecraft-protocol, **chunk** = prismarine-chunk, **mineflayer** = this repo.

| Change in 26.3 | Fix landed in |
|---|---|
| `BIT_SET` is a varint length and `BitSet.toByteArray()` (light masks, player_chat filter mask) | data (`u8[]varint`), chunk (byte-array light masks) |
| login: `onlineMode` bool before `enforcesSecureChat` | data |
| SpawnInfo: gamemode is a varint; previous gamemode is an optional varint (0 = none, else id + 1) | data |
| login success: trailing `sessionId` UUID | data; protocol (the mock server sends it) |
| teams: prefix/suffix move up, colour optional, flags last | data |
| advancements: x/y move from the display to after each advancement | data |
| teleport_confirm (serverbound): resolved x/y/z and yaw/pitch after the id | data (+ `teleportConfirmHasPosition` feature); mineflayer (sends them, no extra position_look) |
| update_sign (serverbound): the side follows the four lines | data |
| entity metadata: new `dye_color` serializer | data |
| teleport_randomly consume effect: directional particles | data |
| 122 data components in the 26.3 registry order (swing_animation, map_color removed; 13 added) | data |
| ArmorTrimMaterial: palette id and description | data |
| InstrumentData: `durabilityDamage` | data |
| pot_decorations: four optional item stacks | data |
| SlotDisplay tag: a holder set (IDSet) | data |
| 128 particles in registry order; geyser particles carry data | data |
| 62 command argument types in registry order | data |
| rel_entity_move / entity_move_look: onGround and step count packed in a varint, then one delta or stepped deltas (VecDelta) | data; mineflayer (applies steps); protocol (packet test sample) |
| entity_look: onGround before yaw and pitch | data |
| sync_entity_position: a PositionPath replaces position and velocity | data; mineflayer |
| explosion: trailing `playSound` | data |
| world_particles: particle first, per-axis max speed, varint count, randomization type | data; mineflayer (per-axis speed) |
| animate: swing ids removed, WAKE_UP 0, CRITICAL_HIT 1, MAGIC_CRITICAL_HIT 2 | data (`swingAnimationPacket` feature); mineflayer |
| punch (serverbound, empty) replaces arm_animation; swing_animation (clientbound) reports swings | data (new packets and ids); mineflayer |
| new packets: post_effects (configuration and play), add_transient_block; spectate_entity is now an optional entity id | data |
| the server kicks a second position packet within one tick (move-player-per-tick guard) | mineflayer (no position_look after teleport_confirm); mineflayer test (movement before a transfer) |
| player action enum: CHANGE_DESTROY_DIRECTION inserted at 1 | data (feature); mineflayer (digging, release use item) |
| the server swings after a successful use_item(_on) itself | mineflayer (placing and activating send no swing) |
| villagers reset special prices when trading starts | mineflayer (test expectations) |
| entity types read from a new file by the metadata extractor | data (`tools/js/extractPcEntityMetadata.js`) |

## Files

- `patch-26.3-ids.js`: added the new packets at the jar's positions in proto.yml.
- `patch-26.3-slice1.js`, `patch-26.3-slice3.js`, `patch-26.3-slice0.js`: the structure changes
  found by the codec audit, applied in that order to a clean proto.yml. slice0 includes the
  registry enum merge (`mergeEnum`) the `diff` stage now checks.
- `ids-26.3.txt`: the packet table of the 26.3 jar against proto.yml, row by row.
- `component-order-26.3.txt`, `particle_type-26.3.txt`, `command_argument_type-26.3.txt`: registry
  order from the 26.3 data reports, as the patch scripts read it.

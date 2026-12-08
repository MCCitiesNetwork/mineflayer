/* eslint-env mocha */
const assert = require('assert')
const { compareIds, parsePacketTables, orderFromJavap } = require('../lib/diff/ids')

const yml = `^types:
   varint: native
^status.toClient.types:
   # MC: ClientboundStatusResponsePacket
   packet_server_info:
      response: string
   # MC: ClientboundPongResponsePacket
   packet_ping:
      time: i64
   packet:
      name: varint =>
         0x00: server_info
         0x01: ping
      params: name ?
         if server_info: packet_server_info
         if ping: packet_ping
^play.toClient.types:
   # MC: ClientboundAddEntityPacket
   packet_spawn_entity:
      x: i32
   # MC: ClientboundMoveEntityPacket.Pos
   packet_rel_entity_move:
      x: i32
   packet_unmapped:
      x: i32
   packet:
      name: varint =>
      - bundle_delimiter
      - spawn_entity
      - rel_entity_move
      - unmapped
      params: name ?
         if bundle_delimiter: void
         if spawn_entity: packet_spawn_entity
         if rel_entity_move: packet_rel_entity_move
         if unmapped: packet_unmapped
`

describe('packet ids', function () {
  it('reads registration order as Mojang class names from javap output', () => {
    const javap = [
      '1: getstatic     #11   // Field net/minecraft/network/protocol/game/GamePacketTypes.CLIENTBOUND_BUNDLE:Lnet/minecraft/network/protocol/PacketType;',
      '13: invokespecial #22  // Method net/minecraft/network/protocol/game/ClientboundBundleDelimiterPacket."<init>":()V',
      '19: getstatic     #29  // Field net/minecraft/network/protocol/game/GamePacketTypes.CLIENTBOUND_ADD_ENTITY:Lnet/minecraft/network/protocol/PacketType;',
      '22: getstatic     #32  // Field net/minecraft/network/protocol/game/ClientboundAddEntityPacket.STREAM_CODEC:Lnet/minecraft/network/codec/StreamCodec;',
      '28: getstatic     #42  // Field net/minecraft/network/protocol/game/GamePacketTypes.SERVERBOUND_MOVE_PLAYER_POS:Lnet/minecraft/network/protocol/PacketType;',
      '31: getstatic     #45  // Field net/minecraft/network/protocol/game/ServerboundMovePlayerPacket$Pos.STREAM_CODEC:Lnet/minecraft/network/codec/StreamCodec;'
    ].join('\n')
    assert.deepStrictEqual(orderFromJavap(javap, 'play'), {
      'play.toClient': ['ClientboundBundleDelimiterPacket', 'ClientboundAddEntityPacket'],
      'play.toServer': ['ServerboundMovePlayerPacket.Pos']
    })
  })

  it('takes the STREAM_CODEC owner even when the class name does not end in Packet', () => {
    const javap = [
      '136: getstatic #115 // Field net/minecraft/network/protocol/configuration/ConfigurationPacketTypes.CLIENTBOUND_SELECT_KNOWN_PACKS:Lnet/minecraft/network/protocol/PacketType;',
      '139: getstatic #118 // Field net/minecraft/network/protocol/configuration/ClientboundSelectKnownPacks.STREAM_CODEC:Lnet/minecraft/network/codec/StreamCodec;',
      '142: invokevirtual #19 // Method net/minecraft/network/protocol/ProtocolInfoBuilder.addPacket:(Lnet/minecraft/network/protocol/PacketType;)V',
      '172: getstatic #139 // Field net/minecraft/network/protocol/common/CommonPacketTypes.CLIENTBOUND_SHOW_DIALOG:Lnet/minecraft/network/protocol/PacketType;',
      '175: getstatic #142 // Field net/minecraft/network/protocol/common/ClientboundShowDialogPacket.CONTEXT_FREE_STREAM_CODEC:Lnet/minecraft/network/codec/StreamCodec;'
    ].join('\n')
    assert.deepStrictEqual(orderFromJavap(javap, 'configuration')['configuration.toClient'], ['ClientboundSelectKnownPacks', 'ClientboundShowDialogPacket'])
  })

  it('matches # MC comments despite case typos, a missing Packet suffix or a phase suffix', () => {
    const y = yml.replace('# MC: ClientboundAddEntityPacket', '# MC: CLientboundAddEntity')
      .replace('# MC: ClientboundMoveEntityPacket.Pos', '# MC: ClientboundMoveEntityPacket.Pos')
      .replace('# MC: ClientboundPongResponsePacket', '# MC: ClientboundPongResponseConfigurationPacket')
    const order = { 'status.toClient': ['ClientboundStatusResponsePacket', 'ClientboundPongResponsePacket'], 'play.toClient': ['ClientboundBundlePacket', 'ClientboundAddEntityPacket', 'ClientboundMoveEntityPacket.Pos', 'ClientboundX'] }
    const r = compareIds(order, y)
    assert.deepStrictEqual([r.added, r.removed, r.moved], [[], [], []])
  })

  it('parses both table layouts and maps rows to # MC class names', () => {
    const t = parsePacketTables(yml)
    assert.deepStrictEqual(t['status.toClient'], ['ClientboundStatusResponsePacket', 'ClientboundPongResponsePacket'])
    assert.deepStrictEqual(t['play.toClient'], ['ClientboundBundlePacket', 'ClientboundAddEntityPacket', 'ClientboundMoveEntityPacket.Pos', null])
  })

  it('is clean when the jar registers the same packets in the same order', () => {
    const order = { 'status.toClient': ['ClientboundStatusResponsePacket', 'ClientboundPongResponsePacket'], 'play.toClient': ['ClientboundBundlePacket', 'ClientboundAddEntityPacket', 'ClientboundMoveEntityPacket.Pos', 'ClientboundX'] }
    const r = compareIds(order, yml)
    assert.deepStrictEqual(r.added, [])
    assert.deepStrictEqual(r.removed, [])
    assert.deepStrictEqual(r.moved, [])
    // the row without a # MC comment cannot be checked
    assert.deepStrictEqual(r.mismatched, [{ section: 'play.toClient', index: 3, jar: 'ClientboundX', data: 'unmapped (no # MC comment)' }])
  })

  it('treats the bundle delimiter class and the bundle packet as the same row', () => {
    const order = { 'status.toClient': ['ClientboundStatusResponsePacket', 'ClientboundPongResponsePacket'], 'play.toClient': ['ClientboundBundleDelimiterPacket', 'ClientboundAddEntityPacket', 'ClientboundMoveEntityPacket.Pos', 'ClientboundX'] }
    assert.deepStrictEqual(compareIds(order, yml).added, [])
  })

  it('reports a row whose # MC comment names a class the jar no longer has, at the same place, as a stale comment', () => {
    const y = yml.replace('# MC: ClientboundMoveEntityPacket.Pos', '# MC: ClientboundOldNamePacket')
    const order = { 'status.toClient': ['ClientboundStatusResponsePacket', 'ClientboundNewPacket', 'ClientboundPongResponsePacket'], 'play.toClient': ['ClientboundBundlePacket', 'ClientboundAddEntityPacket', 'ClientboundMoveEntityPacket.Pos', 'ClientboundX'] }
    const r = compareIds(order, y)
    assert.deepStrictEqual(r.stale, [{ section: 'play.toClient', data: 'rel_entity_move', comment: 'ClientboundOldNamePacket', jar: 'ClientboundMoveEntityPacket.Pos' }])
    assert.deepStrictEqual(r.added.map(a => a.name), ['ClientboundNewPacket'])
    assert.deepStrictEqual(r.removed, [])
  })

  it('reports an added packet, the rows it shifts and a removed packet', () => {
    const order = { 'status.toClient': ['ClientboundStatusResponsePacket', 'ClientboundNewPacket', 'ClientboundPongResponsePacket'], 'play.toClient': ['ClientboundBundlePacket', 'ClientboundMoveEntityPacket.Pos', 'ClientboundX'] }
    const r = compareIds(order, yml)
    assert.deepStrictEqual(r.added, [{ section: 'status.toClient', name: 'ClientboundNewPacket', index: 1 }])
    assert.deepStrictEqual(r.removed, [{ section: 'play.toClient', name: 'ClientboundAddEntityPacket', data: 'spawn_entity' }])
    assert.deepStrictEqual(r.moved.map(m => `${m.section} ${m.name} ${m.from}->${m.to}`), ['status.toClient ClientboundPongResponsePacket 1->2', 'play.toClient ClientboundMoveEntityPacket.Pos 2->1'])
  })
})

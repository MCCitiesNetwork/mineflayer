const fs = require('fs')
const path = require('path')

// Vanilla behaviour that tests alone misread in the 26.3 round. Every upgrade
// re-reads these in the decompiled client (work/<to>/client-src/client/<file>)
// and checks mineflayer still does what vanilla does.
const BEHAVIOUR_CHECKS = [
  { what: 'player action enum order (block_dig status values: abort, finish, release use item)', file: 'net/minecraft/network/protocol/game/ServerboundPlayerActionPacket.java' },
  { what: 'teleport handling: what the client sends after a position/teleport packet', file: 'net/minecraft/client/multiplayer/ClientPacketListener.java', member: 'handleMovePlayer' },
  { what: 'when the client swings (punch / swing packets) for attacks and digging', file: 'net/minecraft/client/Minecraft.java', member: 'startAttack, continueAttack' },
  { what: 'server-side movement validation (moves per tick, accepted teleports)', file: 'net/minecraft/server/network/ServerGamePacketListenerImpl.java', member: 'handleMovePlayer' },
  { what: 'server-side swings after use_item / use_item_on', file: 'net/minecraft/server/network/ServerGamePacketListenerImpl.java', member: 'handleUseItemOn, handleUseItem' },
  { what: 'login sequence and login success fields the client reads', file: 'net/minecraft/client/multiplayer/ClientHandshakePacketListenerImpl.java' },
  { what: 'villager trade prices when trading starts (special price reset)', file: 'net/minecraft/world/entity/npc/villager/Villager.java', member: 'startTrading, updateSpecialPrices' }
]

const BOX = /^\s*- \[([ xX])\] (.*)$/

function countOpen (file) {
  let open = 0
  let done = 0
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = BOX.exec(line)
    if (m) m[1] === ' ' ? open++ : done++
  }
  return { open, done }
}

const itemLine = item => item.text + (item.ref ? ` (${item.ref})` : '')

// Writes the worklist. Items already ticked in an existing file stay ticked,
// so re-running diff keeps the agent's progress.
function writeWorklist (file, sections, { title = 'Upgrade worklist' } = {}) {
  const done = new Set()
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = BOX.exec(line)
      if (m && m[1] !== ' ') done.add(m[2])
    }
  }
  const out = [`# ${title}`, '', 'Tick an item (`- [x]`) once it is handled or confirmed to need nothing. Re-running `diff` keeps ticks.', '']
  for (const s of sections) {
    out.push(`## ${s.title}`, '')
    if (s.note) out.push(s.note, '')
    if (!s.items.length) out.push('Nothing to do.', '')
    else {
      for (const item of s.items) out.push(`- [${done.has(itemLine(item)) ? 'x' : ' '}] ${itemLine(item)}`)
      out.push('')
    }
  }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, out.join('\n'))
}

module.exports = { BEHAVIOUR_CHECKS, countOpen, writeWorklist }

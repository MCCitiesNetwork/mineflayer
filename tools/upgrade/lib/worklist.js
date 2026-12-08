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

const INTRO = 'Tick an item (`- [x]`) once it is handled or confirmed to need nothing. Re-running a stage keeps ticks.'

// Splits an existing worklist into its title and its sections' raw lines.
function readSections (file) {
  const sections = []
  let title = null
  if (!fs.existsSync(file)) return { title, sections }
  let cur = null
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    let m
    if (!title && (m = /^# (.*)$/.exec(line))) title = m[1]
    else if ((m = /^## (.*)$/.exec(line))) sections.push(cur = { title: m[1], lines: [line] })
    else if (cur) cur.lines.push(line)
  }
  for (const s of sections) while (s.lines.length && s.lines[s.lines.length - 1] === '') s.lines.pop()
  return { title, sections }
}

// Writes the given sections into the worklist: a section already in the file is
// replaced where it stands, a new one is appended, and sections not given are
// kept as they are. Items already ticked stay ticked, so re-running a stage
// keeps the agent's progress.
function writeWorklist (file, sections, { title } = {}) {
  const existing = readSections(file)
  const done = new Set()
  for (const s of existing.sections) {
    for (const line of s.lines) {
      const m = BOX.exec(line)
      if (m && m[1] !== ' ') done.add(m[2])
    }
  }
  const render = s => {
    const lines = [`## ${s.title}`, '']
    if (s.note) lines.push(s.note, '')
    if (!s.items.length) lines.push('Nothing to do.')
    else for (const item of s.items) lines.push(`- [${done.has(itemLine(item)) ? 'x' : ' '}] ${itemLine(item)}`)
    return lines
  }
  const merged = existing.sections.map(s => s.lines)
  for (const s of sections) {
    const i = existing.sections.findIndex(e => e.title === s.title)
    if (i >= 0) merged[i] = render(s)
    else merged.push(render(s))
  }
  const out = [`# ${title || existing.title || 'Upgrade worklist'}`, '', INTRO, '']
  for (const lines of merged) out.push(...lines, '')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, out.join('\n'))
}

module.exports = { BEHAVIOUR_CHECKS, countOpen, writeWorklist }

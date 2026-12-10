// Which network codecs changed between two server jars? For every class that
// declares a STREAM_CODEC (packets and the shared types they use), compare the
// serialization-relevant bytecode: static initializer, methods taking a
// *ByteBuf, lambdas and fields. Ported from the 26.3 round's diff-codecs.js.
const fs = require('fs')
const path = require('path')
const { run } = require('../proc')

// Classes that decide the chunk wire format without a STREAM_CODEC: section and palette
// serialisation and the palette strategies (entries per axis, bits per palette kind). They are
// compared whole, not just their ByteBuf methods: 26.4 moved section biomes to one per block by
// changing Strategy alone, which the codec scan could not see.
const WIRE_CLASSES = [
  'net.minecraft.network.protocol.game.ClientboundLevelChunkPacketData',
  'net.minecraft.network.protocol.game.ClientboundLightUpdatePacketData',
  'net.minecraft.world.level.chunk.Configuration',
  'net.minecraft.world.level.chunk.GlobalPalette',
  'net.minecraft.world.level.chunk.HashMapPalette',
  'net.minecraft.world.level.chunk.LevelChunkSection',
  'net.minecraft.world.level.chunk.LinearPalette',
  'net.minecraft.world.level.chunk.PalettedContainer',
  'net.minecraft.world.level.chunk.PalettedContainerFactory',
  'net.minecraft.world.level.chunk.SingleValuePalette',
  'net.minecraft.world.level.chunk.Strategy'
]
// nested and anonymous classes too: Strategy's per-kind switches live in Strategy$1, $2, ...
const isWireClass = c => WIRE_CLASSES.some(w => c === w || c.startsWith(w + '$'))

function codecClasses (dir) {
  const found = []
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith('.class')) {
        const name = path.relative(dir, p).replace(/\\/g, '/').replace(/\.class$/, '').replace(/\//g, '.')
        if (isWireClass(name) || fs.readFileSync(p).includes('STREAM_CODEC')) found.push(name)
      }
    }
  }
  walk(path.join(dir, 'net'))
  return found.sort()
}

async function disassemble (dir, javap, classes) {
  const out = {}
  for (let i = 0; i < classes.length; i += 150) {
    const batch = classes.slice(i, i + 150)
    const { stdout } = await run(javap, ['-c', '-p', '-cp', dir, ...batch])
    Object.assign(out, splitJavap(stdout, batch))
  }
  return out
}

// javap prints "Compiled from ..." before each class it read from a class with a
// SourceFile attribute; the dumps are paired with the classes by position.
function splitJavap (stdout, batch) {
  const parts = stdout.replace(/\r\n/g, '\n').split(/^Compiled from .*$/m).slice(1)
  if (parts.length !== batch.length) throw new Error(`javap: ${batch.length} classes but ${parts.length} dumps (a class without "Compiled from"?); cannot pair them`)
  const out = {}
  parts.forEach((p, j) => { out[batch[j]] = p })
  return out
}

// The members that decide the wire format (every member, for a wire class), with
// constant-pool indexes, bytecode offsets, lambda numbering and synthetic class
// numbering normalised away.
function relevant (text, whole = false) {
  const members = text.split(/\n(?= {2}\S)/)
  const keep = members.filter(m => {
    if (whole) return true
    const head = m.split('\n')[0]
    return /static \{\};/.test(head) || /ByteBuf\b|FriendlyByteBuf|RegistryFriendlyByteBuf/.test(head.split('(')[1] || '') ||
      /lambda\$/.test(head) || / STREAM_CODEC;$/.test(head) || /^ {2}(private|public|protected)?\s*(final )?[\w.$<>[\], ]+ \w+;$/.test(head)
  })
  return keep.join('\n')
    .replace(/#\d+(,\s*\d+)?/g, '#')
    .replace(/^[ \t]*\d+: /gm, '')
    .replace(/lambda\$[\w$]+\$\d+/g, 'lambda')
    .replace(/\b(ifeq|ifne|if_icmp\w+|if\w*|goto|tableswitch|lookupswitch)[ \t]+\d+/g, '$1 L')
    .replace(/^[ \t]+\d+: \d+$/gm, '')
    .replace(/\$\d+\b/g, '$N')
    .split('\n').map(l => l.trimEnd()).filter(Boolean).join('\n')
}

async function diffCodecs (oldClasses, newClasses, javap, outDir) {
  const oldCls = codecClasses(oldClasses)
  const newCls = codecClasses(newClasses)
  const oldSet = new Set(oldCls)
  const newSet = new Set(newCls)
  const both = newCls.filter(c => oldSet.has(c))
  const oldDis = await disassemble(oldClasses, javap, both)
  const newDis = await disassemble(newClasses, javap, both)
  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(outDir, { recursive: true })
  const changed = []
  for (const c of both) {
    const a = relevant(oldDis[c] || '', isWireClass(c))
    const b = relevant(newDis[c] || '', isWireClass(c))
    if (a !== b) {
      changed.push(c)
      fs.writeFileSync(path.join(outDir, c + '.old.txt'), a)
      fs.writeFileSync(path.join(outDir, c + '.new.txt'), b)
    }
  }
  const added = newCls.filter(c => !oldSet.has(c))
  const removed = oldCls.filter(c => !newSet.has(c))
  fs.writeFileSync(path.join(outDir, 'REPORT.txt'), [
    `codec classes: old ${oldCls.length}, new ${newCls.length}`,
    `\n## added (${added.length})`, ...added,
    `\n## removed (${removed.length})`, ...removed,
    `\n## changed (${changed.length})`, ...changed
  ].join('\n') + '\n')
  return { added, removed, changed, oldCount: oldCls.length, newCount: newCls.length }
}

module.exports = { diffCodecs, relevant, splitJavap, codecClasses, isWireClass }

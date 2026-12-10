/* eslint-env mocha */
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { splitJavap, codecClasses, relevant, isWireClass } = require('../lib/diff/codecs')

describe('codecs', function () {
  it('pairs each class with its javap dump', () => {
    const out = 'Compiled from "A.java"\nclass A {}\r\nCompiled from "B.java"\nclass B {}\n'
    assert.deepStrictEqual(Object.keys(splitJavap(out, ['A', 'B'])), ['A', 'B'])
    assert.match(splitJavap(out, ['A', 'B']).B, /class B/)
  })

  // a class without a SourceFile attribute has no "Compiled from" line: pairing by
  // position would put every later dump under the wrong class name
  it('throws rather than misattribute when the dumps and classes do not line up', () => {
    const out = 'Compiled from "A.java"\nclass A {}\nclass B {}\nCompiled from "C.java"\nclass C {}\n'
    assert.throws(() => splitJavap(out, ['A', 'B', 'C']), /3 classes.*2 dumps/)
  })

  // 26.4 moved section biomes to one per block in Strategy alone: no STREAM_CODEC, no ByteBuf method
  it('scans the chunk wire classes, nested ones included, as well as the STREAM_CODEC ones', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-upgrade-codecs-'))
    const put = (name, text) => {
      const file = path.join(dir, ...name.split('.')) + '.class'
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, text)
    }
    put('net.minecraft.world.level.chunk.Strategy', 'plain')
    put('net.minecraft.world.level.chunk.Strategy$3', 'plain')
    put('net.minecraft.world.level.chunk.StrategyHelper', 'plain')
    put('net.minecraft.network.protocol.game.SomePacket', '..STREAM_CODEC..')
    put('net.minecraft.network.protocol.game.NotAPacket', 'plain')
    assert.deepStrictEqual(codecClasses(dir), [
      'net.minecraft.network.protocol.game.SomePacket',
      'net.minecraft.world.level.chunk.Strategy',
      'net.minecraft.world.level.chunk.Strategy$3'
    ])
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('compares every member of a wire class, only the wire members of a codec class', () => {
    const dump = v => `class S {\n  public int countPerAxis();\n    Code:\n       0: iconst_${v}\n       1: ireturn\n}`
    assert.strictEqual(relevant(dump(2)), relevant(dump(4)), 'a codec class ignores a method without a ByteBuf')
    assert.notStrictEqual(relevant(dump(2), true), relevant(dump(4), true), 'a wire class does not')
    assert.ok(isWireClass('net.minecraft.world.level.chunk.PalettedContainer$Data'))
    assert.ok(!isWireClass('net.minecraft.world.level.chunk.PalettedContainerRO'))
  })
})

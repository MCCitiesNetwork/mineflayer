/* eslint-env mocha */
const assert = require('assert')
const { splitJavap } = require('../lib/diff/codecs')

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
})

/* eslint-env mocha */
const assert = require('assert')
const { joinDeclarationLines } = require('../lib/decompile')

describe('joinDeclarationLines', function () {
  it('joins a wrapped class declaration onto one line', () => {
    const src = 'package a;\n\npublic abstract class Entity\n   implements Nameable,\n   EntityAccess,\n   TypedInstance<EntityType<?>> {\n   private int x;\n}\n'
    assert.strictEqual(joinDeclarationLines(src),
      'package a;\n\npublic abstract class Entity implements Nameable, EntityAccess, TypedInstance<EntityType<?>> {\n   private int x;\n}\n')
  })

  it('joins nested and other kinds of type declarations', () => {
    const src = '   public static enum Kind\n      implements A,\n      B {\n   record R(int a)\n      implements C {\n'
    assert.strictEqual(joinDeclarationLines(src), '   public static enum Kind implements A, B {\n   record R(int a) implements C {\n')
  })

  it('leaves one-line declarations, comments and code alone', () => {
    const src = 'public class Boat extends AbstractBoat {\n   // this class is fine\n   int y = 1;\n   Object o = new Object() {\n   };\n}\n'
    assert.strictEqual(joinDeclarationLines(src), src)
  })
})

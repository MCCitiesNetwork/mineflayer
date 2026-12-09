const fs = require('fs')
const path = require('path')

const GENERATED_FILES = ['attributes', 'biomes', 'blockCollisionShapes', 'blocks', 'effects', 'enchantments', 'entities', 'foods', 'instruments', 'items', 'language', 'materials', 'particles', 'recipes', 'sounds', 'tints']

// Paths whose values are sampled at random by the generator, so they differ
// between any two runs (upstream's included): block drops roll the block's loot
// table once with the world's random source.
const NONDETERMINISTIC = [{ file: 'blocks.json', path: /^\[\d+\]\.drops$/ }]

const show = v => v === undefined ? 'undefined' : JSON.stringify(v)
const join = (at, key) => at ? `${at}.${key}` : key

// First path at which a and b differ, as "path: a != b", or null when equal.
// skip(path) returns true for paths to leave out of the comparison.
function firstDifference (a, b, at = '', skip = () => false) {
  if (at && skip(at)) return null
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${join(at, 'length')}: ${a.length} != ${b.length}`
    for (let i = 0; i < a.length; i++) {
      const d = firstDifference(a[i], b[i], `${at}[${i}]`, skip)
      if (d) return d
    }
    return null
  }
  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
  if (isObj(a) && isObj(b)) {
    const keys = [...Object.keys(a), ...Object.keys(b).filter(k => !(k in a))]
    for (const k of keys) {
      const d = firstDifference(a[k], b[k], join(at, k), skip)
      if (d) return d
    }
    return null
  }
  return Object.is(a, b) ? null : `${at}: ${show(a)} != ${show(b)}`
}

function jsonFiles (dir) {
  return fs.readdirSync(dir).filter(f => f.endsWith('.json'))
}

// Compares the .json files of two directories as parsed JSON.
// opts.ignore: [{ file, path: RegExp }] paths left out of the comparison.
function compareDataDirs (expectedDir, actualDir, opts = {}) {
  const ignore = opts.ignore || []
  const expected = jsonFiles(expectedDir)
  const actual = new Set(jsonFiles(actualDir))
  const all = [...new Set([...expected, ...actual])].sort()
  const out = []
  for (const file of all) {
    if (!actual.has(file)) { out.push({ file, kind: 'missing' }); continue }
    if (!expected.includes(file)) { out.push({ file, kind: 'extra' }); continue }
    const read = dir => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
    const rules = ignore.filter(r => r.file === file)
    const detail = firstDifference(read(expectedDir), read(actualDir), '', p => rules.some(r => r.path.test(p)))
    if (detail) out.push({ file, kind: 'different', detail })
  }
  return out
}

module.exports = { compareDataDirs, firstDifference, GENERATED_FILES, NONDETERMINISTIC }

const MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'

class UnknownVersionError extends Error {
  constructor (id, nearby) {
    super(`Minecraft version ${id} is not in Mojang's version manifest. Closest ids: ${nearby.join(', ')}`)
    this.name = 'UnknownVersionError'
    this.id = id
    this.nearby = nearby
  }
}

async function getJson (url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`)
  return res.json()
}

function getManifest () {
  return getJson(MANIFEST_URL)
}

function editDistance (a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = cur
    }
  }
  return row[b.length]
}

// opts.manifest skips the network fetch of the manifest (tests, repeated calls).
async function getVersionJson (id, opts = {}) {
  const manifest = opts.manifest || await getManifest()
  const entry = manifest.versions.find(v => v.id === id)
  if (!entry) {
    const nearby = manifest.versions
      .map((v, order) => ({ id: v.id, d: editDistance(id, v.id), order }))
      .sort((a, b) => a.d - b.d || a.order - b.order)
      .slice(0, 5)
      .map(v => v.id)
    throw new UnknownVersionError(id, nearby)
  }
  return getJson(entry.url)
}

module.exports = { MANIFEST_URL, UnknownVersionError, getManifest, getVersionJson }

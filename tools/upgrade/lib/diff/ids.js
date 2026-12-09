// Packet ids: the order a server jar registers packets in, per phase and
// direction, against the packet tables in minecraft-data's proto.yml. Both
// sides are compared as Mojang class names: proto.yml ties its rows to classes
// with "# MC: <Class>" comments (inner classes as Outer.Inner).
const { run } = require('../proc')

const PROTOCOLS = { status: 'status.StatusProtocols', login: 'login.LoginProtocols', configuration: 'configuration.ConfigurationProtocols', play: 'game.GameProtocols' }

// # MC comments are hand-written: case typos (CLientbound...), a missing Packet
// suffix, or the phase appended (ShowDialogConfigurationPacket for the
// configuration package's ClientboundShowDialogPacket). Compare on a key that
// ignores all three. The bundle row is registered with
// withBundlePacket(type, ClientboundBundleDelimiterPacket::new).
const canonical = cls => {
  const key = cls.toLowerCase().replace(/^(clientbound|serverbound)/, '').replace(/packet$/, '').replace(/(configuration|game)$/, '')
  return key === 'bundledelimiter' ? 'bundle' : key
}

// In a *Protocols class every packet type field read is followed by its packet
// class: the owner of its STREAM_CODEC (or of the constructor for the bundle).
// Not every packet class name ends in Packet (ClientboundSelectKnownPacks).
function orderFromJavap (text, phase) {
  const order = { [`${phase}.toClient`]: [], [`${phase}.toServer`]: [] }
  let pending = null
  const push = cls => {
    const list = order[`${phase}.${pending.dir}`]
    if (!list.includes(cls)) list.push(cls)
    pending = null
  }
  for (const m of text.matchAll(/\/\/ (?:Field|Method|InterfaceMethod) ([\w/$]+)\.("<init>"|[\w$]+):/g)) {
    const owner = m[1].split('/').pop()
    let t
    if ((t = /PacketTypes$/.test(owner) && /^(CLIENTBOUND|SERVERBOUND)_(\w+)$/.exec(m[2]))) {
      if (pending) push('?' + pending.field) // no class found for the previous type
      pending = { dir: t[1] === 'CLIENTBOUND' ? 'toClient' : 'toServer', field: m[2] }
    } else if (pending && (/STREAM_CODEC$/.test(m[2]) || (m[2] === '"<init>"' && /^net\/minecraft\/network\/protocol\//.test(m[1])))) {
      push(owner.replace(/\$/g, '.'))
    }
  }
  if (pending) push('?' + pending.field)
  return order
}

async function packetOrder (classesDir, javap) {
  const order = {}
  for (const [phase, cls] of Object.entries(PROTOCOLS)) {
    const { stdout } = await run(javap, ['-c', '-p', '-cp', classesDir, 'net.minecraft.network.protocol.' + cls])
    Object.assign(order, orderFromJavap(stdout, phase))
  }
  return order
}

// {section: [{data: name in proto.yml, mc: Mojang class from # MC, or null}]}
function parseRows (protoYmlText) {
  const sections = {}
  let cur = null
  let pendingMc = null
  let inTable = false
  for (const line of protoYmlText.replace(/\r\n/g, '\n').split('\n')) {
    let m
    if ((m = /^\^([\w.]+)\.types:$/.exec(line)) || (m = /^\^(types):$/.exec(line))) {
      cur = sections[m[1]] = { defs: {}, list: [], ifs: {} }
      inTable = false
      continue
    }
    if (!cur) continue
    if ((m = /^ {3}# MC: ([\w.]+)/.exec(line))) { pendingMc = m[1]; continue }
    if ((m = /^ {3}(packet_\w+):/.exec(line))) { if (pendingMc) cur.defs[m[1]] = pendingMc; pendingMc = null; continue }
    if (/^ {3}packet:$/.test(line)) { inTable = true; continue }
    if (!inTable) continue
    if ((m = /^ +- (\w+)$/.exec(line)) || (m = /^ +0x[0-9a-fA-F]+: (\w+)$/.exec(line))) cur.list.push(m[1])
    if ((m = /^ +if (\w+): (packet_\w+)$/.exec(line))) cur.ifs[m[1]] = m[2]
  }
  const shared = (sections.types && sections.types.defs) || {}
  const out = {}
  for (const [name, sec] of Object.entries(sections)) {
    if (name === 'types') continue
    // the bundle row has no packet type of its own: "if bundle_delimiter: void"
    out[name] = sec.list.map(data => ({ data, mc: sec.defs[sec.ifs[data]] || shared[sec.ifs[data]] || (data === 'bundle_delimiter' ? 'ClientboundBundlePacket' : null) }))
  }
  return out
}

function parsePacketTables (protoYmlText) {
  return Object.fromEntries(Object.entries(parseRows(protoYmlText)).map(([k, rows]) => [k, rows.map(r => r.mc)]))
}

const same = (mc, jar) => !!mc && !!jar && canonical(mc) === canonical(jar)

function compareIds (order, protoYmlText) {
  const tables = parseRows(protoYmlText)
  const r = { added: [], removed: [], stale: [], moved: [], mismatched: [] }
  for (const [section, jar] of Object.entries(order)) {
    const rows = tables[section] || []
    const claimed = new Set()
    jar.forEach((name, j) => {
      const i = rows.findIndex(row => same(row.mc, name))
      if (i < 0) return
      claimed.add(j)
      if (i !== j) r.moved.push({ section, name, from: i, to: j })
    })
    // A row the jar has no class for takes the jar's next unclaimed packet after
    // the previous row's: with a comment that is a stale comment (the class was
    // renamed), without one it is simply unchecked. Otherwise the row was removed.
    let prev = -1
    for (const row of rows) {
      let j = row.mc ? jar.findIndex(name => same(row.mc, name)) : -1
      if (j < 0) {
        if (prev + 1 < jar.length && !claimed.has(prev + 1)) {
          j = prev + 1
          claimed.add(j)
          if (row.mc) r.stale.push({ section, data: row.data, comment: row.mc, jar: jar[j] })
        } else if (row.mc) r.removed.push({ section, name: row.mc, data: row.data })
      }
      if (j >= 0) prev = j
    }
    jar.forEach((name, j) => { if (!claimed.has(j)) r.added.push({ section, name, index: j }) })
    for (let i = 0; i < Math.max(rows.length, jar.length); i++) {
      const row = rows[i]
      if (row && same(row.mc, jar[i])) continue
      r.mismatched.push({ section, index: i, jar: jar[i] ?? '-', data: !row ? '-' : row.mc ? row.mc : `${row.data} (no # MC comment)` })
    }
  }
  return r
}

module.exports = { packetOrder, orderFromJavap, parsePacketTables, compareIds, PROTOCOLS }

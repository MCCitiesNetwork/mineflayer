const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { Readable } = require('stream')
const { pipeline } = require('stream/promises')

function fileSha1 (file) {
  return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex')
}

// Downloads url to dest through dest.part, checking sha1 when given.
// A cached dest is reused only when a sha1 is given and matches.
async function download (url, dest, sha1) {
  if (sha1 && fs.existsSync(dest) && fileSha1(dest) === sha1) return dest
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const part = dest + '.part'
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`download ${url}: HTTP ${res.status}`)
    const hash = crypto.createHash('sha1')
    const body = Readable.fromWeb(res.body)
    body.on('data', d => hash.update(d))
    await pipeline(body, fs.createWriteStream(part))
    const got = hash.digest('hex')
    if (sha1 && got !== sha1) throw new Error(`download ${url}: sha1 ${got} does not match expected ${sha1}`)
    fs.renameSync(part, dest)
    return dest
  } catch (e) {
    fs.rmSync(part, { force: true })
    throw e
  }
}

module.exports = { download, fileSha1 }

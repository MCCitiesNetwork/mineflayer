const path = require('path')
const { download } = require('./download')
const { getVersionJson } = require('./mojang')

function currentOs () {
  return { win32: 'windows', darwin: 'osx' }[process.platform] || 'linux'
}

// Launcher rule semantics: no rules means allowed; otherwise start disallowed
// and let the last rule whose os matches decide.
function allowed (rules, os) {
  if (!rules) return true
  let ok = false
  for (const rule of rules) {
    if (!rule.os || rule.os.name === os) ok = rule.action === 'allow'
  }
  return ok
}

// Library artifacts the client needs on the classpath for this os. Natives
// are skipped: the extractor runs headless and loads no native code.
function selectLibraries (versionJson, os = currentOs()) {
  return versionJson.libraries
    .filter(l => l.downloads && l.downloads.artifact)
    .filter(l => !/:natives-/.test(l.name))
    .filter(l => allowed(l.rules, os))
    .map(l => ({ name: l.name, path: l.downloads.artifact.path, sha1: l.downloads.artifact.sha1, url: l.downloads.artifact.url }))
}

// Downloads the client jar and its libraries into dir (sha1-checked, cached).
async function fetchClient (ver, dir, opts = {}) {
  const versionJson = opts.versionJson || await getVersionJson(ver, opts)
  const client = versionJson.downloads.client
  const jar = await download(client.url, path.join(dir, 'client.jar'), client.sha1)
  const classpath = []
  for (const lib of selectLibraries(versionJson)) {
    classpath.push(await download(lib.url, path.join(dir, 'libraries', lib.path), lib.sha1))
  }
  return { jar, classpath }
}

module.exports = { fetchClient, selectLibraries, currentOs }

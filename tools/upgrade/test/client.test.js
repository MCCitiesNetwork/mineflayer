/* eslint-env mocha */
const assert = require('assert')
const { selectLibraries } = require('../lib/client')

const lib = (name, rules) => ({ name, rules, downloads: { artifact: { path: name.replace(/:/g, '/') + '.jar', sha1: 'x', url: 'u/' + name } } })

describe('client libraries', function () {
  const versionJson = {
    libraries: [
      lib('com.google.code.gson:gson:2.14.0'),
      lib('ca.weblite:java-objc-bridge:1.1', [{ action: 'allow', os: { name: 'osx' } }]),
      lib('com.mojang:jtracy:1.14.38:natives-windows', [{ action: 'allow', os: { name: 'windows' } }]),
      lib('io.netty:netty-transport-native-epoll:4.2.16.Final:linux-x86_64', [{ action: 'allow', os: { name: 'linux' } }]),
      lib('org.example:not-on-osx:1', [{ action: 'allow' }, { action: 'disallow', os: { name: 'osx' } }]),
      { name: 'org.example:no-artifact:1', downloads: {} }
    ]
  }
  const names = os => selectLibraries(versionJson, os).map(a => a.name)

  it('keeps unconditional libraries and applies os rules, last match wins', () => {
    assert.deepStrictEqual(names('windows'), ['com.google.code.gson:gson:2.14.0', 'org.example:not-on-osx:1'])
    assert.deepStrictEqual(names('osx'), ['com.google.code.gson:gson:2.14.0', 'ca.weblite:java-objc-bridge:1.1'])
  })

  it('skips natives but keeps other classified jars allowed on the os', () => {
    assert.deepStrictEqual(names('linux'), ['com.google.code.gson:gson:2.14.0', 'io.netty:netty-transport-native-epoll:4.2.16.Final:linux-x86_64', 'org.example:not-on-osx:1'])
  })

  it('returns path, sha1 and url for each artifact', () => {
    assert.deepStrictEqual(selectLibraries(versionJson, 'windows')[0], { name: 'com.google.code.gson:gson:2.14.0', path: 'com.google.code.gson/gson/2.14.0.jar', sha1: 'x', url: 'u/com.google.code.gson:gson:2.14.0' })
  })
})

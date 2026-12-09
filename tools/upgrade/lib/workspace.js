const path = require('path')

const MINEFLAYER = path.resolve(__dirname, '..', '..', '..')

// The upgrade workspace lives outside git: $MC_UPGRADE_HOME, or a sibling of
// the mineflayer checkout named mc-upgrade.
function workspace (env = process.env) {
  const home = env.MC_UPGRADE_HOME ? path.resolve(env.MC_UPGRADE_HOME) : path.resolve(MINEFLAYER, '..', 'mc-upgrade')
  const repos = path.join(home, 'repos')
  return {
    home,
    mineflayer: MINEFLAYER,
    repos: {
      data: path.join(repos, 'node-minecraft-data'),
      protocol: path.join(repos, 'node-minecraft-protocol'),
      chunk: path.join(repos, 'prismarine-chunk')
    },
    cache: path.join(home, 'cache'),
    work: ver => path.join(home, 'work', ver)
  }
}

module.exports = { workspace }

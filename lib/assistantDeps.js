// What the Assistant page may read. Each source is only read when it is asked for.
const path = require('path')
const fsp = require('fs').promises
const { log, selectors, util } = require('vortex-api')
const assistant = require('./assistant')

// The newest .log files of a folder, each getting an equal share of what is sent
async function latestLogs (dir, count = 2) {
  const logs = []
  for (const entry of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile() || !/\.log$/i.test(entry.name)) continue
    const file = path.join(dir, entry.name)
    logs.push({ name: entry.name, file, mtimeMs: (await fsp.stat(file)).mtimeMs })
  }
  const newest = logs.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, count).reverse()
  const parts = []
  for (const item of newest) {
    const text = await fsp.readFile(item.file, 'utf8').catch(() => undefined)
    if (text !== undefined) parts.push(`--- ${item.name}\n${assistant.tail(text, 11 * 1024 / newest.length)}`)
  }
  return parts.join('\n') || undefined
}

// Names of the enabled mods of the active profile, in load order
async function enabledMods (api, gameId) {
  const state = api.getState()
  const profile = state.persistent.profiles[selectors.activeProfile(state)?.id]
  if (!profile || profile.gameId !== gameId) return []
  const enabled = Object.values(state.persistent.mods[gameId] || {}).filter(mod => profile.modState?.[mod.id]?.enabled)
  return (await util.sortMods(gameId, enabled, api)).map(mod => ({ name: util.renderModName(mod) || mod.id }))
}

// logDir: folder of the game's logs, relative to the game folder
function create (api, gameId, logDir) {
  const userData = () => util.getVortexPath('userData')
  let safeStorage
  try { safeStorage = require('electron').safeStorage } catch (err) { safeStorage = undefined }
  return {
    open: url => util.opn(url).catch(err => log('warn', 'Could not open the feedback page', err.message)),
    settings: assistant.settingsStore(fsp, userData(), safeStorage),
    mods: () => enabledMods(api, gameId),
    readLog: async key => {
      if (key === 'vortexLog') return fsp.readFile(path.join(userData(), 'vortex.log'), 'utf8').catch(() => undefined)
      const game = api.getState().settings.gameMode.discovered[gameId]?.path
      return game ? latestLogs(path.join(game, logDir)) : undefined
    }
  }
}

module.exports = { create, latestLogs }

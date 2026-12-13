// Shared tables and textures: finding them, and merging them at deployment
const path = require('path')
const fsp = require('fs').promises
const { log, selectors, util } = require('vortex-api')
const twoda = require('./twoda')

const TABLE = /\.2da$/i
const TEXTURE = /\.(tga|txi|txb)$/i
const ARCHIVES = ['miniglobal-a.rim', 'global-a.rim']

async function walk (root, dir = '') {
  const found = []
  for (const entry of await fsp.readdir(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name)
    if (entry.isDirectory()) found.push(...await walk(root, rel))
    else found.push(rel)
  }
  return found
}

const slash = rel => rel.split(path.sep).join('/').toLowerCase()
const optional = promise => promise.catch(err => { if (err.code === 'ENOENT') return null; throw err })

// A table from one of the game's resource archives, or null
async function fromArchive (file, name) {
  const data = await optional(fsp.readFile(file))
  if (data === null || data.toString('latin1', 0, 8) !== 'RIM V1.0') return null
  const count = data.readUInt32LE(12)
  for (let i = 0, at = data.readUInt32LE(16); i < count; i++, at += 32) {
    if (data.toString('latin1', at, at + 16).replace(/\0.*$/s, '').toLowerCase() !== name) continue
    // resource type 2017 is a table
    if (data.readUInt32LE(at + 16) !== 2017) continue
    const start = data.readUInt32LE(at + 24)
    return data.subarray(start, start + data.readUInt32LE(at + 28))
  }
  return null
}

// What Vortex has deployed into the game folder, lower-case slash paths
async function deployedFiles (game) {
  const text = await optional(fsp.readFile(path.join(game, 'vortex.deployment.json'), 'utf8'))
  return new Set(text === null ? [] : JSON.parse(text).files.map(f => f.relPath.toLowerCase().replace(/\\/g, '/')))
}

// The table as the game has it without mods: the backup Vortex made, the shipped loose
// file, or the copy inside the game's archives. null for a table the game does not have.
async function originalTable (game, key, deployed) {
  const loose = path.join(game, key)
  let data = await optional(fsp.readFile(loose + '.vortex_backup'))
  if (data === null && !deployed.has(key)) data = await optional(fsp.readFile(loose))
  for (const archive of ARCHIVES) {
    if (data === null) data = await fromArchive(path.join(game, 'data', archive), path.basename(key, '.2da'))
  }
  return data === null ? null : twoda.parse(data)
}

// Files that several mods ship, with for tables the cells they disagree on.
// mods: [{ id, name, dir }] in deployment order
async function analyze (mods, game) {
  const owners = new Map()
  for (const mod of mods) {
    for (const rel of await walk(mod.dir)) {
      if (!TABLE.test(rel) && !TEXTURE.test(rel)) continue
      const key = slash(rel)
      if (!owners.has(key)) owners.set(key, { key, rel, mods: [] })
      owners.get(key).mods.push({ id: mod.id, name: mod.name, full: path.join(mod.dir, rel) })
    }
  }
  const deployed = await deployedFiles(game)
  const tables = []
  const textures = []
  for (const file of [...owners.values()].filter(f => f.mods.length > 1)) {
    if (TEXTURE.test(file.key)) {
      textures.push(file)
      continue
    }
    try {
      const original = await originalTable(game, file.key, deployed)
      if (original === null) {
        tables.push({ ...file, mergeable: false, settings: [] })
        continue
      }
      const parsed = await Promise.all(file.mods.map(async m => ({ name: m.name, table: twoda.parse(await fsp.readFile(m.full)) })))
      tables.push({ ...file, mergeable: true, original, settings: twoda.conflicts(original, parsed) })
    } catch (err) {
      log('warn', 'Jade Empire table cannot be merged', { file: file.key, error: err.message })
      tables.push({ ...file, mergeable: false, settings: [] })
    }
  }
  // the game's own .txb textures that a mod's .tga replaces (moved aside on deployment)
  const names = async dir => (await optional(fsp.readdir(path.join(game, dir))) || []).map(n => n.toLowerCase())
  const shipped = new Set([...await names('override'), ...await names('txb-set-aside')])
  const aside = [...owners.values()]
    .filter(f => f.key.endsWith('.tga') && shipped.has(path.basename(f.key, '.tga') + '.txb'))
    .map(f => ({ file: path.basename(f.key, '.tga') + '.txb', mods: f.mods.map(m => m.name) }))
  return { tables, textures, aside }
}

function create (api, gameId) {
  // what the next deployment will handle: slash path -> { rel, table } or { rel, winner }
  let plan = new Map()
  const userDir = () => path.join(util.getVortexPath('userData'), gameId)
  const settingsFile = () => path.join(userDir(), 'merge-settings.json')
  const baseDir = () => path.join(userDir(), 'originals')
  let settings = { enabled: false, choices: {}, textures: {} }

  async function load () {
    try {
      settings = { ...settings, ...JSON.parse(await fsp.readFile(settingsFile(), 'utf8')) }
    } catch (err) {
      if (err.code !== 'ENOENT') log('warn', 'Jade Empire merge settings unreadable', err.message)
    }
    return settings
  }

  async function save () {
    await fsp.mkdir(userDir(), { recursive: true })
    await fsp.writeFile(settingsFile(), JSON.stringify(settings, null, 2))
  }

  const staging = () => selectors.installPathForGame(api.getState(), gameId)
  const gameDir = () => api.getState().settings.gameMode.discovered[gameId]?.path

  // Enabled mods of the profile, in the order Vortex deploys them
  async function enabledMods (profileId) {
    const state = api.getState()
    const profile = state.persistent.profiles[profileId || selectors.activeProfile(state)?.id]
    if (!profile || profile.gameId !== gameId) return null
    const enabled = Object.values(state.persistent.mods[gameId] || {})
      .filter(mod => profile.modState?.[mod.id]?.enabled && mod.installationPath)
    return (await util.sortMods(gameId, enabled, api)).map(mod => ({
      id: mod.installationPath,
      name: util.renderModName(mod) || mod.id,
      dir: path.join(staging(), mod.installationPath)
    }))
  }

  // Runs before each deployment
  async function prepare (profileId) {
    const mods = await enabledMods(profileId)
    if (mods === null) return
    plan = new Map()
    // Vortex only clears its merged folder when there is something to merge
    await fsp.rm(path.join(staging(), '__merged'), { recursive: true, force: true })
    await load()
    const { tables, textures } = await analyze(mods, gameDir())
    for (const file of settings.enabled ? tables.filter(f => f.mergeable) : []) {
      const target = path.join(baseDir(), file.rel)
      await fsp.mkdir(path.dirname(target), { recursive: true })
      await fsp.writeFile(target, twoda.write(file.original), 'latin1')
      plan.set(file.key, { rel: file.rel, table: true })
    }
    for (const file of textures) {
      const winner = settings.textures[file.key]
      if (file.mods.some(m => m.id === winner)) plan.set(file.key, { rel: file.rel, winner })
    }
  }

  // <staging>/<mod folder>/<rel> -> [mod folder, slash path of rel]
  const locate = file => {
    const [id, ...rest] = path.relative(staging(), file).split(path.sep)
    return [id, rest.join('/').toLowerCase()]
  }

  function test (game) {
    if (game.id !== gameId || plan.size === 0) return undefined
    return {
      baseFiles: () => [...plan.values()].filter(f => f.table).map(f => ({ in: path.join(baseDir(), f.rel), out: f.rel })),
      filter: file => plan.has(locate(file)[1])
    }
  }

  // Vortex calls this once per mod and file, lowest priority first
  async function merge (filePath, mergeDir) {
    const [id, key] = locate(filePath)
    const entry = plan.get(key)
    const target = path.join(mergeDir, entry.rel)
    await fsp.mkdir(path.dirname(target), { recursive: true })
    if (!entry.table) {
      if (id === entry.winner) await fsp.copyFile(filePath, target)
      return
    }
    const [merged, original, mod] = await Promise.all(
      [target, path.join(baseDir(), entry.rel), filePath].map(file => fsp.readFile(file)))
    let result
    try {
      result = twoda.write(twoda.mergeInto(twoda.parse(merged), twoda.parse(original), twoda.parse(mod), settings.choices[key]))
    } catch (err) {
      // never block a deployment: behave as if the tables were not merged
      log('warn', 'Jade Empire merge failed, using the mod file as is', { file: key, error: err.message })
      result = mod
    }
    await fsp.writeFile(target, result, 'latin1')
  }

  // Vortex reads its conflict ignore list once, so this is the setting as it was at startup
  let hidden = false
  try {
    hidden = JSON.parse(require('fs').readFileSync(settingsFile(), 'utf8')).enabled === true
  } catch (err) {
    // no settings saved yet: keep Vortex's warnings
  }

  return { gameId, hidden, load, save, enabledMods, gameDir, prepare, test, merge, get settings () { return settings } }
}

module.exports = { create, analyze, originalTable }

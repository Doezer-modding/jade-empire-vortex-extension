// Jade Empire: Special Edition support for Vortex
const path = require('path')
const { mkdir, readdir, readFile, rename, access } = require('fs').promises
const { log, selectors, util } = require('vortex-api')
const merging = require('./lib/merge')

const GAME_ID = 'jadeempire'
const PAGE_ID = 'jade-conflicts'
const GOG_ID = '1207659237'
const EXECUTABLE = 'JadeEmpire.exe'
// Textures moved out of override/ so that a mod's .tga is used instead
const SET_ASIDE = 'txb-set-aside'

// file types found in the game's own override folder, plus the other resources of this engine
const RESOURCES = new Set(('2da are cre dlg fac git gui ifo jrl lip lyt mab mat mdl mdx ncs ndb nss pth sav ssf ' +
  'tga txb txi utc utd ute uti utm utp uts utw vis wav').split(' ').map(e => '.' + e))
const TALK_TABLES = new Set(['dialog.tlk', 'dialogf.tlk'])
// what a graphics wrapper archive ships for reading, not for the game folder
const DOCUMENTS = /\.(txt|pdf|jpe?g|png)$/i
// copies of the original files that some archives ship for manual uninstalling
const BACKUPS = /(backup|original)/i

// Where each file of an archive belongs, relative to the game folder
function mapFiles (files) {
  const all = files.filter(file => !file.endsWith(path.sep) && !file.split(path.sep).some(p => BACKUPS.test(p)))
  // an ENB or other graphics wrapper is installed as it is, next to the executable
  const wrapper = all.find(file => /\.dll$/i.test(file) || /^enbseries\.ini$/i.test(path.basename(file)))
  const base = wrapper === undefined ? null : path.dirname(wrapper) === '.' ? '' : path.dirname(wrapper) + path.sep
  const mapped = []
  for (const source of all) {
    const name = path.basename(source)
    const extension = path.extname(name).toLowerCase()
    let destination = null
    if (base !== null && source.startsWith(base) && !DOCUMENTS.test(name)) destination = source.slice(base.length)
    else if (TALK_TABLES.has(name.toLowerCase())) destination = name
    else if (extension === '.bik') destination = path.join('movies', name)
    else if (RESOURCES.has(extension)) destination = path.join('override', name)
    if (destination !== null) mapped.push({ source, destination })
  }
  return mapped
}

// Two sources for one destination: the archive offers a choice we cannot make
function clashes (mapped) {
  const seen = new Set()
  return mapped.map(m => m.destination.toLowerCase()).filter(d => seen.size === seen.add(d).size)
}

function testSupported (files, gameId) {
  const fomod = files.some(file => path.basename(file).toLowerCase() === 'moduleconfig.xml')
  return Promise.resolve({ supported: gameId === GAME_ID && !fomod && mapFiles(files).length > 0, requiredFiles: [] })
}

// The folders offering different versions of the same files
function variantFolders (mapped) {
  const twice = new Set(clashes(mapped))
  return [...new Set(mapped.filter(m => twice.has(m.destination.toLowerCase())).map(m => path.dirname(m.source)))].sort()
}

// The chosen folder wins over the folders containing it; the other variants are left out
function pick (mapped, folders, chosen) {
  const above = folder => folder === '.' || folder === chosen || chosen.startsWith(folder + path.sep)
  const kept = mapped.filter(m => !folders.includes(path.dirname(m.source)) || above(path.dirname(m.source)))
  const byDestination = new Map()
  for (const m of kept.sort((a, b) => a.source.split(path.sep).length - b.source.split(path.sep).length)) {
    byDestination.set(m.destination.toLowerCase(), m)
  }
  return [...byDestination.values()]
}

async function askVariant (api, folders) {
  // drop the wrapper folders every choice shares
  const parts = folders.map(f => f.split(path.sep))
  let shared = 0
  while (parts.every(p => p.length > shared && p[shared] === parts[0][shared])) shared++
  const result = await api.showDialog('question', 'Which version do you want?', {
    text: 'This mod contains several versions of the same files.',
    choices: folders.map((folder, i) => ({
      id: String(i), text: parts[i].slice(shared).join(' / ') || '(main version)', value: i === 0
    }))
  }, [{ label: 'Cancel' }, { label: 'Install' }])
  if (result.action !== 'Install') throw new util.UserCanceled()
  return folders[folders.findIndex((folder, i) => result.input[String(i)])]
}

async function install (api, files) {
  let mapped = mapFiles(files)
  const folders = variantFolders(mapped)
  if (folders.length) mapped = pick(mapped, folders, await askVariant(api, folders))
  return { instructions: mapped.map(m => ({ type: 'copy', ...m })) }
}

const list = dir => readdir(dir).catch(err => { if (err.code === 'ENOENT') return []; throw err })
const exists = file => access(file).then(() => true, () => false)

// Puts every set-aside texture back, without ever replacing a file
async function restoreTextures (game) {
  let restored = 0
  for (const name of await list(path.join(game, SET_ASIDE))) {
    const target = path.join(game, 'override', name)
    if (await exists(target)) continue
    await rename(path.join(game, SET_ASIDE, name), target)
    restored++
  }
  return restored
}

// The game prefers x.txb to x.tga, so a deployed x.tga needs the game's own x.txb out of the way
async function setAsideTextures (game, deployed) {
  const ours = new Set(deployed.map(entry => entry.relPath.toLowerCase().replace(/\//g, path.sep)))
  const override = new Map((await list(path.join(game, 'override'))).map(name => [name.toLowerCase(), name]))
  const moved = []
  for (const relPath of ours) {
    if (!relPath.startsWith('override' + path.sep) || !relPath.endsWith('.tga')) continue
    const txb = path.basename(relPath, '.tga') + '.txb'
    // a .txb that came from a mod is meant to be used
    if (!override.has(txb) || ours.has(path.join('override', txb))) continue
    await mkdir(path.join(game, SET_ASIDE), { recursive: true })
    const target = path.join(game, SET_ASIDE, override.get(txb))
    if (await exists(target)) continue
    await rename(path.join(game, 'override', override.get(txb)), target)
    moved.push(override.get(txb))
  }
  return moved
}

// Things a mod replaces that the user should know about
async function warnings (game, deployed) {
  const names = new Set(deployed.map(entry => entry.relPath.toLowerCase()))
  const found = []
  const info = await readFile(path.join(game, `goggame-${GOG_ID}.info`), 'utf8').then(JSON.parse).catch(() => ({}))
  if (info.language && info.language !== 'English' && [...TALK_TABLES].some(t => names.has(t))) {
    found.push(['jade-talk-table', `A mod replaces the ${info.language} dialogue file`])
  }
  if (names.has('d3d9.dll')) found.push(['jade-d3d9', 'A mod replaces the d3d9.dll that came with the game'])
  return found
}

// The game folder if the profile is a Jade Empire one
function gameDir (api, profileId) {
  const state = api.getState()
  if (state.persistent.profiles[profileId]?.gameId !== GAME_ID) return null
  return state.settings.gameMode.discovered[GAME_ID]?.path || null
}

async function afterDeploy (api, profileId, deployment) {
  const game = gameDir(api, profileId)
  if (game === null) return
  const deployed = Object.values(deployment || {}).flat()
  const moved = await setAsideTextures(game, deployed)
  if (moved.length) log('info', 'Jade Empire textures set aside', moved)
  const found = await warnings(game, deployed)
  for (const id of ['jade-talk-table', 'jade-d3d9']) {
    const hit = found.find(f => f[0] === id)
    if (hit) api.sendNotification({ id, type: 'warning', message: hit[1] })
    else api.dismissNotification(id)
  }
}

async function restore (api, profileId) {
  const game = gameDir(api, profileId)
  if (game !== null) await restoreTextures(game)
}

function main (context) {
  const merger = merging.create(context.api, GAME_ID)
  context.registerGame({
    id: GAME_ID,
    name: 'Jade Empire: Special Edition',
    logo: 'gameart.png',
    mergeMods: true,
    executable: () => EXECUTABLE,
    requiredFiles: [EXECUTABLE, 'chitin.key'],
    queryModPath: () => '.',
    queryArgs: { gog: [{ id: GOG_ID }], steam: [{ id: '7110' }] },
    details: {
      nexusPageId: GAME_ID,
      // merged tables are not conflicts; the Mod conflicts page lists them
      ignoreConflicts: merger.hidden ? ['**/*.2da'] : []
    }
  })
  context.registerInstaller('jadeempire-mod', 25, testSupported, files => install(context.api, files))
  context.registerMerge(merger.test, merger.merge, '')
  context.registerMainPage('conflict', 'Mod conflicts', props => require('./lib/page')(props), {
    id: PAGE_ID,
    group: 'per-game',
    visible: () => selectors.activeGameId(context.api.getState()) === GAME_ID,
    props: () => ({ api: context.api, merger })
  })
  const assistantDeps = require('./lib/assistantDeps').create(context.api, GAME_ID, 'Logs')
  context.registerMainPage('chat', 'Assistant', props => require('./lib/assistantPage')(props), {
    id: 'jade-assistant',
    group: 'per-game',
    visible: () => selectors.activeGameId(context.api.getState()) === GAME_ID,
    props: () => ({ deps: assistantDeps })
  })
  context.once(() => {
    const report = err => context.api.showErrorNotification('Jade Empire: could not handle textures', err)
    // restore before Vortex touches override/, so it sees and backs up the original files
    context.api.onAsync('will-deploy', profileId => restore(context.api, profileId).catch(report)
      .then(() => merger.prepare(profileId))
      .catch(err => context.api.showErrorNotification('Jade Empire: files will not be merged', err)))
    context.api.onAsync('did-purge', profileId => restore(context.api, profileId).catch(report))
    context.api.onAsync('did-deploy', (profileId, deployment) =>
      afterDeploy(context.api, profileId, deployment).catch(report))
  })
  return true
}

module.exports = { default: main, mapFiles, setAsideTextures, restoreTextures, warnings }

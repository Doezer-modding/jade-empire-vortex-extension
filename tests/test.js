const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')
const load = Module._load
Module._load = (name, ...rest) => name === 'vortex-api' ? { log () {}, selectors: {}, util: { getVortexPath: () => require('os').tmpdir(), UserCanceled: class extends Error {} } } : load(name, ...rest)
const extension = require('..')

const p = s => s.split('/').join(path.sep)
let testSupported, install
let answer
const api = { showDialog: async (type, title, content) => answer(content.choices) }
extension.default({ api, registerGame () {}, registerMerge () {}, registerMainPage () {}, once () {}, registerInstaller (id, priority, t, i) { testSupported = t; install = i } })

// layouts follow the mod pages' instructions; real archives have not been seen yet
async function check (files, expected) {
  const { supported } = await testSupported(files.map(p), 'jadeempire')
  assert.strictEqual(supported, expected !== null, files.join())
  if (!supported) return
  const { instructions } = await install(files.map(p))
  assert.deepStrictEqual(instructions.map(i => i.destination), expected.map(p), files.join())
}

async function run () {
  await check(['Mod/', 'Mod/a.tga', 'Mod/a.txi', 'Mod/readme.txt'], ['override/a.tga', 'override/a.txi'])
  await check(['cutscenes 1/x.bik', 'loadscreens/y.tga'], ['movies/x.bik', 'override/y.tga'])
  await check(['dialog.tlk', 'backup files/dialog.tlk', 'g.uti'], ['dialog.tlk', 'override/g.uti'])
  await check(['ENB/d3d9.dll', 'ENB/enbseries.ini', 'ENB/effect.fx'], ['d3d9.dll', 'enbseries.ini', 'effect.fx'])
  await check(['readme.txt'], null)
  // variants: the picked folder wins over its parent, siblings are left out
  const pickChoice = text => { answer = choices => ({ action: 'Install', input: Object.fromEntries(choices.map(c => [c.id, c.text === text])) }) }
  const eyes = ['M/a.tga', 'M/only.tga', 'M/brown eyes/a.tga'].map(p)
  pickChoice('brown eyes')
  assert.deepStrictEqual((await install(eyes)).instructions.map(i => i.source).sort(), ['M/brown eyes/a.tga', 'M/only.tga'].map(p))
  const tweaks = ['D/Mini/x.2da', 'D/Cake/Hard/x.2da', 'D/Cake/Easy/x.2da'].map(p)
  pickChoice('Cake / Easy')
  assert.deepStrictEqual((await install(tweaks)).instructions.map(i => i.source), [p('D/Cake/Easy/x.2da')])
  answer = () => ({ action: 'Cancel', input: {} })
  await assert.rejects(() => install(tweaks))
  await check(['d3d9.dll', 'pal.bmp', 'SMAA.h', 'sun.tga', 'read.txt'], ['d3d9.dll', 'pal.bmp', 'SMAA.h', 'sun.tga'])

  // a mod's .tga moves the game's .txb away, and removing the mod brings it back
  const game = fs.mkdtempSync(path.join(os.tmpdir(), 'jade-'))
  fs.mkdirSync(path.join(game, 'override'))
  for (const f of ['Face.txb', 'face.tga', 'own.tga', 'own.txb', 'other.txb']) fs.writeFileSync(path.join(game, 'override', f), f)
  const deployed = ['override/face.tga', 'override/own.tga', 'override/own.txb'].map(f => ({ relPath: p(f) }))
  assert.deepStrictEqual(await extension.setAsideTextures(game, deployed), ['Face.txb'])
  assert.ok(!fs.existsSync(path.join(game, 'override', 'Face.txb')))
  assert.deepStrictEqual(await extension.setAsideTextures(game, deployed), [])
  assert.strictEqual(await extension.restoreTextures(game), 1)
  assert.strictEqual(fs.readFileSync(path.join(game, 'override', 'Face.txb'), 'utf8'), 'Face.txb')

  fs.writeFileSync(path.join(game, 'goggame-1207659237.info'), '{"language":"French"}')
  assert.deepStrictEqual((await extension.warnings(game, [{ relPath: 'dialog.tlk' }])).map(w => w[0]), ['jade-talk-table'])
  fs.rmSync(game, { recursive: true, force: true })
  console.log('ok')
}

run().catch(err => { console.error(err); process.exit(1) })

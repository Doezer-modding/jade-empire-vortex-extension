// Tables: parsing both formats, merging, and the merger as Vortex drives it
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jade-merge-'))
const staging = path.join(tmp, 'staging')
const game = path.join(tmp, 'game')
const mods = {
  a: { id: 'a', installationPath: 'a' },
  b: { id: 'b', installationPath: 'b' }
}
const state = {
  persistent: { profiles: { p: { gameId: 'jade', modState: { a: { enabled: true }, b: { enabled: true } } } }, mods: { jade: mods } },
  settings: { gameMode: { discovered: { jade: { path: game } } } }
}
const load = Module._load
Module._load = (name, ...rest) => name === 'vortex-api'
  ? {
      log () {}, actions: {}, Icon: 'icon', Toggle: 'toggle', MainPage: { Header: 'header', Body: 'body' },
      selectors: { installPathForGame: () => staging, activeProfile: () => ({ id: 'p' }) },
      util: { getVortexPath: () => tmp, sortMods: async (g, m) => m, renderModName: m => m.id }
    }
  : load(name, ...rest)
const twoda = require('../lib/twoda')
const merging = require('../lib/merge')

const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}
const original = '2DA V2.0\r\n\r\n   name    hp  note\r\n0  wolf    10  "big bad"\r\n1  bear    20  ****\r\n'
const a = original.replace('10', '15')
const b = original.replace('20', '25').replace('10', '99') + '2  crane   5   x\r\n'
const cell = (table, row, column) => table.rows[row].cells.get(column)

// the binary format holds the same table
const binary = Buffer.concat([Buffer.from('2DA V2.b\nhp\t\0'), Buffer.from([2, 0, 0, 0]), Buffer.from('0\t1\t'),
  Buffer.from([0, 0, 3, 0, 6, 0]), Buffer.from('10\x0020\0')])
assert.strictEqual(cell(twoda.parse(binary), 1, 'hp'), '20')

const parsed = twoda.parse(Buffer.from(original))
assert.strictEqual(cell(parsed, 0, 'note'), 'big bad')
assert.strictEqual(twoda.diff(parsed, twoda.parse(Buffer.from(twoda.write(parsed)))).size, 0)
assert.deepStrictEqual(
  twoda.conflicts(parsed, [{ name: 'a', table: twoda.parse(Buffer.from(a)) }, { name: 'b', table: twoda.parse(Buffer.from(b)) }]),
  [{ key: '0 hp', original: '10', owners: [{ mod: 'a', value: '15' }, { mod: 'b', value: '99' }] }])

async function run () {
  write(path.join(game, 'override', 'x.2da'), original)
  write(path.join(game, 'override', 'face.txb'), 'shipped')
  write(path.join(staging, 'a', 'override', 'x.2da'), a)
  write(path.join(staging, 'b', 'override', 'x.2da'), b)
  write(path.join(staging, 'a', 'override', 'face.tga'), 'from a')
  write(path.join(staging, 'b', 'override', 'face.tga'), 'from b')
  write(path.join(tmp, 'jade', 'merge-settings.json'), JSON.stringify(
    { enabled: true, choices: { 'override/x.2da': { '0 hp': '15' } }, textures: { 'override/face.tga': 'a' } }))
  write(path.join(staging, '__merged', 'old.2da'), 'stale')

  const api = { getState: () => state }
  const merger = merging.create(api, 'jade')
  assert.strictEqual(merger.hidden, true)
  await merger.prepare('p')
  assert.ok(!fs.existsSync(path.join(staging, '__merged')))

  // what Vortex does: copy the base files, then call merge for each mod's file in order
  const match = merger.test({ id: 'jade' })
  const merged = path.join(staging, '__merged')
  for (const file of match.baseFiles()) write(path.join(merged, file.out), fs.readFileSync(file.in))
  for (const id of ['a', 'b']) {
    for (const name of ['x.2da', 'face.tga']) {
      const file = path.join(staging, id, 'override', name)
      assert.ok(match.filter(file))
      await merger.merge(file, merged)
    }
  }
  const result = twoda.parse(fs.readFileSync(path.join(merged, 'override', 'x.2da')))
  assert.strictEqual(cell(result, 0, 'hp'), '15')
  assert.strictEqual(cell(result, 1, 'hp'), '25')
  assert.strictEqual(cell(result, 2, 'name'), 'crane')
  assert.strictEqual(fs.readFileSync(path.join(merged, 'override', 'face.tga'), 'utf8'), 'from a')

  const { tables, textures, aside } = await merging.analyze(await merger.enabledMods('p'), game)
  assert.deepStrictEqual([tables.length, textures.length, aside.map(x => x.file)], [1, 1, ['face.txb']])

  // the page renders its data without Vortex, with a stand-in for React
  let stateQueue = []
  const React = { createElement: (type, props, ...children) => ({ type, props, children }), useState: () => [stateQueue.shift(), () => {}], useEffect: () => {} }
  const current = Module._load
  Module._load = (name, ...rest) => name === 'react' ? React : current(name, ...rest)
  const Page = require('../lib/page')
  // a save that never settles: only the choice itself is checked
  const view = { settings: { ...merger.settings, textures: {} }, hidden: merger.hidden, gameId: 'jadeempire', save: () => new Promise(() => {}) }
  const render = () => {
    stateQueue = [{ tables, textures, aside }, null, 0, false]
    return Page({ api: {}, merger: view })
  }
  const text = JSON.stringify(render())
  for (const expected of ['Merged tables', 'row 0 hp', 'Mod order: 99 (b)', 'Original: 10', 'Shared textures', 'wins by mod order', 'face.txb']) {
    assert.ok(text.includes(expected), expected)
  }

  // the mods of a shared texture are buttons: pick the winner, pick it again for mod order
  const all = node => Array.isArray(node) ? node.flatMap(all)
    : node && node.type ? [node, ...all(node.children), ...all(Object.values(node.props || {}))] : []
  const buttons = () => all(render()).filter(n => n.type === 'button' && 'aria-pressed' in n.props)
  const pressed = () => buttons().map(b => b.props['aria-pressed'])
  assert.deepStrictEqual(pressed(), [false, true])
  buttons()[0].props.onClick()
  assert.strictEqual(view.settings.textures['override/face.tga'], 'a')
  assert.deepStrictEqual(pressed(), [true, false])
  buttons()[0].props.onClick()
  assert.deepStrictEqual(view.settings.textures, {})
  fs.rmSync(tmp, { recursive: true, force: true })
  console.log('ok')
}

run().catch(err => { console.error(err); process.exit(1) })

// "Mod conflicts" page: merged tables, values that clash, shared textures
const React = require('react')
const { actions, log, Icon, MainPage, Toggle } = require('vortex-api')
const { analyze } = require('./merge')

const h = React.createElement

const button = (text, icon, onClick, style = 'default', disabled = false) =>
  h('button', { className: `btn btn-${style}`, onClick, disabled, style: { marginRight: 8 } },
    icon ? h(Icon, { name: icon }) : null, ' ', text)

// Vortex stretches panels to the page height, which hides the ones below
const fit = { height: 'auto', flex: '0 0 auto' }

const panel = (title, ...body) => h('div', { className: 'panel panel-default', style: fit },
  h('div', { className: 'panel-heading' }, h('h4', { className: 'panel-title' }, title)),
  h('div', { className: 'panel-body', style: fit }, ...body))

function table (headers, rows) {
  return h('table', { className: 'table', style: { marginBottom: 0 } },
    h('thead', null, h('tr', null, headers.map(t => h('th', { key: t }, t)))),
    h('tbody', null, rows.map((cells, i) => h('tr', { key: i },
      cells.map((c, j) => h('td', { key: j, style: { verticalAlign: 'middle' } }, c))))))
}

// One entry per set of mods that share files, biggest first; idOf tells two mod sets apart
function groupBy (files, idOf = m => m.id) {
  const groups = new Map()
  for (const file of files) {
    const key = file.mods.map(idOf).join('\n')
    if (!groups.has(key)) groups.set(key, { mods: file.mods, files: [] })
    groups.get(key).files.push(file)
  }
  return [...groups.values()].sort((a, b) => b.files.length - a.files.length)
}

const label = (style, text) => h('span', { className: `label label-${style}` }, text)
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const rule = '1px solid rgba(128, 128, 128, 0.25)'

// Closed by default: hundreds of file names must not bury the choices
function fileList (names) {
  const some = names.slice(0, 3).join(', ')
  return h('details', { style: { marginTop: 4 } },
    h('summary', { style: { cursor: 'pointer', display: 'list-item' } },
      h('b', null, count(names.length, 'file')),
      h('span', { style: { opacity: 0.6, marginLeft: 8 } }, names.length > 3 ? `${some}, ...` : some)),
    h('ul', { style: { listStyle: 'none', padding: '6px 0 0 16px', margin: 0, columnWidth: 220, opacity: 0.8 } },
      names.map(name => h('li', { key: name, style: { overflowWrap: 'anywhere' } }, name))))
}

const shortNames = files => files.map(f => f.key.split('/').pop())

// The mods of a group in deployment order, one per line. With onPick the lines are
// buttons: pick a winner, pick it again to follow mod order.
function modStack (mods, winner, pinned, onPick) {
  return h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start' } },
    mods.map(m => {
      if (!onPick) return h('div', { key: m.id, style: { padding: '2px 0' } }, m.name)
      const wins = m.id === winner
      return h('button', {
        key: m.id,
        type: 'button',
        className: `btn btn-${wins ? 'primary' : 'default'}`,
        'aria-pressed': wins,
        onClick: () => onPick(wins && pinned ? '' : m.id),
        // Vortex's theme fills and indents buttons; only the winner may stand out
        style: { margin: '0 0 4px', textAlign: 'left', whiteSpace: 'normal', background: wins ? undefined : 'transparent' }
      }, m.name, wins
        ? h('span', { className: 'label label-success', style: { marginLeft: 10 } },
          pinned ? 'your pick' : 'wins by mod order')
        : null)
    }))
}

// Mods on the left, what happens to their shared files on the right
const entry = (key, left, ...right) => h('div', {
  key,
  style: { display: 'flex', flexWrap: 'wrap', gap: '8px 32px', padding: '12px 0', borderTop: rule }
},
h('div', { style: { flex: '1 1 260px', maxWidth: 460 } }, left),
h('div', { style: { flex: '2 1 320px', minWidth: 0 } }, ...right))

async function collect (merger) {
  await merger.load()
  const mods = await merger.enabledMods()
  return mods === null ? null : analyze(mods, merger.gameDir())
}

function Page ({ api, merger }) {
  const [data, setData] = React.useState(null)
  const [error, setError] = React.useState(null)
  const [, setVersion] = React.useState(0)
  const [deploying, setDeploying] = React.useState(false)

  const refresh = () => {
    setError(null)
    collect(merger).then(setData).catch(err => {
      log('warn', 'Jade Empire conflict page failed', err.stack)
      setError(err.message)
    })
  }
  React.useEffect(() => {
    refresh()
    api.events.on('did-deploy', refresh)
    return () => api.events.removeListener('did-deploy', refresh)
  }, [])

  const deploy = () => {
    setDeploying(true)
    api.events.emit('deploy-mods', err => {
      setDeploying(false)
      if (err) api.showErrorNotification('Deployment failed', err)
    })
  }

  const change = update => {
    update(merger.settings)
    setVersion(v => v + 1)
    merger.save()
      .then(() => api.store.dispatch(actions.setDeploymentNecessary(merger.gameId, true)))
      .catch(err => api.showErrorNotification('Could not save the merge choices', err))
  }

  const frame = (...body) => h(MainPage, null,
    h(MainPage.Header, null,
      button(deploying ? 'Deploying...' : 'Deploy mods', 'deploy', deploy, 'primary', deploying),
      button('Refresh', 'refresh', refresh)),
    h(MainPage.Body, null, h('div', { style: { height: '100%', overflow: 'auto', paddingRight: 8 } }, ...body)))

  if (error) return frame(h('div', { className: 'alert alert-danger' }, error))
  if (!data) return frame(h('p', null, 'Reading mods and game files...'))

  const { settings } = merger
  const mergeable = data.tables.filter(f => f.mergeable)
  const whole = data.tables.filter(f => !f.mergeable)

  const merged = groupBy(mergeable).map((group, i) => {
    const clashes = group.files.reduce((n, f) => n + f.settings.length, 0)
    return entry(i, modStack(group.mods),
      !settings.enabled ? label('danger', 'not merged, one mod wins')
        : clashes ? label('warning', `merged, ${clashes} to choose`) : label('success', 'merged'),
      fileList(shortNames(group.files)))
  })

  const rows = []
  for (const file of mergeable) {
    for (const s of file.settings) {
      const winner = s.owners[s.owners.length - 1]
      const chosen = settings.choices[file.key]?.[s.key]
      rows.push([
        h('span', null, h('b', null, `row ${s.key}`), h('br'), file.key),
        s.original ?? '(not in the game)',
        s.owners.map(o => h('div', { key: o.mod },
          h('span', { className: 'label label-primary', style: { marginRight: 6 } }, o.value), o.mod)),
        h('select', {
          className: 'form-control',
          value: chosen ?? '',
          disabled: !settings.enabled,
          onChange: event => {
            const value = event.target.value
            change(current => {
              const choices = current.choices[file.key] = { ...current.choices[file.key] }
              if (value === '') delete choices[s.key]
              else choices[s.key] = value
            })
          }
        },
        h('option', { value: '' }, `Mod order: ${winner.value} (${winner.mod})`),
        s.original !== undefined ? h('option', { value: s.original }, `Original: ${s.original}`) : null,
        s.owners.map(o => h('option', { key: o.mod, value: o.value }, `${o.value} (${o.mod})`)))
      ])
    }
  }

  const textures = groupBy(data.textures).map((group, i) => {
    const picks = new Set(group.files.map(f => settings.textures[f.key] || ''))
    const only = picks.size === 1 ? [...picks][0] : ''
    const pinned = group.mods.some(m => m.id === only)
    const winner = picks.size > 1 ? null : pinned ? only : group.mods[group.mods.length - 1].id
    const onPick = id => change(current => {
      for (const file of group.files) {
        if (id === '') delete current.textures[file.key]
        else current.textures[file.key] = id
      }
    })
    return entry(i, modStack(group.mods, winner, pinned, onPick),
      picks.size > 1 ? label('warning', 'files have different picks') : null,
      fileList(shortNames(group.files)))
  })

  const aside = groupBy(data.aside.map(a => ({ key: a.file, mods: a.mods.map(name => ({ id: name, name })) })))
    .map((group, i) => entry(i, modStack(group.mods), fileList(group.files.map(f => f.key))))

  const summary = [
    mergeable.length && count(mergeable.length, 'shared table'),
    mergeable.length && (rows.length ? count(rows.length, 'clashing value') : 'no clashing values'),
    count(data.textures.length, 'shared texture'),
    `${count(data.aside.length, 'game texture')} set aside`
  ].filter(Boolean).join(', ')

  return frame(
    h('p', { style: { fontSize: '1.15em', margin: '4px 0 12px' } }, summary),
    h('div', { style: { display: 'flex', alignItems: 'center', marginBottom: 8 } },
      h(Toggle, {
        checked: settings.enabled,
        onToggle: on => change(current => { current.enabled = on })
      }, 'Merge .2da tables when deploying')),
    settings.enabled !== merger.hidden
      ? h('div', { className: 'alert alert-warning' }, 'Restart Vortex so its conflict warnings match the merge setting.')
      : null,
    settings.enabled || !mergeable.length
      ? null
      : h('div', { className: 'alert alert-warning' }, 'Merging is off: one mod wins each whole table and the others\' changes are lost.'),
    rows.length
      ? panel('Values to choose', table(['Value', 'Original', 'Mods', 'Use'], rows))
      : null,
    textures.length
      ? panel('Shared textures',
        h('p', null, 'Choose whose pictures to use, then deploy. Choose the same mod again to follow mod order.'),
        textures)
      : null,
    merged.length
      ? panel(settings.enabled ? 'Merged tables' : 'Mods sharing tables',
        h('p', null, merger.hidden
          ? 'Vortex\'s own conflict warnings are hidden for .2da files.'
          : 'Vortex lists these as file conflicts because it compares file names only.'),
        merged)
      : null,
    whole.length
      ? panel('Tables that cannot be merged',
        h('p', null, 'Mod order decides the whole file.'),
        table(['File', 'Mods'], whole.map(f => [f.key, f.mods.map(m => m.name).join(', ')])))
      : null,
    aside.length
      ? panel('Game textures moved aside',
        h('p', null, 'The game prefers its own .txb to a mod\'s .tga, so these are kept in txb-set-aside while the mod is deployed.'),
        aside)
      : null,
    data.tables.length || data.textures.length || data.aside.length
      ? null
      : h('p', null, 'No two enabled mods share a table or a texture.'))
}

Page.collect = collect
module.exports = Page

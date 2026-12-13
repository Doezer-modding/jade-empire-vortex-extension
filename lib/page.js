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

// One row per set of mods that share files
function groupBy (files) {
  const groups = new Map()
  for (const file of files) {
    const key = file.mods.map(m => m.id).join('\n')
    if (!groups.has(key)) groups.set(key, { mods: file.mods, files: [] })
    groups.get(key).files.push(file)
  }
  return [...groups.values()]
}

const modNames = group => h('b', null, group.mods.map(m => m.name).join('  +  '))
const fileNames = group => h('span', null, `${group.files.length} file(s): `,
  h('span', { style: { opacity: 0.7 } }, group.files.map(f => f.key.split('/').pop()).join(', ')))
const label = (style, text) => h('span', { className: `label label-${style}` }, text)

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

  const merged = groupBy(mergeable).map(group => {
    const clashes = group.files.reduce((n, f) => n + f.settings.length, 0)
    return [modNames(group), fileNames(group),
      !settings.enabled ? label('danger', 'not merged, one mod wins')
        : clashes ? label('warning', `merged, ${clashes} to choose`) : label('success', 'merged')]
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

  const textures = groupBy(data.textures).map(group => {
    const picks = new Set(group.files.map(f => settings.textures[f.key] || ''))
    const last = group.mods[group.mods.length - 1]
    return [modNames(group), fileNames(group), h('select', {
      className: 'form-control',
      value: picks.size === 1 ? [...picks][0] : '',
      onChange: event => {
        const id = event.target.value
        change(current => {
          for (const file of group.files) {
            if (id === '') delete current.textures[file.key]
            else current.textures[file.key] = id
          }
        })
      }
    },
    h('option', { value: '' }, `Mod order: ${last.name}`),
    group.mods.map(m => h('option', { key: m.id, value: m.id }, m.name)))]
  })

  return frame(
    merged.length
      ? panel(settings.enabled ? 'Merged mods' : 'Mods sharing tables',
        h('p', null, (merger.hidden
          ? 'Vortex\'s own conflict warnings are hidden for .2da files. '
          : 'Vortex lists these as file conflicts because it compares file names only. ') +
          (settings.enabled ? 'Merged tables keep the changes of every mod listed, once deployed.' : '')),
        table(['Mods', 'Shared files', 'Result'], merged))
      : null,
    panel('Conflicting values',
      h('div', { style: { display: 'flex', alignItems: 'center', marginBottom: 8 } },
        h(Toggle, {
          checked: settings.enabled,
          onToggle: on => change(current => { current.enabled = on })
        }, 'Merge .2da tables when deploying')),
      settings.enabled !== merger.hidden
        ? h('div', { className: 'alert alert-warning' }, 'Restart Vortex so its conflict warnings match the merge setting.')
        : null,
      h('div', { className: settings.enabled ? 'alert alert-info' : 'alert alert-warning' },
        `${mergeable.length} table(s) are changed by several mods. ` +
        (settings.enabled
          ? 'Changes to different values are combined. Deploy to apply.'
          : 'Merging is off: one mod wins each whole table and the others\' changes are lost.')),
      rows.length
        ? table(['Value', 'Original', 'Mods', 'Use'], rows)
        : h('p', null, 'No value is set differently by two mods, so there is nothing for you to choose.'),
      whole.length
        ? h('div', null, h('h4', null, 'Cannot be merged (mod order decides the whole file)'),
          table(['File', 'Mods'], whole.map(f => [f.key, f.mods.map(m => m.name).join(', ')])))
        : null),
    panel('Shared textures',
      h('p', null, 'Textures are pictures and cannot be merged. Pick which mod\'s version to use, then deploy.'),
      textures.length
        ? table(['Mods', 'Shared files', 'Use'], textures)
        : h('p', null, 'No texture is shipped by two mods.'),
      data.aside.length
        ? h('div', null, h('h4', null, 'Game textures moved aside'),
          h('p', null, 'The game prefers its own .txb to a mod\'s .tga, so these are kept in txb-set-aside while the mod is deployed.'),
          table(['Game texture', 'Replaced by'], data.aside.map(a => [a.file, a.mods.join(', ')])))
        : null))
}

Page.collect = collect
module.exports = Page

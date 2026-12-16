// "Assistant" page: chat with Claude, with the context the user ticks
const React = require('react')
const { MainPage } = require('vortex-api')
const assistant = require('./assistant')
const markdown = require('./markdown')

const h = React.createElement
const SOURCES = [
  ['mods', 'Enabled mods and load order'],
  ['vortexLog', 'End of vortex.log'],
  ['gameLog', 'End of the game log (Logs/d3d.log)']
]
const fit = { height: 'auto', flex: '0 0 auto' }

// deps: { settings, mods(), readLog(key) }
function Page ({ deps }) {
  const links = assistant.feedbackLinks()
  const [config, setConfig] = React.useState({ provider: 'anthropic', baseUrl: assistant.PROVIDERS.anthropic.baseUrl, apiKey: '', model: assistant.DEFAULT_MODEL })
  const [sources, setSources] = React.useState({ mods: true, vortexLog: false, gameLog: false })
  const [history, setHistory] = React.useState([])
  const [draft, setDraft] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const [notice, setNotice] = React.useState('')
  const [review, setReview] = React.useState(true)
  const [pending, setPending] = React.useState(null)
  const [models, setModels] = React.useState(null)
  const [loadingModels, setLoadingModels] = React.useState(false)
  const mounted = React.useRef(true)

  React.useEffect(() => {
    mounted.current = true
    deps.settings.load().then(loaded => { if (mounted.current) setConfig(loaded) },
      err => setError(err.message))
    return () => { mounted.current = false }
  }, [])

  const save = async () => {
    try {
      await deps.settings.save(config)
      setNotice(deps.settings.encrypted
        ? 'Saved. The key is encrypted with your system keychain.'
        : 'Saved. This system offers no encryption: the key is stored as plain text in the Vortex data folder.')
    } catch (err) { setError(err.message) }
  }
  const refreshModels = async () => {
    setLoadingModels(true); setError(''); setNotice('')
    try {
      const list = await assistant.listModels({ provider: config.provider, baseUrl: config.baseUrl, apiKey: config.apiKey })
      if (mounted.current) { setModels(list); setNotice(`${list.length} models available from ${config.baseUrl}.`) }
    } catch (err) {
      if (mounted.current) setError(err.message)
    } finally {
      if (mounted.current) setLoadingModels(false)
    }
  }
  // `use` overrides the ticked sources for one-click analyses. Builds the exact request,
  // then either shows it for approval or sends it straight away.
  const prepare = async (message, use, label) => {
    const text = (message === undefined ? draft : message).trim()
    if (!text || busy) return
    const active = use || sources
    const next = [...history, { role: 'user', content: text, label }]
    setBusy(true); setError(''); setNotice('')
    try {
      const mods = active.mods ? await deps.mods() : []
      const context = await assistant.buildContext({ sources: active, mods, readLog: deps.readLog })
      const request = { provider: config.provider, baseUrl: config.baseUrl, apiKey: config.apiKey, model: config.model, history: next, context }
      const shown = assistant.preview(request)
      if (message === undefined) setDraft('')
      if (review) { setPending({ request, shown, next }); setBusy(false) } else await transmit(request, next)
    } catch (err) {
      if (mounted.current) { setError(err.message); setBusy(false) }
    }
  }
  const transmit = async (request, next) => {
    setPending(null); setHistory(next); setBusy(true); setError('')
    try {
      const answer = await assistant.ask(request)
      if (mounted.current) setHistory([...next, { role: 'assistant', content: answer || '(empty answer)' }])
    } catch (err) {
      if (mounted.current) setError(err.message)
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  const bubble = (entry, i) => h('div', {
    key: i,
    className: entry.role === 'user' ? 'well well-sm' : 'panel panel-default',
    style: { whiteSpace: entry.role === 'user' ? 'pre-wrap' : 'normal', overflowWrap: 'anywhere', padding: 10, margin: '8px 0', ...fit }
  }, entry.role === 'user' ? entry.label || entry.content : markdown(entry.content))

  return h(MainPage, null,
    h(MainPage.Header, null, h('h3', null, 'Assistant (prototype)')),
    h(MainPage.Body, null,
      h('div', { style: { maxWidth: 900, ...fit } },
        h('p', null, 'Pick an analysis and the assistant reads what it needs, or ask your own question. Nothing is sent before you click, and with "Review before sending" on you see the exact request first.'),
        h('details', { style: { marginBottom: 12 } },
          h('summary', null, 'Exactly what is sent, and to whom'),
          h('p', { style: { margin: '8px 0 4px' } }, 'Each click sends one HTTPS request to the AI provider at the base URL in Settings (' + (config.baseUrl || '-') + '). The provider receives:'),
          h('ul', null,
            h('li', null, 'Your API key (as the login header) and the model name.'),
            h('li', null, 'The assistant\'s instructions and the text of your question or analysis.'),
            h('li', null, 'The previous messages of this chat, including the answers, up to the last 20. "New chat" clears them.'),
            h('li', null, 'The mod list, if used: names as shown in Vortex and load order. No versions, no file paths, no mod files.'),
            h('li', null, 'The last 12 KB of vortex.log (debug lines left out; other games can still appear) and/or of the game logs (d3d.log, the graphics log), if used. Logs can contain file paths, mod names and your PC\'s settings. Only your Windows user name in paths is replaced; nothing else is removed.'),
            h('li', null, 'Separately, "Refresh models" sends only your API key to the same base URL to ask which models exist. No mod list, no logs, no chat.'),
            h('li', null, 'Technical data any web request carries, such as your IP address.')),
          h('p', { style: { margin: '4px 0' } }, 'Never sent: your saves, game files, other Vortex settings, or anything not listed above. Your API key is stored only on this PC. The provider\'s own policy decides how long it keeps what it receives.')),
        h('details', { open: !config.apiKey, style: { marginBottom: 12 } },
          h('summary', null, 'Settings'),
          h('label', { style: { display: 'block' } }, 'API format',
            h('select', { className: 'form-control', value: config.provider, onChange: e => { const provider = e.target.value; setConfig({ ...config, provider, baseUrl: assistant.PROVIDERS[provider].baseUrl, model: assistant.PROVIDERS[provider].model }) } },
              h('option', { value: 'anthropic' }, 'Anthropic (Messages API)'),
              h('option', { value: 'openai' }, 'OpenAI-compatible (OpenRouter, Ollama, LM Studio...)'))),
          h('label', { style: { display: 'block' } }, 'Base URL',
            h('input', { type: 'text', className: 'form-control', value: config.baseUrl, onChange: e => setConfig({ ...config, baseUrl: e.target.value }) })),
          h('label', { style: { display: 'block' } }, 'API key',
            h('input', { type: 'password', className: 'form-control', autoComplete: 'off', value: config.apiKey, onChange: e => setConfig({ ...config, apiKey: e.target.value }) })),
          h('label', { style: { display: 'block' } }, 'Model',
            h('input', { type: 'text', className: 'form-control', list: 'jade-models', value: config.model, onChange: e => setConfig({ ...config, model: e.target.value }) })),
          h('button', { className: 'btn btn-default', style: { marginTop: 4 }, disabled: loadingModels, onClick: refreshModels }, loadingModels ? 'Loading…' : 'Refresh models from this URL'),
          h('datalist', { id: 'jade-models' }, ...(models || assistant.SUGGESTED_MODELS[config.provider] || []).map(m => h('option', { key: m, value: m }))),
          h('button', { className: 'btn btn-default', style: { marginTop: 8 }, onClick: save }, 'Save')),
        h('div', { style: { marginBottom: 12, ...fit } },
          h('strong', { style: { display: 'block', marginBottom: 6 } }, 'One-click analysis'),
          ...assistant.PRESETS.map(preset => h('button', { key: preset.id, className: 'btn btn-default', style: { marginRight: 8, marginBottom: 8 }, disabled: busy || !config.apiKey && !/^http:/.test(config.baseUrl), title: `Sends: ${preset.hint}`, onClick: () => prepare(preset.prompt, preset.sources, preset.label) }, preset.label, h('small', { style: { display: 'block', opacity: 0.7 } }, preset.hint)))),
        h('div', { className: 'well well-sm', style: fit },
          h('strong', null, 'Context sent with your own questions'),
          ...SOURCES.map(([key, label]) => h('div', { key },
            h('label', null, h('input', { type: 'checkbox', checked: sources[key], onChange: e => setSources({ ...sources, [key]: e.target.checked }) }), ' ' + label)))),
        ...history.map(bubble),
        pending ? h('div', { className: 'panel panel-warning', style: { padding: 10, ...fit } },
          h('strong', null, `This will be sent to ${pending.shown.host}`),
          h('p', { style: { margin: '4px 0' } }, `POST ${pending.shown.url} with headers ${Object.entries(pending.shown.headers).map(([k, v]) => `${k}: ${v}`).join(', ') || '(none)'}`),
          h('pre', { style: { maxHeight: 260, overflow: 'auto', whiteSpace: 'pre-wrap' } }, pending.shown.text),
          h('button', { className: 'btn btn-primary', style: { marginRight: 8 }, onClick: () => transmit(pending.request, pending.next) }, 'Send'),
          h('button', { className: 'btn btn-default', onClick: () => setPending(null) }, 'Cancel')) : null,
        busy ? h('p', { role: 'status' }, 'Claude is thinking…') : null,
        error ? h('p', { role: 'alert', className: 'text-danger' }, error) : null,
        notice ? h('p', { role: 'status' }, notice) : null,
        h('textarea', { className: 'form-control', rows: 3, value: draft, placeholder: 'Or ask your own question, e.g. why does my retexture not show in game?', onChange: e => setDraft(e.target.value), onKeyDown: e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) prepare() } }),
        h('label', { style: { display: 'block', marginTop: 8 } }, h('input', { type: 'checkbox', checked: review, onChange: e => setReview(e.target.checked) }), ' Review before sending'),
        h('p', { style: { marginTop: 16, opacity: 0.8 }, className: 'text-muted' },
          'This assistant is an experiment. Is it useful to you? ',
          h('a', { href: '#', onClick: e => { e.preventDefault(); deps.open(links.feedback) } }, 'Tell us on GitHub'),
          ' or ',
          h('a', { href: '#', onClick: e => { e.preventDefault(); deps.open(links.bug) } }, 'report a bug on GitHub'), '.'),
        h('div', { style: { marginTop: 8 } },
          h('button', { className: 'btn btn-primary', style: { marginRight: 8 }, disabled: busy || !draft.trim(), onClick: () => prepare() }, 'Ask (Ctrl+Enter)'),
          h('button', { className: 'btn btn-default', disabled: busy || history.length === 0, onClick: () => setHistory([]) }, 'New chat')))))
}

module.exports = Page

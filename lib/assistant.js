// Assistant prototype: ask Claude about your setup. Plain Node, no Vortex imports,
// so it is testable offline. The user brings their own Anthropic API key; none is
// shipped, and nothing leaves the PC until they press Send.
const os = require('os')
const path = require('path')
const https = require('https')

const DEFAULT_MODEL = 'claude-haiku-5-5'
const API_VERSION = '2023-06-01'
const MAX_LOG_BYTES = 12 * 1024
const MAX_MODS = 300
const MAX_HISTORY = 20
const SETTINGS_FILE = 'jade-assistant.json'

const SYSTEM_PROMPT = [
  'You are the modding assistant built into the Vortex extension for Jade Empire: Special Edition.',
  'You help players diagnose crashes and startup problems, mods not showing in game (files belong in override/, movies/ or the game folder),',
  '.2da table conflicts, textures (the game prefers its own .txb over a .tga), and graphics wrappers such as ENB or d3d9.dll replacements.',
  'Use only the context supplied (mod list, log excerpts). If it is not enough, say what else you need instead of guessing.',
  'Be concise, answer in the language the user writes in, and give concrete steps. Never ask for the API key.'
].join(' ')

// One-click analyses: the extension writes the prompt and picks the context, so the
// user never has to. `sources` decides what is read and sent for that analysis.
const PRESETS = [
  {
    id: 'crash',
    label: 'Diagnose a crash',
    hint: 'Mods + both logs',
    sources: { mods: true, vortexLog: true, gameLog: true },
    prompt: 'My game crashes or will not start. From the logs and my mod list, find the most likely causes, ranked from most to least likely. For each one give the evidence (quote the log line or name the mod) and one concrete step to confirm or fix it. The game log only covers graphics; if the logs show no crash, say so.'
  },
  {
    id: 'mods',
    label: 'Review my mod list',
    hint: 'Mods only',
    sources: { mods: true, vortexLog: false, gameLog: false },
    prompt: 'Review my enabled mods and load order. Point out mods that usually conflict (same textures or .2da tables), anything that is unlikely to work together, and anything in the load order that looks wrong. Be specific and short; say nothing about mods that look fine.'
  },
  {
    id: 'log',
    label: 'Explain the game log',
    hint: 'Game log only',
    sources: { mods: false, vortexLog: false, gameLog: true },
    prompt: 'Explain what happened in this game log in plain language: did the game start and load correctly, and what are the real errors (ignore harmless warnings)? Quote the important lines.'
  },
  {
    id: 'vortex',
    label: 'Check Vortex problems',
    hint: 'Vortex + game logs',
    sources: { mods: false, vortexLog: true, gameLog: true },
    prompt: 'Look at the Vortex log and the game logs for problems that affect modding this game: failed installs, deployment errors, permission or path issues, and errors the game reports about mod files. The Vortex log covers every game, so ignore what concerns other games. Explain each in plain language with a fix.'
  }
]

// Feedback goes to GitHub issues (Discussions are off on the repository). The title is
// prefilled so feedback on the Assistant is easy to tell from other reports.
const ISSUES = 'https://github.com/Doezer-modding/jade-empire-vortex-extension/issues/new'
function feedbackLinks () {
  const link = (title, labels) => `${ISSUES}?title=${encodeURIComponent(title)}&labels=${labels}`
  return {
    feedback: link('Assistant feedback: ', 'feedback'),
    bug: link('Assistant bug: ', 'bug')
  }
}

// Hide the Windows/Unix user name in paths before anything is sent.
function redact (text, home = os.homedir()) {
  let out = String(text)
  // logs also write paths as JSON, with every backslash doubled
  for (const variant of new Set([home, home.replace(/\\/g, '/'), home.replace(/\//g, '\\'), home.replace(/\\/g, '\\\\')])) {
    if (variant) out = out.split(variant).join('~')
  }
  return out
    .replace(/([A-Za-z]:[\\/]+Users[\\/]+)[^\\/\s"']+/gi, '$1<user>')
    .replace(/\/home\/[^/\s"']+/g, '/home/<user>')
}

function tail (text, maxBytes = MAX_LOG_BYTES) {
  const buffer = Buffer.from(String(text), 'utf8')
  if (buffer.length <= maxBytes) return String(text)
  return '[...truncated...]\n' + buffer.subarray(buffer.length - maxBytes).toString('utf8')
}

// sources: { mods, vortexLog, gameLog } booleans ticked by the user.
// mods: [{ name }] of the enabled mods, load order. readLog(key) -> text | undefined.
async function buildContext ({ sources, mods = [], readLog }) {
  const parts = []
  if (sources.mods) {
    const list = mods.slice(0, MAX_MODS)
    parts.push(`## Enabled mods, in load order (${mods.length})\n` + (list.length
      ? list.map((mod, i) => `${i + 1}. ${mod.name}`).join('\n')
      : '(none)'))
  }
  for (const [key, title] of [['vortexLog', 'Vortex log (end)'], ['gameLog', 'Game log (end)']]) {
    if (!sources[key]) continue
    let text = await readLog(key)
    // Vortex's log covers every game and is mostly debug chatter
    if (text && key === 'vortexLog') text = text.split('\n').filter(line => !line.includes('[DEBG]')).join('\n')
    parts.push(`## ${title}\n` + (text ? '```\n' + redact(tail(text)) + '\n```' : '(not found)'))
  }
  return parts.join('\n\n')
}

function buildRequest ({ model = DEFAULT_MODEL, history, context }) {
  return {
    model,
    max_tokens: 2048,
    system: context ? `${SYSTEM_PROMPT}\n\n# Context supplied by the user\n${context}` : SYSTEM_PROMPT,
    messages: history.slice(-MAX_HISTORY).map(({ role, content }) => ({ role, content }))
  }
}

// Providers: 'anthropic' (Messages API) or 'openai' (Chat Completions, as served by
// OpenRouter, Ollama, LM Studio, vLLM...). baseUrl is the API root, e.g.
// https://openrouter.ai/api/v1 ; the endpoint path is appended here.
const PROVIDERS = {
  anthropic: { baseUrl: 'https://api.anthropic.com', path: '/v1/messages', model: DEFAULT_MODEL },
  openai: { baseUrl: 'https://openrouter.ai/api/v1', path: '/chat/completions', model: 'anthropic/claude-haiku-5-5' }
}

// Suggestions only: the model field stays free text
const SUGGESTED_MODELS = {
  anthropic: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
  openai: ['anthropic/claude-haiku-5-5', 'openai/gpt-5.6-luna']
}

function endpoint (provider, baseUrl) {
  const spec = PROVIDERS[provider]
  if (!spec) throw new Error(`Unknown API format: ${provider}`)
  let url
  try { url = new URL((baseUrl || spec.baseUrl).trim().replace(/\/+$/, '') + spec.path) } catch (err) { throw new Error('The API base URL is not valid.') }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('The API base URL must use https (http is only allowed for localhost).')
  }
  return url
}

function buildBody ({ provider = 'anthropic', model, history, context }) {
  const request = buildRequest({ model: model || PROVIDERS[provider].model, history, context })
  if (provider === 'anthropic') return request
  const { system, messages, ...rest } = request
  return { ...rest, messages: [{ role: 'system', content: system }, ...messages] }
}

// Node http(s) rather than fetch: no CORS, and it always exists in Vortex's Electron.
function call (method, url, headers, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body)
    const client = url.protocol === 'http:' ? require('http') : https
    const request = client.request(url, {
      // a fresh connection each time: a kept-alive one the server dropped fails with ECONNRESET
      agent: false,
      method,
      headers: body === undefined ? headers : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), ...headers },
      timeout: 60000
    }, response => {
      const chunks = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8') }))
    })
    request.on('timeout', () => request.destroy(new Error('The request to the API timed out.')))
    request.on('error', err => reject(err.code === 'ECONNRESET'
      ? new Error(`The connection to ${url.host} was cut (ECONNRESET). Try again; if it persists, check your antivirus, firewall or VPN.`)
      : err))
    request.end(body === undefined ? undefined : payload)
  })
}
const post = (url, headers, body) => call('POST', url, headers, body)
const get = (url, headers) => call('GET', url, headers)

function parseAnswer (provider, data) {
  if (provider === 'anthropic') {
    return (data.content || []).filter(block => block.type === 'text').map(block => block.text).join('\n').trim()
  }
  const content = data.choices?.[0]?.message?.content
  return (Array.isArray(content) ? content.map(part => part.text || '').join('\n') : content || '').trim()
}

// Exactly what ask() will transmit, for the preview: URL, headers (key masked) and JSON body.
function preview ({ provider = 'anthropic', baseUrl, apiKey, model, history, context }) {
  const url = endpoint(provider, baseUrl)
  const mask = apiKey ? `${apiKey.slice(0, 4)}…(${apiKey.length} characters, hidden)` : '(none)'
  const headers = provider === 'anthropic'
    ? { 'x-api-key': mask, 'anthropic-version': API_VERSION }
    : (apiKey ? { authorization: `Bearer ${mask}` } : {})
  const body = buildBody({ provider, model, history, context })
  return { url: url.href, host: url.host, headers, body, text: JSON.stringify(body, null, 2) }
}

// Asks the provider which models the key can use: GET <base>/v1/models (Anthropic) or
// <base>/models (OpenAI-compatible). Sends only the key, never any context. OpenRouter
// and local servers answer without a key; the others need one.
async function listModels ({ provider = 'anthropic', baseUrl, apiKey, fetch = get }) {
  const url = endpoint(provider, baseUrl)
  url.pathname = url.pathname.replace(/\/(v1\/messages|chat\/completions)$/, provider === 'anthropic' ? '/v1/models' : '/models')
  url.search = provider === 'anthropic' ? '?limit=1000' : ''
  const headers = provider === 'anthropic'
    ? { 'x-api-key': apiKey || '', 'anthropic-version': API_VERSION }
    : (apiKey ? { authorization: `Bearer ${apiKey}` } : {})
  const { status, body } = await fetch(url, headers)
  let data
  try { data = JSON.parse(body) } catch (err) { throw new Error(`${url.host} did not return a model list (HTTP ${status}).`) }
  if (status >= 400) {
    const detail = data?.error?.message || (typeof data?.error === 'string' ? data.error : 'unknown error')
    throw new Error(status === 401 || status === 403
      ? `${url.host} refused the request (HTTP ${status}). This provider needs a valid API key to list models.`
      : `Could not list models from ${url.host} (HTTP ${status}): ${detail}`)
  }
  const ids = (Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [])
    .map(entry => typeof entry === 'string' ? entry : entry.id || entry.name).filter(Boolean)
  if (!ids.length) throw new Error(`${url.host} returned an empty model list.`)
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b))
}

async function ask ({ provider = 'anthropic', baseUrl, apiKey, model, history, context, send = post }) {
  const url = endpoint(provider, baseUrl)
  if (!apiKey && !(url.protocol === 'http:')) throw new Error('Add your API key first.')
  const headers = provider === 'anthropic'
    ? { 'x-api-key': apiKey, 'anthropic-version': API_VERSION }
    : (apiKey ? { authorization: `Bearer ${apiKey}` } : {})
  const { status, body } = await send(url, headers, buildBody({ provider, model, history, context }))
  let data
  try { data = JSON.parse(body) } catch (err) { throw new Error(`Unexpected response from ${url.host} (HTTP ${status}).`) }
  if (status >= 400) {
    const detail = data?.error?.message || (typeof data?.error === 'string' ? data.error : 'unknown error')
    throw new Error(status === 401
      ? 'The API key was rejected (HTTP 401). Check it in the settings.'
      : `API error from ${url.host} (HTTP ${status}): ${detail}`)
  }
  return parseAnswer(provider, data)
}

// Key file in Vortex's user data folder; encrypted with the OS keychain when Electron offers it.
function settingsStore (fs, directory, safeStorage) {
  const file = path.join(directory, SETTINGS_FILE)
  const encrypt = safeStorage?.isEncryptionAvailable?.() === true
  return {
    encrypted: encrypt,
    async load () {
      try {
        const data = JSON.parse(await fs.readFile(file, 'utf8'))
        const apiKey = !data.apiKey ? ''
          : data.encrypted ? safeStorage.decryptString(Buffer.from(data.apiKey, 'base64')) : data.apiKey
        const provider = PROVIDERS[data.provider] ? data.provider : 'anthropic'
        return { provider, baseUrl: data.baseUrl || PROVIDERS[provider].baseUrl, apiKey, model: data.model || PROVIDERS[provider].model }
      } catch (err) {
        if (err.code === 'ENOENT') return { provider: 'anthropic', baseUrl: PROVIDERS.anthropic.baseUrl, apiKey: '', model: DEFAULT_MODEL }
        throw err
      }
    },
    async save ({ provider, baseUrl, apiKey, model }) {
      const stored = apiKey && encrypt ? safeStorage.encryptString(apiKey).toString('base64') : apiKey
      await fs.writeFile(file, JSON.stringify({ provider, baseUrl, apiKey: stored, encrypted: Boolean(apiKey && encrypt), model }), 'utf8')
    }
  }
}

module.exports = { listModels, preview, feedbackLinks, PRESETS, SUGGESTED_MODELS, ask, buildBody, endpoint, PROVIDERS, buildContext, buildRequest, settingsStore, redact, tail, DEFAULT_MODEL, SYSTEM_PROMPT }

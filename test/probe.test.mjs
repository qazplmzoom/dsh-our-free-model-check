import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULTS,
  STATUS,
  formatReport,
  normalizeOptions,
  parseOptionsString,
  probeAll,
  probeOne,
} from '../src/probe.js'

function fakeLlm(behaviors, { providers } = {}) {
  const providerList = providers ?? [
    { id: 'our-free-model', name: 'Our Free Model' },
    { id: 'our-free-model-region', name: 'Our Free Model · region-limited' },
    { id: 'unrelated-provider', name: 'Other' },
  ]
  const modelRows = Object.keys(behaviors).map(id => ({ provider: 'our-free-model', id, name: `Display ${id}` }))
  return {
    listProviders() { return providerList },
    async listModels(provider) {
      if (provider === 'our-free-model') return modelRows
      if (provider === 'our-free-model-region') return [{ provider, id: 'region-only', name: 'Region Only' }]
      return []
    },
    async resolveModelInfo() {
      return { reasoning: { efforts: [{ id: 'disabled' }, { id: 'low' }, { id: 'high' }] } }
    },
    stream(options) {
      const behavior = behaviors[options.model] ?? 'ok'
      return (async function* generate() {
        if (behavior === 'ok') {
          yield { type: 'text-delta', text: 'pong' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        } else if (behavior === 'rate') {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'RATE_LIMIT', message: 'Free usage limit reached. Free models work in OpenCode' } } }
        } else if (behavior === 'region') {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'REGION_BLOCKED', message: 'This model is not available in your country' } } }
        } else if (behavior === 'unavailable') {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'SERVER', message: 'Model is unavailable' } } }
        } else if (behavior === 'transport') {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'TRANSPORT', message: 'fetch failed — Connect Timeout Error' } } }
        } else if (behavior === 'throw') {
          throw Object.assign(new Error('no such model'), { code: 'SERVER' })
        } else if (behavior === 'toolonly') {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'CLIENT', message: "The toolcall model requires a non-empty 'tools' array; it can only respond with a tool choice" } } }
        } else if (behavior === 'providererror') {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'CLIENT', message: 'Provider returned error' } } }
        } else if (behavior === 'slow') {
          await new Promise(resolve => {
            if (options.signal?.aborted) return resolve()
            options.signal?.addEventListener('abort', resolve, { once: true })
          })
          yield { type: 'finish', reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'request aborted' } } }
        } else {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'SERVER', message: 'unknown' } } }
        }
      })()
    },
  }
}

test('normalizeOptions applies defaults and clamps', () => {
  assert.deepEqual(normalizeOptions(), {
    timeoutMs: DEFAULTS.timeoutMs,
    concurrency: DEFAULTS.concurrency,
    budgetMs: DEFAULTS.budgetMs,
  })
  assert.equal(normalizeOptions({ timeoutMs: 1 }).timeoutMs, 5000)
  assert.equal(normalizeOptions({ concurrency: 100 }).concurrency, 8)
  assert.equal(normalizeOptions({ concurrency: 0 }).concurrency, 1)
})

test('parseOptionsString reads timeout and concurrency tokens', () => {
  assert.deepEqual(parseOptionsString('timeout=30 concurrency=4'), { timeoutMs: 30000, concurrency: 4 })
  assert.deepEqual(parseOptionsString('timeoutSec=10 c=2 ignored'), { timeoutMs: 10000, concurrency: 2 })
  assert.deepEqual(parseOptionsString(''), {})
})

test('probeAll classifies models and only inspects Our Free Model providers', async () => {
  const behaviors = {
    'ok-model': 'ok',
    'rate-model': 'rate',
    'unavailable-model': 'unavailable',
    'transport-model': 'transport',
    'throw-model': 'throw',
    'toolonly-model': 'toolonly',
    'providererror-model': 'providererror',
  }
  const llm = fakeLlm(behaviors)
  const report = await probeAll(llm, { timeoutMs: 5000, concurrency: 4, budgetMs: 30000 })

  assert.equal(report.total, 8) // 7 fake behaviors + region-only
  assert.equal(report.availableCount, 2)
  const byId = Object.fromEntries(report.models.map(item => [item.id, item]))
  assert.equal(byId['ok-model'].status, STATUS.available)
  assert.equal(byId['rate-model'].status, STATUS.rateLimited)
  assert.equal(byId['unavailable-model'].status, STATUS.unavailable)
  assert.equal(byId['transport-model'].status, STATUS.network)
  assert.equal(byId['throw-model'].status, STATUS.unavailable)
  assert.equal(byId['toolonly-model'].status, STATUS.toolOnly)
  assert.equal(byId['providererror-model'].status, STATUS.server)
  assert.equal(byId['region-only'].status, STATUS.available)
  assert.equal(byId['ok-model'].providerName, 'Our Free Model')
  assert.equal(byId['region-only'].providerName, 'Our Free Model · region-limited')
  assert.equal(byId['ok-model'].effort, 'low') // never probe with an off rung
})

test('probeOne timeout aborts and reports timeout', async () => {
  const llm = fakeLlm({ 'slow-model': 'slow' })
  const result = await probeOne(llm, { provider: 'our-free-model', providerName: 'Our Free Model', id: 'slow-model', name: 'Slow' }, { timeoutMs: 80 })
  assert.equal(result.status, STATUS.timeout)
  assert.equal(result.code, 'TIMEOUT')
})

test('formatReport renders sections and available models', async () => {
  const report = await probeAll(fakeLlm({ 'ok-model': 'ok', 'rate-model': 'rate' }), { timeoutMs: 5000, concurrency: 3, budgetMs: 30000 })
  const text = formatReport(report)
  assert.match(text, /当前可用/)
  assert.match(text, /Display ok-model/)
  assert.match(text, /暂时不可用/)
  assert.match(text, /限流\/额度用尽/)
  assert.match(text, /检测说明/)
})

test('apply registers the tool, slash command and web API', async () => {
  const { apply } = await import('../index.js')
  const llm = fakeLlm({ 'ok-model': 'ok' })
  const tools = []
  const commands = []
  const apiRoutes = []
  const ctx = {
    llm,
    effect(fn) { return fn() },
    get() { return undefined },
    tools: { register(definition) { tools.push(definition); return () => {} } },
    inject(names, callback) {
      if (names.length === 1 && names[0] === 'commands') {
        const commandsCtx = {
          effect(fn) { return fn() },
          commands: { register(definition) { commands.push(definition); return () => {} } },
        }
        return callback(commandsCtx)
      }
      if (names.length === 1 && names[0] === 'webServer') {
        const webServerCtx = {
          effect(fn) { return fn() },
          webServer: { register(route) { apiRoutes.push(route); return () => {} } },
        }
        return callback(webServerCtx)
      }
      assert.fail(`unexpected inject(${JSON.stringify(names)})`)
    },
  }
  apply(ctx)

  assert.equal(tools.length, 1)
  assert.equal(tools[0].name, 'test_our_free_models')
  assert.equal(typeof tools[0].execute, 'function')
  const value = await tools[0].execute({}, { signal: undefined })
  assert.equal(value.availableCount, 2) // ok-model + region-only default behavior
  const rendered = tools[0].output.render({}, value)
  assert.match(rendered[0].text, /当前可用/)

  assert.equal(commands.length, 1)
  assert.equal(commands[0].name, 'our-free-models')
  const result = await commands[0].handler({ rawInput: 'timeout=5 concurrency=2' })
  assert.equal(result.kind, 'success')
  assert.match(result.text, /当前可用/)

  // The free-model-check web API is mounted under /api/our-free-model-check
  // and protected by the same request fence as the rest of the app.
  assert.equal(apiRoutes.length, 1)
  assert.equal(apiRoutes[0].kind, 'prefix')
  assert.equal(apiRoutes[0].path, '/api/our-free-model-check')
  assert.equal(typeof apiRoutes[0].handler, 'function')

  const invoke = (method, url, host = '127.0.0.1:3000') => {
    let status
    let headers
    let body
    const req = { method, url, headers: { host } }
    const res = {
      writeHead(code, nextHeaders) { status = code; headers = nextHeaders; return this },
      end(data) { body = data; return this },
    }
    apiRoutes[0].handler(req, res)
    return { status, headers, body: body === undefined ? undefined : JSON.parse(body) }
  }

  const idle = invoke('GET', '/api/our-free-model-check/status')
  assert.equal(idle.status, 200)
  assert.equal(idle.body.status, 'idle')
  assert.match(idle.headers['content-type'], /application\/json/)

  const forbidden = invoke('GET', '/api/our-free-model-check/status', 'evil.example')
  assert.equal(forbidden.status, 403)
  assert.equal(forbidden.body.error, 'forbidden')
})

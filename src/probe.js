/**
 * Core availability probing for the Our Free Model plugin.
 *
 * The advertised model list is read through the host LLM service's provider
 * catalog (`our-free-model` / `our-free-model-region`), then every model gets a
 * minimal streaming request through the same `ctx.llm.stream` path a normal
 * turn uses. Using the host service keeps every lane, credential, endpoint and
 * wire translation exactly as the Our Free Model plugin implements it.
 *
 * @module dsh-our-free-model-check/probe
 */

import { randomUUID } from 'node:crypto'

/** Provider routes registered by the dsh-our-free-model adapter. */
export const TARGET_PROVIDERS = Object.freeze(['our-free-model', 'our-free-model-region'])

export const DEFAULTS = Object.freeze({
  timeoutMs: 20_000,
  concurrency: 3,
  budgetMs: 240_000,
})

export const STATUS = Object.freeze({
  available: 'available',
  rateLimited: 'rate_limited',
  timeout: 'timeout',
  network: 'network_error',
  server: 'server_error',
  empty: 'empty_response',
  regionBlocked: 'region_blocked',
  unavailable: 'unavailable',
  disabled: 'disabled',
  auth: 'auth_error',
  noAdapter: 'no_adapter',
  error: 'error',
  toolOnly: 'tool_only',
  skipped: 'skipped',
})

const STATUS_LABELS = {
  [STATUS.available]: '可用',
  [STATUS.rateLimited]: '限流/额度用尽',
  [STATUS.timeout]: '请求超时',
  [STATUS.network]: '网络连接失败',
  [STATUS.server]: '上游服务错误',
  [STATUS.empty]: '空响应',
  [STATUS.regionBlocked]: '地区受限',
  [STATUS.unavailable]: '模型不可用',
  [STATUS.disabled]: '插件已停用',
  [STATUS.auth]: '认证/权限问题',
  [STATUS.noAdapter]: '提供方未注册',
  [STATUS.error]: '其他错误',
  [STATUS.toolOnly]: '仅支持工具调用',
  [STATUS.skipped]: '未测试',
}

const TRANSIENT_STATUSES = new Set([
  STATUS.rateLimited,
  STATUS.timeout,
  STATUS.network,
  STATUS.server,
  STATUS.empty,
])

const SESSION_ID = 'our-free-model-check'
const PROBE_PROMPT = 'ping'

function clampInt(value, min, max, fallback) {
  if (typeof value === 'string' && value.trim() !== '') value = Number(value)
  if (!Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(value)))
}

/** Normalize user-provided probe options into safe bounds. */
export function normalizeOptions(options = {}) {
  const timeoutRaw = options.timeoutMs ?? (options.timeoutSec === undefined ? undefined : Number(options.timeoutSec) * 1000)
  const timeoutMs = clampInt(timeoutRaw, 5000, 60_000, DEFAULTS.timeoutMs)
  const concurrency = clampInt(options.concurrency, 1, 8, DEFAULTS.concurrency)
  const budgetMs = clampInt(options.budgetMs, 30_000, 270_000, DEFAULTS.budgetMs)
  return { timeoutMs, concurrency, budgetMs }
}

/**
 * Parse slash-command input such as `timeout=30 concurrency=4`.
 * Unknown tokens are ignored.
 */
export function parseOptionsString(rawInput) {
  const out = {}
  const text = String(rawInput ?? '').trim()
  if (text === '') return out
  for (const token of text.split(/\s+/)) {
    const match = /^(timeout|timeoutSec|timeout-sec|concurrency|c)=([0-9]+)$/i.exec(token)
    if (match === null) continue
    const key = match[1].toLowerCase()
    const value = Number(match[2])
    if (key === 'timeout' || key === 'timeoutsec' || key === 'timeout-sec') out.timeoutMs = value * 1000
    else out.concurrency = value
  }
  return out
}

function errorText(error) {
  return typeof error?.message === 'string' && error.message !== '' ? error.message : String(error ?? '未知错误')
}

function truncate(value, max = 180) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function formatDuration(ms) {
  const seconds = Math.max(0, ms) / 1000
  return seconds >= 60 ? `${Math.floor(seconds / 60)}分${Math.round(seconds % 60)}秒` : `${seconds.toFixed(1)}秒`
}

/**
 * Read the models currently advertised by the Our Free Model provider routes.
 * @param {object} llm - host LLM service (`ctx.llm`)
 */
export async function discoverModels(llm) {
  const providerErrors = []
  let providers
  try {
    const listed = await llm.listProviders()
    providers = Array.isArray(listed) ? listed : []
  } catch (error) {
    return { models: [], providerErrors: [{ provider: '*', message: truncate(errorText(error)) }], providerCount: 0 }
  }
  const targets = providers.filter(provider => provider !== null && typeof provider === 'object'
    && typeof provider.id === 'string' && TARGET_PROVIDERS.includes(provider.id))
  const models = []
  const seen = new Set()
  for (const provider of targets) {
    let rows
    try {
      rows = await llm.listModels(provider.id)
    } catch (error) {
      providerErrors.push({ provider: provider.id, message: truncate(errorText(error)) })
      continue
    }
    for (const row of Array.isArray(rows) ? rows : []) {
      if (row === null || typeof row !== 'object' || typeof row.id !== 'string' || row.id === '') continue
      const key = `${provider.id}\u0000${row.id}`
      if (seen.has(key)) continue
      seen.add(key)
      models.push({
        provider: provider.id,
        providerName: typeof provider.name === 'string' && provider.name !== '' ? provider.name : provider.id,
        id: row.id,
        name: typeof row.name === 'string' && row.name !== '' ? row.name : row.id,
      })
    }
  }
  return { models, providerErrors, providerCount: targets.length }
}

/**
 * Pick a cheap declared reasoning effort, so probes stay small and fast.
 *
 * Deliberately avoids the off rung: several Kilo endpoints declare `disabled`
 * yet reject it with "Reasoning is mandatory ... cannot be disabled", which
 * would report a usable model as broken. A low rung keeps thinking enabled
 * and is accepted everywhere the plugins verified.
 */
function chooseEffort(efforts) {
  if (!Array.isArray(efforts) || efforts.length === 0) return undefined
  const ids = efforts.map(effort => effort?.id).filter(id => typeof id === 'string' && id !== '')
  if (ids.length === 0) return undefined
  for (const id of ['light', 'minimal', 'low', 'medium']) if (ids.includes(id)) return id
  const enabled = ids.find(id => id !== 'disabled' && id !== 'off' && id !== 'none')
  return enabled ?? ids[0]
}

/** Map one failure (thrown error or stream finish failure) onto a verdict. */
export function classifyError(error, latencyMs = 0) {
  const code = String(error?.code ?? error?.name ?? '').toUpperCase()
  const message = truncate(error?.message ?? String(error ?? ''))
  const text = message.toLowerCase()
  const numericStatus = Number(error?.status)
  const status = Number.isFinite(numericStatus) ? numericStatus : undefined
  const verdict = (verdictStatus) => ({ status: verdictStatus, code, detail: message || '未知错误', latencyMs })

  if (code === 'REGION_BLOCKED' || /not available in your country|region.?block|region.?limited|unsupported country|country.*not supported/.test(text)) {
    return verdict(STATUS.regionBlocked)
  }
  if (/RATE_LIMIT|QUOTA|ACCOUNT_QUOTA|BILLING/.test(code) || /rate.?limit|too many requests|usage limit|quota|额度/.test(text)) {
    return verdict(STATUS.rateLimited)
  }
  if (code === 'CONFIG_DISABLED' || /our free model is switched off/.test(text)) return verdict(STATUS.disabled)
  if (/requires a non-empty ['"]?tools['"]? array|only respond with a tool choice|requires.*tool choice/.test(text)) {
    return verdict(STATUS.toolOnly)
  }
  if (/model is unavailable|not supported|no such model|unknown model|invalid model|does not serve|not served by this channel|not on the free pool/.test(text)) {
    return verdict(STATUS.unavailable)
  }
  if (/AUTH|CREDENTIAL|PERMISSION|UNAUTHORIZED|FORBIDDEN/.test(code) || status === 401 || status === 403) {
    return verdict(STATUS.auth)
  }
  if (code === 'NO_ADAPTER') return verdict(STATUS.noAdapter)
  if (code === 'EMPTY_RESPONSE' || /empty response|no body/.test(text)) return verdict(STATUS.empty)
  if (code === 'TRANSPORT' || code === 'STREAM_CUT' || /fetch failed|connect timeout|econnrefused|enotfound|socket hang|network/.test(text)) {
    return verdict(STATUS.network)
  }
  if (code === 'TIMEOUT' || /timed out|timeout/.test(text)) return verdict(STATUS.timeout)
  if (code === 'SERVER' || (status !== undefined && status >= 500)
    || /provider returned error|provider error|upstream.*(error|fail)|internal server error/.test(text)) {
    return verdict(STATUS.server)
  }
  return verdict(STATUS.error)
}

/**
 * Probe one model with the smallest request the host adapter will send.
 *
 * The probe races the host stream against its own deadline so a stream that
 * ignores cancellation can never hang the whole check.
 */
export async function probeOne(llm, model, { timeoutMs = DEFAULTS.timeoutMs, signal } = {}) {
  const started = Date.now()
  const controller = new AbortController()
  let timedOut = false
  let callerAborted = false

  const onCallerAbort = () => {
    callerAborted = true
    controller.abort(signal?.reason)
  }
  if (signal?.aborted === true) onCallerAbort()
  else signal?.addEventListener?.('abort', onCallerAbort, { once: true })

  let timer
  let resolveTimeout
  const timeoutPromise = new Promise(resolve => { resolveTimeout = resolve })
  timer = setTimeout(() => {
    timedOut = true
    controller.abort(new Error('probe timed out'))
    resolveTimeout({ __timeout__: true })
  }, Math.max(1, timeoutMs))
  timer.unref?.()

  const consume = (async () => {
    let chosenEffort
    try {
      const info = await llm.resolveModelInfo?.(model.provider, model.id, controller.signal)
      chosenEffort = chooseEffort(info?.reasoning?.efforts)
    } catch {
      // Capability lookup is optional; probe with the model's default effort.
    }
    if (controller.signal.aborted) return { __aborted__: true }

    let finishReason = null
    let streamError = null
    let textChars = 0
    let reasoningChars = 0

    const stream = llm.stream({
      provider: model.provider,
      model: model.id,
      sessionId: SESSION_ID,
      messages: [{
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: PROBE_PROMPT }],
        source: { kind: 'plugin:our-free-model-check' },
      }],
      maxTokens: 16,
      ...(chosenEffort === undefined ? {} : { reasoningEffort: chosenEffort }),
      signal: controller.signal,
    })

    for await (const chunk of stream) {
      if (chunk === null || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta') {
        if (typeof chunk.text === 'string') textChars += chunk.text.length
      } else if (chunk.type === 'reasoning-delta') {
        if (typeof chunk.text === 'string') reasoningChars += chunk.text.length
      } else if (chunk.type === 'finish') {
        finishReason = chunk.reason ?? null
      } else if (chunk.type === 'error') {
        streamError = chunk.error ?? chunk.message ?? { message: 'stream error' }
      }
      if (controller.signal.aborted) break
    }
    return { finishReason, streamError, textChars, reasoningChars, effort: chosenEffort }
  })().catch(error => ({ thrown: error }))

  let raced
  try {
    raced = await Promise.race([
      consume.then(value => ({ value })),
      timeoutPromise.then(value => ({ timeout: value })),
    ])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener?.('abort', onCallerAbort)
  }

  const latencyMs = Date.now() - started
  if (timedOut || raced?.timeout !== undefined) {
    return {
      status: STATUS.timeout,
      code: 'TIMEOUT',
      detail: `测试请求超过 ${Math.round(timeoutMs / 1000)} 秒未完成`,
      latencyMs,
    }
  }
  if (callerAborted || signal?.aborted === true) {
    return { status: STATUS.skipped, code: 'ABORTED', detail: '检测被取消', latencyMs }
  }
  const outcome = raced?.value
  if (outcome === undefined) {
    return { status: STATUS.error, code: 'NO_RESULT', detail: '检测没有返回结果', latencyMs }
  }
  if (outcome.thrown !== undefined) return classifyError(outcome.thrown, latencyMs)
  if (outcome.__aborted__) return { status: STATUS.error, code: 'ABORTED', detail: '请求被中止', latencyMs }
  if (outcome.streamError !== null && outcome.streamError !== undefined) return classifyError(outcome.streamError, latencyMs)
  if (!outcome.finishReason) {
    return { status: STATUS.error, code: 'NO_FINISH', detail: '响应流结束但没有收到 finish 状态', latencyMs }
  }
  if (outcome.finishReason.kind === 'error') return classifyError(outcome.finishReason.failure, latencyMs)
  if (outcome.finishReason.kind === 'aborted') {
    return {
      status: STATUS.error,
      code: 'ABORTED',
      detail: truncate(outcome.finishReason.failure?.message ?? '请求被中止'),
      latencyMs,
    }
  }
  return {
    status: STATUS.available,
    code: '',
    detail: '',
    latencyMs,
    effort: outcome.effort,
    finishKind: outcome.finishReason.kind ?? 'stop',
  }
}

/**
 * Probe every model currently advertised by the Our Free Model providers.
 *
 * @param {object} llm - host LLM service
 * @param {{ timeoutMs?: number, concurrency?: number, budgetMs?: number, signal?: AbortSignal, onProgress?: (progress: object) => void }} [options]
 */
export async function probeAll(llm, options = {}) {
  const opts = normalizeOptions(options)
  const checkedAt = new Date().toISOString()
  const startedAt = Date.now()
  const { models, providerErrors, providerCount } = await discoverModels(llm)
  const results = new Array(models.length)
  let cursor = 0
  let done = 0
  let budgetExhausted = false

  const worker = async () => {
    while (true) {
      if (options.signal?.aborted === true) return
      if (cursor >= models.length) return
      const remaining = opts.budgetMs - (Date.now() - startedAt)
      if (remaining <= 0) {
        budgetExhausted = true
        return
      }
      const index = cursor++
      const model = models[index]
      try {
        const result = await probeOne(llm, model, {
          timeoutMs: Math.max(1000, Math.min(opts.timeoutMs, remaining)),
          signal: options.signal,
        })
        results[index] = { ...model, ...result }
      } catch (error) {
        results[index] = {
          ...model,
          status: STATUS.error,
          code: String(error?.code ?? ''),
          detail: truncate(errorText(error)),
          latencyMs: 0,
        }
      }
      done += 1
      try { options.onProgress?.({ done, total: models.length, result: results[index] }) } catch { /* ignore observer errors */ }
    }
  }

  const workers = Math.max(1, Math.min(opts.concurrency, models.length || 1))
  await Promise.all(Array.from({ length: workers }, () => worker()))

  const aborted = options.signal?.aborted === true
  for (let index = 0; index < models.length; index += 1) {
    if (results[index] !== undefined) continue
    results[index] = {
      ...models[index],
      status: STATUS.skipped,
      code: aborted ? 'ABORTED' : 'BUDGET_EXHAUSTED',
      detail: aborted
        ? '检测被取消，未测试'
        : `未测试：达到本次检测总时限（约 ${Math.round(opts.budgetMs / 1000)} 秒）`,
      latencyMs: 0,
    }
  }

  const durationMs = Date.now() - startedAt
  const available = results
    .filter(item => item.status === STATUS.available)
    .sort((a, b) => a.latencyMs - b.latencyMs)
  const transient = results.filter(item => TRANSIENT_STATUSES.has(item.status))
  const blocked = results.filter(item => item.status !== STATUS.available && !TRANSIENT_STATUSES.has(item.status))

  return {
    checkedAt,
    durationMs,
    options: { timeoutMs: opts.timeoutMs, concurrency: opts.concurrency, budgetMs: opts.budgetMs },
    providerCount,
    total: models.length,
    availableCount: available.length,
    models: results,
    available,
    transient,
    blocked,
    providerErrors,
    budgetExhausted,
  }
}

function itemLine(item, withLabel) {
  const label = withLabel ? `[${STATUS_LABELS[item.status] ?? item.status}] ` : ''
  const detail = item.detail !== '' ? ` — ${truncate(item.detail, 180)}` : ''
  const latency = item.latencyMs > 0 ? ` · ${(item.latencyMs / 1000).toFixed(1)}s` : ''
  return `- ${label}**${item.name}**（\`${item.id}\`） · ${item.providerName}${latency}${detail}`
}

/** Human-readable report for tool output and the slash command. */
export function formatReport(report) {
  const lines = []
  lines.push(`检测完成：共 ${report.total} 个模型，当前可用 ${report.availableCount} 个。`)
  lines.push(`耗时 ${formatDuration(report.durationMs)}，并发 ${report.options.concurrency}，单模型超时 ${Math.round(report.options.timeoutMs / 1000)} 秒。`)

  if (Array.isArray(report.providerErrors) && report.providerErrors.length > 0) {
    lines.push('', '获取模型列表时出错：')
    for (const error of report.providerErrors) lines.push(`- ${error.provider}: ${truncate(error.message, 180)}`)
  }

  if (report.total === 0) {
    lines.push('', '未发现 Our Free Model 当前公布的模型。请确认已安装并启用 `dsh-our-free-model` 插件，且插件开关处于开启状态。')
  } else {
    lines.push('', `## ✅ 当前可用（${report.available.length}）`)
    if (report.available.length === 0) {
      lines.push('（本次没有检测到可用模型）')
    } else {
      for (const item of report.available) lines.push(itemLine(item, false))
    }

    if (report.transient.length > 0) {
      lines.push('', `## ⚠️ 暂时不可用（${report.transient.length}）`)
      for (const item of report.transient) lines.push(itemLine(item, true))
    }

    if (report.blocked.length > 0) {
      lines.push('', `## ⛔ 当前不可用（${report.blocked.length}）`)
      for (const item of report.blocked) lines.push(itemLine(item, true))
    }
  }

  lines.push('', '检测说明：对每个模型发送了一次极小的 `ping` 测试请求（受 Our Free Model 适配器最小 512 token 输出预算约束），会消耗极少量额度。结果只反映当前时段、当前网络出口下的可用性，限流/超时类失败稍后可能恢复。')
  return lines.join('\n')
}

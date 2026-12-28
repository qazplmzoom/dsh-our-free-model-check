/**
 * Our Free Model 可用性检测插件。
 *
 * 提供：
 * - 模型工具 `test_our_free_models`：由 AI 调用，逐个测试 Our Free Model 当前公布的模型；
 * - 斜杠命令 `/our-free-models`：直接运行检测，不经过模型；
 * - Web/Desktop 输入框按钮：点击后运行检测并展示结果面板（通过带鉴权的本地 HTTP 接口）。
 *
 * 所有测试都通过宿主 `ctx.llm` 服务发起，不读取或改写 Our Free Model 的配置。
 */

import { DEFAULTS, formatReport, parseOptionsString, probeAll } from './src/probe.js'
import { connectionAdmissionView, rejectionFor } from './src/trust.js'

export const name = 'our-free-model-check'
export const inject = ['llm', 'tools']

function optionsFromArgs(args) {
  const options = {}
  if (args !== null && typeof args === 'object') {
    if (Number.isFinite(Number(args.timeoutSec))) options.timeoutMs = Number(args.timeoutSec) * 1000
    if (Number.isFinite(Number(args.concurrency))) options.concurrency = Number(args.concurrency)
  }
  return options
}

export function apply(ctx) {
  const tool = {
    name: 'test_our_free_models',
    description: '测试 DSH 里 Our Free Model 插件当前公布的全部模型：逐个发送极小的 ping 请求，返回当前可用的模型及不可用原因。当用户问“哪些免费模型能用”“帮我测试一下 our free model 的模型”“模型为什么不能用”时调用此工具。',
    parameters: {
      type: 'object',
      properties: {
        timeoutSec: {
          type: 'number',
          description: '单个模型的测试超时秒数（5–60，默认 20）',
        },
        concurrency: {
          type: 'number',
          description: '同时测试的模型数量（1–8，默认 3）',
        },
      },
      additionalProperties: false,
    },
    timeoutMs: 300_000,
    output: {
      schema: { type: 'object', additionalProperties: true },
      render(_args, value) {
        return [{ type: 'text', text: formatReport(value) }]
      },
    },
    async execute(args, exec) {
      const options = { ...optionsFromArgs(args), signal: exec?.signal }
      return probeAll(ctx.llm, options)
    },
  }

  ctx.effect(() => ctx.tools.register(tool), 'our-free-model-check: availability tool')

  ctx.inject(['commands'], (commandsCtx) => {
    commandsCtx.effect(() => commandsCtx.commands.register({
      name: 'our-free-models',
      description: '测试 Our Free Model 的全部模型，列出当前时段可用的模型',
      input: { hint: '可选：timeout=20 concurrency=3' },
      async handler(invocation) {
        try {
          const options = { ...parseOptionsString(invocation?.rawInput), signal: invocation?.signal }
          const report = await probeAll(ctx.llm, options)
          return { kind: 'success', text: formatReport(report) }
        } catch (error) {
          return { kind: 'error', text: `检测失败：${error?.message ?? error}` }
        }
      },
    }), 'our-free-model-check: /our-free-models command')
  })

  // ── browser-facing API for the toolbar button ──────────────────────────────
  // The client half polls /status after POST /run so a long detection never
  // holds an HTTP request open, and closing the dialog does not stop the run.
  const optional = service => (typeof ctx.get === 'function' ? ctx.get(service) : undefined)
  const fenceConnection = connectionAdmissionView(() => optional('connection'))

  /** Latest detection run in this host process. */
  let run = { status: 'idle' }
  let runSeq = 0

  function snapshot() {
    if (run.status === 'running') {
      return {
        status: 'running',
        runId: run.runId,
        startedAt: run.startedAt,
        progress: { ...run.progress },
      }
    }
    if (run.status === 'done') {
      return {
        status: 'done',
        runId: run.runId,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        progress: { ...run.progress },
        report: run.report,
      }
    }
    if (run.status === 'error') {
      return {
        status: 'error',
        runId: run.runId,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        error: run.error,
        progress: { ...run.progress },
      }
    }
    return { status: 'idle' }
  }

  function startRun() {
    if (run.status === 'running') return snapshot()
    runSeq += 1
    const runId = `${Date.now().toString(36)}-${runSeq}`
    const startedAt = Date.now()
    const current = {
      status: 'running',
      runId,
      startedAt,
      progress: { done: 0, total: 0 },
    }
    run = current

    Promise.resolve()
      .then(() => probeAll(ctx.llm, {
        onProgress(progress) {
          if (run === current) {
            run.progress = { done: progress.done, total: progress.total }
          }
        },
      }))
      .then(report => {
        if (run !== current) return
        run = {
          status: 'done',
          runId,
          startedAt,
          finishedAt: Date.now(),
          progress: { done: report.total, total: report.total },
          report,
        }
      })
      .catch(error => {
        if (run !== current) return
        run = {
          status: 'error',
          runId,
          startedAt,
          finishedAt: Date.now(),
          error: String(error?.message ?? error),
          progress: current.progress,
        }
      })

    return snapshot()
  }

  function createApiRoutes() {
    return function handler(req, res) {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const routePath = url.pathname.replace(/^\/api\/our-free-model-check/, '').replace(/\/+$/, '') || '/'
      const method = String(req.method ?? 'GET').toUpperCase()
      const rejection = rejectionFor(req, fenceConnection)

      const send = (status, payload) => {
        const body = JSON.stringify(payload)
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(body)
      }

      if (rejection !== undefined) {
        return send(rejection, {
          error: rejection === 401 ? 'unauthorized' : rejection === 503 ? 'admission unavailable' : 'forbidden',
        })
      }

      try {
        if (method === 'GET' && routePath === '/status') return send(200, snapshot())
        if (method === 'POST' && routePath === '/run') return send(200, startRun())
        return send(404, { error: 'not found' })
      } catch (error) {
        return send(500, { error: String(error?.message ?? error) })
      }
    }
  }

  ctx.inject(['webServer'], scoped => {
    const server = scoped.webServer
    scoped.effect(() => server.register({
      kind: 'prefix',
      path: '/api/our-free-model-check',
      handler: createApiRoutes(),
    }), 'our-free-model-check: api routes')
  })
}

export { DEFAULTS }

/**
 * Our Free Model 可用性检测插件。
 *
 * 提供：
 * - 模型工具 `test_our_free_models`：由 AI 调用，逐个测试 Our Free Model 当前公布的模型；
 * - 斜杠命令 `/our-free-models`：直接运行检测，不经过模型。
 *
 * 所有测试都通过宿主 `ctx.llm` 服务发起，不读取或改写 Our Free Model 的配置。
 */

import { DEFAULTS, formatReport, parseOptionsString, probeAll } from './src/probe.js'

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
}

export { DEFAULTS }

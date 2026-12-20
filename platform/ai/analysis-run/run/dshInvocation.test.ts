import { describe, expect, it, vi } from 'vitest'

import type { InvocationOutcome } from '@platform/ai/agent/capabilities/invocation'
import { createDshAnalysisInvocation as createDshAnalysisInvocationWithDeps, dshPromptOf } from './dshInvocation'

/** 这一组只测一次调用的形状（JSON 解析、失败码、工具位、埋点），不测任务消息拼装。 */
const createDshAnalysisInvocation = (deps: Omit<Parameters<typeof createDshAnalysisInvocationWithDeps>[0], 'buildTaskMessages'>) =>
  createDshAnalysisInvocationWithDeps({ buildTaskMessages: () => [], ...deps })

/**
 * 生肖 bot 当分析作者：复用平台结构化调用契约，只换「谁产出这段 JSON」。
 * 今天只认定时盘口（酉鸡），其余模块还走产品侧；这一层不管路由，只管一次调用的形状。
 */
const runtimeOf = (outcome: InvocationOutcome) => ({
  port: {
    /**
     * 这一段只管「一次调用的形状」（提示词、JSON、失败码），不测分片：分片那三条在
     * `dshInvocationFreshPart.test.ts`。所以这里给「开不了新分片」，把这一跑的调用
     * 维持成前台会话——这个用例组的断言因此一条都不用改。
     */
    startFreshPart: vi.fn(async () => ({ state: 'not-started' as const, code: 'dsh-new-part-unsupported' as const })),
    invoke: vi.fn(async (_input: Readonly<{ idempotencyKey: string }>) => ({ outcome, runId: 'run-1', replayed: false, mode: 'queued' as const, fieldNames: [] }))
  },
  botId: 'session-rooster'
})
const request = (overrides: Record<string, unknown> = {}) => ({
  taskId: 'run-1', messages: [{ role: 'system' as const, content: '规则' }, { role: 'user' as const, content: '{"asOf":"2026-12-06T00:00:00Z"}' }],
  parse: (value: unknown) => value, ...overrides
})

describe('DSH 分析作者', () => {
  it('sends the frozen snapshot as one message and returns the parsed JSON', async () => {
    const runtime = runtimeOf({ state: 'completed', runId: 'run-1', text: '{"conclusion":{"direction":"range"}}' })
    const invocation = createDshAnalysisInvocation({ resolveRuntime: async () => runtime, timeoutMs: 600_000 })
    const result = await invocation.invoke(request())
    expect(result).toMatchObject({ ok: true, providerId: 'dsh', output: { conclusion: { direction: 'range' } } })
    expect(runtime.port.invoke).toHaveBeenCalledWith(expect.objectContaining({
      botId: 'session-rooster', idempotencyKey: 'analysis:run-1:1',
      text: '规则\n\n{"asOf":"2026-12-06T00:00:00Z"}', timeoutMs: 600_000
    }))
    expect(dshPromptOf([{ role: 'system', content: 'a' }, { role: 'user', content: 'b' }])).toBe('a\n\nb')
  })

  /** 联网工具位（Chief 2026-12-07）：配了就透传给端口，没配就一个字段都不多传。 */
  it('passes the allowed tools through only when this line is given some', async () => {
    const withTools = runtimeOf({ state: 'completed', runId: 'run-1', text: '{"conclusion":{"direction":"range"}}' })
    const invocation = createDshAnalysisInvocation({
      resolveRuntime: async () => withTools, timeoutMs: 1_000, allowedTools: ['web_search', 'web_fetch']
    })
    await invocation.invoke(request())
    expect(withTools.port.invoke).toHaveBeenCalledWith(expect.objectContaining({ allowedTools: ['web_search', 'web_fetch'] }))

    const plain = runtimeOf({ state: 'completed', runId: 'run-1', text: '{"conclusion":{"direction":"range"}}' })
    const withoutTools = createDshAnalysisInvocation({ resolveRuntime: async () => plain, timeoutMs: 1_000 })
    await withoutTools.invoke(request())
    expect((plain.port.invoke.mock.calls[0] as unknown[])[0]).not.toHaveProperty('allowedTools')
  })

  it('reports "not ready" instead of pretending the model wrote something wrong', async () => {
    const invocation = createDshAnalysisInvocation({ resolveRuntime: async () => undefined, timeoutMs: 1_000 })
    await expect(invocation.invoke(request())).resolves.toMatchObject({ ok: false, errorCode: 'model-not-ready' })
  })

  it('turns a timeout into its own code, and non-JSON into invalid-json', async () => {
    const timedOut = createDshAnalysisInvocation({
      resolveRuntime: async () => runtimeOf({ state: 'timeout', runId: 'run-1', code: 'dsh-run-timeout' }), timeoutMs: 1_000
    })
    await expect(timedOut.invoke(request())).resolves.toMatchObject({ ok: false, errorCode: 'timeout' })

    const prose = createDshAnalysisInvocation({
      resolveRuntime: async () => runtimeOf({ state: 'completed', runId: 'run-1', text: '我写不了 JSON' }), timeoutMs: 1_000
    })
    await expect(prose.invoke(request())).resolves.toMatchObject({ ok: false, errorCode: 'invalid-json' })
  })

  /**
   * io 那一栏要留下**真实码**（用户 2026-12-08：io 只有 `transport-error` 这个粗状态，
   * 事后查不出是握手、429、宿主 500，还是消息根本没发出去）。
   * 平台闭集里的 `errorCode` 照旧用于读者文案，具体的 DSH 码另放 `detailCode`，
   * 由写 io 的那一层拼成 `dialogue:<码>`——两者不许合成一个。
   */
  it('keeps the DSH code for the io row instead of flattening it into a generic error', async () => {
    const answered = (code: 'dsh-send-timeout' | 'dsh-not-ready') => createDshAnalysisInvocation({
      resolveRuntime: async () => runtimeOf({ state: 'failed', runId: 'run-1', code, retryable: true }),
      timeoutMs: 1_000
    })
    // `invokeText` 不在公开类型上（编排器按需要投射），这里照同一处投射。
    const textOf = (invocation: ReturnType<typeof createDshAnalysisInvocation>) =>
      (invocation as unknown as { invokeText: (input: unknown) => Promise<Record<string, unknown>> })
    await expect(textOf(answered('dsh-send-timeout')).invokeText({ taskId: 'run-1', messages: [{ role: 'user', content: '这一问' }] }))
      .resolves.toMatchObject({ ok: false, errorCode: 'provider-error', detailCode: 'dsh-send-timeout' })
    // 「还没起好」不是模型写错：读者要做的是稍后重试，不是检查模型连接。
    await expect(textOf(answered('dsh-not-ready')).invokeText({ taskId: 'run-1', messages: [{ role: 'user', content: '这一问' }] }))
      .resolves.toMatchObject({ ok: false, errorCode: 'model-not-ready', detailCode: 'dsh-not-ready' })
  })

  it('gives each repair round its own idempotency key', async () => {
    const runtime = runtimeOf({ state: 'completed', runId: 'run-1', text: '{}' })
    const invocation = createDshAnalysisInvocation({ resolveRuntime: async () => runtime, timeoutMs: 1_000 })
    await invocation.invoke(request())
    await invocation.invoke(request())
    expect(runtime.port.invoke.mock.calls.map((call) => (call[0] as unknown as { idempotencyKey: string }).idempotencyKey))
      .toEqual(['analysis:run-1:1', 'analysis:run-1:2'])
  })
})

describe('用量埋点（用户 2026-12-10：先测再改）', () => {
  it('logs the run snapshot fields, tool calls, events and usage; absent is written as absent', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const runtime = {
      port: {
        startFreshPart: vi.fn(async () => ({ state: 'not-started' as const, code: 'dsh-new-part-unsupported' as const })),
        invoke: vi.fn(async () => ({
          outcome: { state: 'completed' as const, runId: 'run-9', text: 'ok' },
          runId: 'run-9', replayed: false, mode: 'queued' as const,
          fieldNames: ['output', 'usage'], toolCalls: [{ name: 'web_fetch', callId: 'c1' }]
        })),
        readProgress: vi.fn(async () => ({ events: 12, usage: 34567 }))
      },
      botId: 'session-monkey'
    }
    const invocation = createDshAnalysisInvocation({ resolveRuntime: async () => runtime, timeoutMs: 1_000 })
    await invocation.invokeText({ taskId: 'mi-ar-1', messages: [{ role: 'user', content: 'q' }] })
    const line = log.mock.calls.map(call => call.map(String).join(' ')).find(text => text.includes('MI_DSH_RUN_USAGE'))!
    log.mockRestore()
    expect(line).toContain('"toolCalls":1')
    expect(line).toContain('"events":12')
    expect(line).toContain('"usage":34567')
    expect(line).toContain('"fieldNames":["output","usage"]')
  })

  it('writes absent — never 0 — when the port cannot report usage', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const runtime = runtimeOf({ state: 'completed', runId: 'run-1', text: 'ok' })
    const invocation = createDshAnalysisInvocation({ resolveRuntime: async () => runtime, timeoutMs: 1_000 })
    await invocation.invokeText({ taskId: 'mi-ar-2', messages: [{ role: 'user', content: 'q' }] })
    const line = log.mock.calls.map(call => call.map(String).join(' ')).find(text => text.includes('MI_DSH_RUN_USAGE'))!
    log.mockRestore()
    expect(line).toContain('"usage":"absent"')
    expect(line).toContain('"events":"absent"')
    expect(line).toContain('"toolCalls":"absent"')
  })
})

describe('工具预算对账（用户 2026-12-12：申猴是 agent，必须带工具）', () => {
  const runWithTools = (toolCalls: readonly { name: string; callId: string }[]) => ({
    outcome: { state: 'completed' as const, runId: 'run-t', text: 'ok' },
    runId: 'run-t', replayed: false, mode: 'queued' as const, fieldNames: [], toolCalls
  })

  it('一次工具调用留一行审计；预算内不告警', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const runtime = {
      port: {
        startFreshPart: vi.fn(async () => ({ state: 'not-started' as const, code: 'dsh-new-part-unsupported' as const })),
        invoke: vi.fn(async () => runWithTools([{ name: 'ask_bot', callId: 'c1' }, { name: 'web_fetch', callId: 'c2' }])),
        readProgress: vi.fn(async () => ({ events: 1, usage: 10 }))
      },
      botId: 'session-monkey'
    }
    const invocation = createDshAnalysisInvocation({ resolveRuntime: async () => runtime, timeoutMs: 1_000 })
    await invocation.invokeText({ taskId: 'mi-ar-tools-1', messages: [{ role: 'user', content: 'q' }] })
    const lines = log.mock.calls.map(call => call.map(String).join(' '))
    log.mockRestore()
    const audits = lines.filter(text => text.includes('MI_ANALYSIS_TOOL_CALL'))
    expect(audits).toHaveLength(2)
    expect(audits.some(text => text.includes('"tool":"ask_bot"') && text.includes('"callId":"c1"'))).toBe(true)
    // 入参与结果不在这条通道上：写 absent，不写成空串冒充内容。
    expect(audits[0]).toContain('"args":"absent"')
    expect(lines.some(text => text.includes('MI_ANALYSIS_TOOL_BUDGET_OVERRUN'))).toBe(false)
  })

  it('超过三次或子预算超了：留一条具名告警，不会被静默', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const runtime = {
      port: {
        startFreshPart: vi.fn(async () => ({ state: 'not-started' as const, code: 'dsh-new-part-unsupported' as const })),
        invoke: vi.fn(async () => runWithTools([
          { name: 'ask_bot', callId: 'c1' }, { name: 'ask_bot', callId: 'c2' },
          { name: 'ask_bot', callId: 'c3' }, { name: 'web_fetch', callId: 'c4' }
        ])),
        readProgress: vi.fn(async () => ({ events: 1, usage: 10 }))
      },
      botId: 'session-monkey'
    }
    const invocation = createDshAnalysisInvocation({ resolveRuntime: async () => runtime, timeoutMs: 1_000 })
    await invocation.invokeText({ taskId: 'mi-ar-tools-2', messages: [{ role: 'user', content: 'q' }] })
    const line = log.mock.calls.map(call => call.map(String).join(' ')).find(text => text.includes('MI_ANALYSIS_TOOL_BUDGET_OVERRUN'))!
    log.mockRestore()
    expect(line).toContain('"total":4')
    expect(line).toContain('"ask_bot":3')
    expect(line).toContain('tool-budget-total')
    expect(line).toContain('tool-budget-ask-bot')
  })
})

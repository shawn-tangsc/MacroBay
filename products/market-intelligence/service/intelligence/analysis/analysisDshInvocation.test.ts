import { describe, expect, it, vi } from 'vitest'

import type { DshInvocationOutcome } from '@platform/desktop/main/dsh/dshInvocationOutcome'
import { createDshAnalysisInvocation, dshPromptOf } from './analysisDshInvocation'

/**
 * 生肖 bot 当分析作者：复用平台结构化调用契约，只换「谁产出这段 JSON」。
 * 今天只认定时盘口（酉鸡），其余模块还走产品侧；这一层不管路由，只管一次调用的形状。
 */
const runtimeOf = (outcome: DshInvocationOutcome) => ({
  port: {
    /**
     * 这一段只管「一次调用的形状」（提示词、JSON、失败码），不测分片：分片那三条在
     * `analysisDshInvocationFreshPart.test.ts`。所以这里给「开不了新分片」，把这一跑的调用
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

  it('gives each repair round its own idempotency key', async () => {
    const runtime = runtimeOf({ state: 'completed', runId: 'run-1', text: '{}' })
    const invocation = createDshAnalysisInvocation({ resolveRuntime: async () => runtime, timeoutMs: 1_000 })
    await invocation.invoke(request())
    await invocation.invoke(request())
    expect(runtime.port.invoke.mock.calls.map((call) => (call[0] as unknown as { idempotencyKey: string }).idempotencyKey))
      .toEqual(['analysis:run-1:1', 'analysis:run-1:2'])
  })
})

/**
 * `AgentTurnPort` 适配器的判据（A2）：它只把 invoke 转给 DSH 口、把结果/错误原样交回，
 * 自己**不写殿行**（留痕归转发层）。
 */
import { describe, expect, it, vi } from 'vitest'

import type { InvocationPort } from '@platform/ai/agent/capabilities/invocation'

import { createAgentTurnPort } from './turnPort'

function fakeRuntime(overrides: Record<string, unknown> = {}) {
  const invoke = vi.fn(async (_input: {
    botId: string
    idempotencyKey: string
    text: string
    timeoutMs: number
    signal?: AbortSignal
  }) => ({
    runId: 'run-1',
    mode: 'terminal' as const,
    fieldNames: [] as readonly string[],
    replayed: false,
    outcome: { state: 'completed' as const, runId: 'run-1', text: '模型答复' }
  }))
  const runtime = {
    botId: 'zodiac-rat-bot',
    port: {
      invoke,
      startFreshPart: vi.fn(async () => ({ state: 'started' as const, sessionId: 'session-fresh' })),
      ...overrides
    } as unknown as InvocationPort
  }
  return { runtime, invoke }
}

describe('analysisAgentTurnPort', () => {
  it('把 invoke 转给 DSH 口：角色键由 actorId 折出、botId/文本/超时/取消信号原样传下去', async () => {
    const { runtime, invoke } = fakeRuntime()
    const resolveRuntime = vi.fn(async () => runtime)
    const port = createAgentTurnPort({ resolveRuntime, roleKeyOf: (actorId) => actorId === 'zodiac-rat' ? 'market-state' : actorId, timeoutMs: 1234 })
    const controller = new AbortController()

    const result = await port.run({
      actorId: 'zodiac-rat',
      workKey: 'run:42',
      goal: '请分析这条新闻',
      signal: controller.signal
    })

    expect(resolveRuntime).toHaveBeenCalledWith('market-state')
    expect(invoke).toHaveBeenCalledTimes(1)
    const input = invoke.mock.calls[0]![0]
    expect(input.botId).toBe('zodiac-rat-bot')
    expect(input.text).toBe('请分析这条新闻')
    expect(input.timeoutMs).toBe(1234)
    expect(input.signal).toBe(controller.signal)
    expect(result.text).toBe('模型答复')
    expect(result.detailRef).toMatchObject({ runId: 'run-1', botId: 'zodiac-rat-bot', roleKey: 'market-state' })
  })

  it('同一 workKey 多次调用幂等键递增（不同轮次），结果各自返回', async () => {
    const { runtime, invoke } = fakeRuntime()
    const port = createAgentTurnPort({ resolveRuntime: async () => runtime })
    await port.run({ actorId: 'zodiac-rat', workKey: 'run:42', goal: 'q1' })
    await port.run({ actorId: 'zodiac-rat', workKey: 'run:42', goal: 'q2' })
    expect(invoke.mock.calls.map((call) => call[0].idempotencyKey)).toEqual([
      'agent-turn:run:42:1',
      'agent-turn:run:42:2'
    ])
  })

  it('每次任务开始前换干净 part：同一 workKey 多轮共用一段，下一单再换', async () => {
    const fresh = vi.fn(async () => ({ state: 'started' as const, sessionId: 'session-fresh' }))
    const invoke = vi.fn(async (_input: Readonly<{ sessionId?: string }>) => ({
      runId: 'r',
      mode: 'terminal' as const,
      fieldNames: [] as readonly string[],
      replayed: false,
      outcome: { state: 'completed' as const, runId: 'r', text: '答复' }
    }))
    const runtime = {
      botId: 'zodiac-rat-bot',
      port: { invoke, startFreshPart: fresh } as unknown as InvocationPort
    }
    const port = createAgentTurnPort({ resolveRuntime: async () => runtime })
    await port.run({ actorId: 'zodiac-rat', workKey: 'run:100', goal: 'q1' })
    await port.run({ actorId: 'zodiac-rat', workKey: 'run:100', goal: 'q2' })
    expect(fresh).toHaveBeenCalledTimes(1)
    expect(invoke.mock.calls.every((call) => call[0]?.sessionId === 'session-fresh')).toBe(true)
    await port.run({ actorId: 'zodiac-rat', workKey: 'run:101', goal: 'q3' })
    expect(fresh).toHaveBeenCalledTimes(2)
  })

  it('运行时取不到 → 抛 model-not-ready，由转发层映射成 fail', async () => {
    const port = createAgentTurnPort({ resolveRuntime: async () => undefined })
    await expect(port.run({ actorId: 'zodiac-rat', workKey: 'run:1', goal: 'g' })).rejects.toThrow('model-not-ready')
  })

  it('DSH 口返回非完成终态 → 抛具名错误（超时→timeout、未就绪→model-not-ready）', async () => {
    const timeoutRuntime = fakeRuntime({
      invoke: vi.fn(async () => ({
        runId: 'r',
        mode: 'terminal' as const,
        fieldNames: [],
        replayed: false,
        outcome: { state: 'timeout' as const, runId: 'r', code: 'dsh-run-timeout' as const }
      }))
    })
    const port = createAgentTurnPort({ resolveRuntime: async () => timeoutRuntime.runtime })
    await expect(port.run({ actorId: 'zodiac-rat', workKey: 'run:1', goal: 'g' })).rejects.toThrow('timeout')

    const notReady = fakeRuntime({
      invoke: vi.fn(async () => ({
        runId: 'r',
        mode: 'terminal' as const,
        fieldNames: [],
        replayed: false,
        outcome: { state: 'failed' as const, runId: 'r', code: 'dsh-not-ready' as const, retryable: true }
      }))
    })
    const port2 = createAgentTurnPort({ resolveRuntime: async () => notReady.runtime })
    await expect(port2.run({ actorId: 'zodiac-rat', workKey: 'run:1', goal: 'g' })).rejects.toThrow('model-not-ready')
  })

  it('DSH 口自己抛错（连调用都没发出去）→ 原样透出，不改写成别的词', async () => {
    const runtime = fakeRuntime({ invoke: vi.fn(async () => { throw new Error('dsh-socket-closed') }) })
    const port = createAgentTurnPort({ resolveRuntime: async () => runtime.runtime })
    await expect(port.run({ actorId: 'zodiac-rat', workKey: 'run:1', goal: 'g' })).rejects.toThrow('dsh-socket-closed')
  })

  it('DSH 报的 usage 是字符数：只映射 outputChars，不冒充 token（拿不到就只报 calls:1）', async () => {
    const withUsage = fakeRuntime({
      readProgress: vi.fn(async () => ({ usage: 3456 })) as never
    })
    const port = createAgentTurnPort({ resolveRuntime: async () => withUsage.runtime })
    const result = await port.run({ actorId: 'zodiac-rat', workKey: 'run:1', goal: 'g' })
    expect(result.usage).toEqual({ calls: 1, outputChars: 3456 })
    expect(JSON.stringify(result.usage)).not.toContain('Tokens')

    const noUsage = fakeRuntime({ readProgress: vi.fn(async () => ({ usage: null })) as never })
    const port2 = createAgentTurnPort({ resolveRuntime: async () => noUsage.runtime })
    expect((await port2.run({ actorId: 'zodiac-rat', workKey: 'run:2', goal: 'g' })).usage).toEqual({ calls: 1 })
  })
})

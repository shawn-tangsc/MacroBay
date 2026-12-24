import { describe, expect, it, vi } from 'vitest'

import type { InvocationOutcome } from '@platform/ai/agent/capabilities/invocation'
import { briefingFreshPartEnabled, createDailyBriefProviderRunner, FRESH_PART_BRIEFING_ENV } from '@capabilities/briefing'

/**
 * 日报生成走 DSH 卯兔（runner 层换实现，下游六块校验/存库/推送一行不改）。
 * 事实包整段作为首条消息发出；失败具名；trace 交回去写 attempts。
 */
const invokeWith = (outcome: InvocationOutcome, toolCalls: readonly Readonly<{ name: string; callId: string | null }>[] = []) =>
  vi.fn(async (_request: { sessionId?: string; idempotencyKey?: string }) => ({ outcome, runId: 'session-1046036e', replayed: false, mode: 'queued' as const, fieldNames: ['output', 'runId', 'status'], toolCalls }))

describe('DSH 日报 runner', () => {
  it('sends the fact packet as the first message under a fixed idempotency key', async () => {
    const invoke = invokeWith({ state: 'completed', runId: 'session-1046036e', text: '六块正文' })
    const runner = createDailyBriefProviderRunner({
      port: {
        invoke,
        // 端口没这能力时回 not-started：任务照旧跑，只是继续用旧 part。
        startFreshPart: async () => ({ state: 'not-started' as const, code: 'dsh-new-part-unsupported' as const })
      },
      botId: 'session-1046036e', timeoutMs: 300_000
    })
    const result = await runner.start({ date: '2026-12-05', periodId: 'default', locale: 'zh-CN', prompt: '事实包22.7k' })
    expect(result).toMatchObject({ sessionId: 'session-1046036e', created: false, assistantText: '六块正文' })
    expect(invoke).toHaveBeenCalledWith(expect.objectContaining({
      botId: 'session-1046036e',
      idempotencyKey: 'briefing:2026-12-05:default:zh-CN:1',
      text: '事实包22.7k',
      timeoutMs: 300_000
    }))
  })

  it('carries the tool steps back as runtime invocations', async () => {
    const invoke = invokeWith({ state: 'completed', runId: 'r', text: 'x' }, [{ name: 'get_daily_pulse', callId: 'call-1' }])
    const runner = createDailyBriefProviderRunner({ port: { invoke, startFreshPart: async () => ({ state: 'not-started' as const, code: 'dsh-new-part-unsupported' as const }) }, botId: 'session-1', timeoutMs: 1_000 })
    const result = await runner.start({ date: '2026-12-05', periodId: 'default', locale: 'zh-CN', prompt: 'p' })
    expect(result.toolInvocations).toEqual([{ toolCallId: 'call-1', toolName: 'get_daily_pulse' }])
  })

  it('turns each failure into a named code instead of an empty answer', async () => {
    const cases = [
      [{ state: 'timeout', runId: 'r', code: 'dsh-run-timeout' }, 'dsh-run-timeout'],
      [{ state: 'failed', runId: 'r', code: 'dsh-model-quota', retryable: false }, 'dsh-model-quota'],
      [{ state: 'unavailable', code: 'dsh-unavailable' }, 'dsh-unavailable']
    ] as const
    for (const [outcome, code] of cases) {
      const runner = createDailyBriefProviderRunner({ port: { invoke: invokeWith(outcome as InvocationOutcome), startFreshPart: async () => ({ state: 'not-started' as const, code: 'dsh-new-part-unsupported' as const }) }, botId: 'session-1', timeoutMs: 1_000 })
      const result = await runner.start({ date: '2026-12-05', periodId: 'default', locale: 'zh-CN', prompt: 'p' })
      expect(result, code).toMatchObject({ stopped: true, stoppedReason: 'failed', failureCode: code, assistantText: '' })
    }
  })

  it('fails by name when the DSH runtime cannot be resolved — never falls back silently', async () => {
    // 装配点拿不到 {port, botId}（DSH 起不来 / 没登记）→ dsh-unavailable；不许悄悄走旧链路。
    const runner = createDailyBriefProviderRunner({ resolveRuntime: async () => undefined, timeoutMs: 1_000 })
    const result = await runner.start({ date: '2026-12-05', periodId: 'default', locale: 'zh-CN', prompt: 'p' })
    expect(result).toMatchObject({ stopped: true, stoppedReason: 'failed', failureCode: 'dsh-unavailable', assistantText: '' })
  })

  it('hands back the trace identity for the attempts row', async () => {
    const onTrace = vi.fn()
    const runner = createDailyBriefProviderRunner({
      port: { invoke: invokeWith({ state: 'completed', runId: 'session-1046036e', text: 'x' }), startFreshPart: async () => ({ state: 'not-started' as const, code: 'dsh-new-part-unsupported' as const }) },
      botId: 'session-1046036e', timeoutMs: 1_000, onTrace
    })
    await runner.start({ date: '2026-12-05', periodId: 'default', locale: 'zh-CN', prompt: 'p' })
    expect(onTrace).toHaveBeenCalledWith(expect.objectContaining({
      botId: 'session-1046036e', runId: 'session-1046036e', mode: 'queued',
      editionDate: '2026-12-05', periodId: 'default', locale: 'zh-CN', turn: 1
    }))
  })

  it('keeps the edition identity on the correction turn instead of borrowing the session id', async () => {
    const invoke = invokeWith({ state: 'completed', runId: 'r', text: 'x' })
    const runner = createDailyBriefProviderRunner({ port: { invoke, startFreshPart: async () => ({ state: 'not-started' as const, code: 'dsh-new-part-unsupported' as const }) }, botId: 'session-1', timeoutMs: 1_000 })
    await runner.start({ date: '2026-12-05', periodId: 'default', locale: 'en-US', prompt: 'p' })
    await runner.continue('session-1', '纠正轮')
    expect(invoke).toHaveBeenLastCalledWith(expect.objectContaining({
      idempotencyKey: 'briefing:2026-12-05:default:en-US:2'
    }))
  })
})

describe('日报 runner 换 part（每次任务开始前开一段干净上下文，任务之间不共享）', () => {
  const started = (sessionId: string) => ({ state: 'started' as const, sessionId })

  it('start 先开新段再发第一问，同一任务的续问共用这一段、不重复换', async () => {
    const order: string[] = []
    const startFreshPart = vi.fn(async ({ botId }: { botId: string }) => {
      order.push(`fresh:${botId}`)
      return started('part-1')
    })
    const invoke = vi.fn(async (request: { sessionId?: string; idempotencyKey: string }) => {
      order.push(`invoke:${request.sessionId ?? 'old-part'}`)
      return {
        outcome: { state: 'completed' as const, runId: 'r', text: 'x' },
        runId: 'r', replayed: false, mode: 'queued' as const, fieldNames: []
      }
    })
    const runner = createDailyBriefProviderRunner({
      port: { invoke, startFreshPart },
      botId: 'bot-rabbit', timeoutMs: 1_000, log: () => undefined
    })

    const a = await runner.start({ date: '2026-12-24', periodId: 'default', locale: 'zh-CN', prompt: 'p' })
    expect(a.sessionId).toBe('part-1')
    await runner.continue(a.sessionId, 'writing')
    await runner.continue(a.sessionId, 'repair-1')

    expect(order).toEqual(['fresh:bot-rabbit', 'invoke:part-1', 'invoke:part-1', 'invoke:part-1'])
    expect(startFreshPart).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenNthCalledWith(1, expect.objectContaining({ sessionId: 'part-1' }))
  })

  it('下一任务（下一次 start）再开新段，不复用上一任务的 part', async () => {
    let n = 0
    const startFreshPart = vi.fn(async () => started(`part-${String(++n)}`))
    const invoke = invokeWith({ state: 'completed', runId: 'r', text: 'x' })
    const runner = createDailyBriefProviderRunner({
      port: { invoke, startFreshPart },
      botId: 'bot-rabbit', timeoutMs: 1_000, log: () => undefined
    })

    const a = await runner.start({ date: '2026-12-24', periodId: 'default', locale: 'zh-CN', prompt: 'p' })
    await runner.continue(a.sessionId, 'writing')
    await runner.start({ date: '2026-12-25', periodId: 'default', locale: 'zh-CN', prompt: 'p2' })

    expect(startFreshPart).toHaveBeenCalledTimes(2)
    expect(invoke.mock.calls[0]?.[0]).toMatchObject({ sessionId: 'part-1' })
    expect(invoke.mock.calls[1]?.[0]).toMatchObject({ sessionId: 'part-1' })
    expect(invoke.mock.calls[2]?.[0]).toMatchObject({ sessionId: 'part-2' })
  })

  it('两单并发交错：各按自己的 start 返回的 sessionId 取回各自段与身份，互不覆盖', async () => {
    let n = 0
    const startFreshPart = vi.fn(async () => started(`part-${String(++n)}`))
    const invoke = vi.fn(async (_request: { sessionId?: string; idempotencyKey?: string }) => ({
      outcome: { state: 'completed' as const, runId: 'r', text: 'x' },
      runId: 'r', replayed: false, mode: 'queued' as const, fieldNames: []
    }))
    const runner = createDailyBriefProviderRunner({
      port: { invoke, startFreshPart },
      botId: 'bot-rabbit', timeoutMs: 1_000, log: () => undefined
    })
    const input = (date: string) => ({ date, periodId: 'default', locale: 'zh-CN' as const, prompt: `p-${date}` })

    const a = await runner.start(input('2026-12-24'))
    const b = await runner.start(input('2026-12-25'))
    expect([a.sessionId, b.sessionId]).toEqual(['part-1', 'part-2'])
    await runner.continue(a.sessionId, 'a-writing')
    await runner.continue(b.sessionId, 'b-writing')

    expect(invoke.mock.calls[0]?.[0]).toMatchObject({
      sessionId: 'part-1', idempotencyKey: 'briefing:2026-12-24:default:zh-CN:1'
    })
    expect(invoke.mock.calls[1]?.[0]).toMatchObject({
      sessionId: 'part-2', idempotencyKey: 'briefing:2026-12-25:default:zh-CN:1'
    })
    expect(invoke.mock.calls[2]?.[0]).toMatchObject({
      sessionId: 'part-1', idempotencyKey: 'briefing:2026-12-24:default:zh-CN:2'
    })
    expect(invoke.mock.calls[3]?.[0]).toMatchObject({
      sessionId: 'part-2', idempotencyKey: 'briefing:2026-12-25:default:zh-CN:2'
    })
  })

  it('换段后 trace 与返回的 sessionId 都指向实际写入的新段，botId 仍保留', async () => {
    const onTrace = vi.fn()
    const startFreshPart = vi.fn(async () => started('part-new'))
    const invoke = invokeWith({ state: 'completed', runId: 'r', text: 'ok' })
    const runner = createDailyBriefProviderRunner({
      port: { invoke, startFreshPart },
      botId: 'bot-rabbit', timeoutMs: 1_000, onTrace, log: () => undefined
    })

    const startedRun = await runner.start({ date: '2026-12-24', periodId: 'default', locale: 'zh-CN', prompt: 'p' })
    await runner.continue(startedRun.sessionId, 'writing')

    expect(startedRun.sessionId).toBe('part-new')
    expect(startedRun.dshTrace).toMatchObject({ botId: 'bot-rabbit', sessionId: 'part-new', turn: 1 })
    expect(onTrace).toHaveBeenNthCalledWith(1, expect.objectContaining({
      botId: 'bot-rabbit', sessionId: 'part-new', turn: 1
    }))
    expect(onTrace).toHaveBeenNthCalledWith(2, expect.objectContaining({
      botId: 'bot-rabbit', sessionId: 'part-new', turn: 2
    }))
  })

  it('换段拿不到时保持原行为：start 返回 botId，trace 的 sessionId 也是 botId', async () => {
    const onTrace = vi.fn()
    const startFreshPart = vi.fn(async () => ({ state: 'not-started' as const, code: 'dsh-part-busy' as const }))
    const runner = createDailyBriefProviderRunner({
      port: { invoke: invokeWith({ state: 'completed', runId: 'r', text: 'ok' }), startFreshPart },
      botId: 'bot-rabbit', timeoutMs: 1_000, onTrace, log: () => undefined
    })

    const startedRun = await runner.start({ date: '2026-12-24', periodId: 'default', locale: 'zh-CN', prompt: 'p' })

    expect(startedRun.sessionId).toBe('bot-rabbit')
    expect(startedRun.dshTrace).toMatchObject({ botId: 'bot-rabbit', sessionId: 'bot-rabbit' })
    expect(onTrace).toHaveBeenCalledWith(expect.objectContaining({
      botId: 'bot-rabbit', sessionId: 'bot-rabbit'
    }))
  })

  it('换段忙/不支持：记一行 MI_DSH_FRESH_PART，按旧 part 继续，不失败不重试', async () => {
    const logs: Array<{ level: string; event: string; fields: Readonly<Record<string, unknown>> }> = []
    const startFreshPart = vi.fn(async () => ({ state: 'not-started' as const, code: 'dsh-part-busy' as const, detail: 'busy' }))
    const invoke = invokeWith({ state: 'completed', runId: 'r', text: 'ok' })
    const runner = createDailyBriefProviderRunner({
      port: { invoke, startFreshPart },
      botId: 'bot-rabbit', timeoutMs: 1_000,
      log: (level, event, fields) => { logs.push({ level, event, fields: fields ?? {} }) }
    })

    const result = await runner.start({ date: '2026-12-24', periodId: 'default', locale: 'zh-CN', prompt: 'p' })

    expect(result).toMatchObject({ assistantText: 'ok' })
    expect(startFreshPart).toHaveBeenCalledTimes(1)
    expect(invoke.mock.calls[0]?.[0]).not.toHaveProperty('sessionId')
    expect(logs).toEqual([{
      level: 'info',
      event: 'MI_DSH_FRESH_PART',
      fields: {
        runId: 'briefing:2026-12-24:default:zh-CN', botId: 'bot-rabbit',
        state: 'not-started', code: 'dsh-part-busy', detail: 'busy'
      }
    }])
  })

  it('换段抛错：只记 fresh-part-threw，任务照常跑完', async () => {
    const logs: Array<{ level: string; event: string; fields: Readonly<Record<string, unknown>> }> = []
    const startFreshPart = vi.fn(async () => { throw new Error('socket hang up') })
    const invoke = invokeWith({ state: 'completed', runId: 'r', text: 'ok' })
    const runner = createDailyBriefProviderRunner({
      port: { invoke, startFreshPart },
      botId: 'bot-rabbit', timeoutMs: 1_000,
      log: (level, event, fields) => { logs.push({ level, event, fields: fields ?? {} }) }
    })

    const result = await runner.start({ date: '2026-12-24', periodId: 'default', locale: 'zh-CN', prompt: 'p' })

    expect(result).toMatchObject({ assistantText: 'ok' })
    expect(logs[0]).toMatchObject({
      level: 'warn', event: 'MI_DSH_FRESH_PART',
      fields: { botId: 'bot-rabbit', state: 'not-started', code: 'fresh-part-threw', detail: 'socket hang up' }
    })
  })

  it('回滚开关：未设默认开，显式关闭值才关', () => {
    expect(briefingFreshPartEnabled({})).toBe(true)
    for (const value of ['0', 'false', 'FALSE', 'no', 'off', ' off ']) {
      expect(briefingFreshPartEnabled({ [FRESH_PART_BRIEFING_ENV]: value })).toBe(false)
    }
    for (const value of ['1', 'true', 'yes', 'on']) {
      expect(briefingFreshPartEnabled({ [FRESH_PART_BRIEFING_ENV]: value })).toBe(true)
    }
    // 全入口回滚：MACROBAY_FRESH_PART_BEFORE_TASK=0 同样关掉日报线换段（用户 2026-12-24/25）。
    expect(briefingFreshPartEnabled({ MACROBAY_FRESH_PART_BEFORE_TASK: '0' })).toBe(false)
  })
})

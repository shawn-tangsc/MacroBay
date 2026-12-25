import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { InvocationOutcome } from '@platform/ai/agent/capabilities/invocation'
import { resetNewsRunContextForTest } from '@platform/ai/agent/capabilities/runtime'
import { createDailyBriefProviderRunner } from '@capabilities/briefing'

const freshPartEnvKeys = ['MACROBAY_FRESH_PART_BEFORE_TASK', 'MACROBAY_FRESH_PART_AFTER_NEWS'] as const
const savedEnv: Record<string, string | undefined> = {}

beforeEach(() => {
  // 平台换段按 (runId, botId) 记账；用例之间必须清空，否则同一个日期会被当成「已换过」。
  resetNewsRunContextForTest()
  for (const key of freshPartEnvKeys) {
    savedEnv[key] = process.env[key]
    delete process.env[key]
  }
})

afterEach(() => {
  resetNewsRunContextForTest()
  for (const key of freshPartEnvKeys) {
    const previous = savedEnv[key]
    if (previous === undefined) delete process.env[key]
    else process.env[key] = previous
  }
})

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
        // 每次任务先换一段干净 part；这里新段与 botId 同名只为保持断言口径。
        startFreshPart: async () => ({ state: 'started' as const, sessionId: 'session-1046036e' })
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
    const runner = createDailyBriefProviderRunner({ port: { invoke, startFreshPart: async () => ({ state: 'started' as const, sessionId: 'session-1' }) }, botId: 'session-1', timeoutMs: 1_000 })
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
      const runner = createDailyBriefProviderRunner({ port: { invoke: invokeWith(outcome as InvocationOutcome), startFreshPart: async () => ({ state: 'started' as const, sessionId: 'session-1' }) }, botId: 'session-1', timeoutMs: 1_000 })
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
      port: { invoke: invokeWith({ state: 'completed', runId: 'session-1046036e', text: 'x' }), startFreshPart: async () => ({ state: 'started' as const, sessionId: 'session-1046036e' }) },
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
    const runner = createDailyBriefProviderRunner({ port: { invoke, startFreshPart: async () => ({ state: 'started' as const, sessionId: 'session-1' }) }, botId: 'session-1', timeoutMs: 1_000 })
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

  it('换段失败（忙）→ 这一期具名失败，不向旧 part 发问、不取 trace', async () => {
    const onTrace = vi.fn()
    const startFreshPart = vi.fn(async () => ({ state: 'not-started' as const, code: 'dsh-part-busy' as const }))
    const invoke = invokeWith({ state: 'completed', runId: 'r', text: 'ok' })
    const runner = createDailyBriefProviderRunner({
      port: { invoke, startFreshPart },
      botId: 'bot-rabbit', timeoutMs: 1_000, onTrace, log: () => undefined
    })

    const startedRun = await runner.start({ date: '2026-12-24', periodId: 'default', locale: 'zh-CN', prompt: 'p' })

    expect(startedRun).toMatchObject({
      stopped: true, stoppedReason: 'failed', failureCode: 'dsh-fresh-part-failed',
      failureDetail: 'dsh-part-busy', assistantText: ''
    })
    expect(startFreshPart).toHaveBeenCalledTimes(1)
    expect(invoke).not.toHaveBeenCalled()
    expect(onTrace).not.toHaveBeenCalled()
  })

  it('换段失败（忙）：记一行 MI_DSH_FRESH_PART，不向旧 part 发问', async () => {
    const logs: Array<{ level: string; event: string; fields: Readonly<Record<string, unknown>> }> = []
    const startFreshPart = vi.fn(async () => ({ state: 'not-started' as const, code: 'dsh-part-busy' as const, detail: 'busy' }))
    const invoke = invokeWith({ state: 'completed', runId: 'r', text: 'ok' })
    const runner = createDailyBriefProviderRunner({
      port: { invoke, startFreshPart },
      botId: 'bot-rabbit', timeoutMs: 1_000,
      log: (level, event, fields) => { logs.push({ level, event, fields: fields ?? {} }) }
    })

    const result = await runner.start({ date: '2026-12-24', periodId: 'default', locale: 'zh-CN', prompt: 'p' })

    expect(result).toMatchObject({ stopped: true, failureCode: 'dsh-fresh-part-failed' })
    expect(startFreshPart).toHaveBeenCalledTimes(1)
    expect(invoke).not.toHaveBeenCalled()
    expect(logs).toEqual([{
      level: 'info',
      event: 'MI_DSH_FRESH_PART',
      fields: {
        runId: 'briefing:2026-12-24:default:zh-CN', botId: 'bot-rabbit',
        state: 'not-started', code: 'dsh-part-busy', detail: 'busy'
      }
    }])
  })

  it('换段抛错：记 fresh-part-threw，这一期具名失败、不向旧 part 发问', async () => {
    const logs: Array<{ level: string; event: string; fields: Readonly<Record<string, unknown>> }> = []
    const startFreshPart = vi.fn(async () => { throw new Error('socket hang up') })
    const invoke = invokeWith({ state: 'completed', runId: 'r', text: 'ok' })
    const runner = createDailyBriefProviderRunner({
      port: { invoke, startFreshPart },
      botId: 'bot-rabbit', timeoutMs: 1_000,
      log: (level, event, fields) => { logs.push({ level, event, fields: fields ?? {} }) }
    })

    const result = await runner.start({ date: '2026-12-24', periodId: 'default', locale: 'zh-CN', prompt: 'p' })

    expect(result).toMatchObject({
      stopped: true, failureCode: 'dsh-fresh-part-failed', failureDetail: 'fresh-part-threw', assistantText: ''
    })
    expect(invoke).not.toHaveBeenCalled()
    expect(logs[0]).toMatchObject({
      level: 'warn', event: 'MI_DSH_FRESH_PART',
      fields: { botId: 'bot-rabbit', state: 'not-started', code: 'fresh-part-threw', detail: 'socket hang up' }
    })
  })

  it('换段请求不加本地 2 秒超时；调用方 signal 原样透传（忙时由端口排队）', async () => {
    const startFreshPart = vi.fn(async (_input: Readonly<{ botId: string; signal?: AbortSignal }>) => started('part-1'))
    const runner = createDailyBriefProviderRunner({
      port: { invoke: invokeWith({ state: 'completed', runId: 'r', text: 'ok' }), startFreshPart },
      botId: 'bot-rabbit', timeoutMs: 1_000, log: () => undefined
    })
    await runner.start({ date: '2026-12-24', periodId: 'default', locale: 'zh-CN', prompt: 'p' })
    // 旧的日报自有实现会塞一个 AbortSignal.timeout(2000)：端口忙时 2 秒就退回旧 part。
    expect(startFreshPart.mock.calls[0]?.[0]).toEqual({ botId: 'bot-rabbit' })

    const controller = new AbortController()
    const startFreshPart2 = vi.fn(async (_input: Readonly<{ botId: string; signal?: AbortSignal }>) => started('part-2'))
    const runner2 = createDailyBriefProviderRunner({
      port: { invoke: invokeWith({ state: 'completed', runId: 'r', text: 'ok' }), startFreshPart: startFreshPart2 },
      botId: 'bot-rabbit', timeoutMs: 1_000, log: () => undefined
    })
    await runner2.start({ date: '2026-12-25', periodId: 'default', locale: 'zh-CN', prompt: 'p', signal: controller.signal })
    const request = startFreshPart2.mock.calls[0]?.[0] as Readonly<{ botId: string; signal?: AbortSignal }>
    expect(request.botId).toBe('bot-rabbit')
    expect(request.signal).toBe(controller.signal)
  })

  it('回滚开关 MACROBAY_FRESH_PART_BEFORE_TASK=0：不换段、invoke 不带 sessionId，任务照常完成', async () => {
    process.env.MACROBAY_FRESH_PART_BEFORE_TASK = '0'
    const startFreshPart = vi.fn(async () => started('part-1'))
    const invoke = invokeWith({ state: 'completed', runId: 'r', text: 'ok' })
    const runner = createDailyBriefProviderRunner({
      port: { invoke, startFreshPart },
      botId: 'bot-rabbit', timeoutMs: 1_000, log: () => undefined
    })
    const result = await runner.start({ date: '2026-12-24', periodId: 'default', locale: 'zh-CN', prompt: 'p' })

    expect(result).toMatchObject({ assistantText: 'ok', sessionId: 'bot-rabbit' })
    expect(startFreshPart).not.toHaveBeenCalled()
    expect(invoke.mock.calls[0]?.[0]).not.toHaveProperty('sessionId')
  })

  it('同一期重试：finish 后再 start 仍换新段，invoke 与 trace 指向新段', async () => {
    let n = 0
    const startFreshPart = vi.fn(async () => started(`part-${String(++n)}`))
    const invoke = invokeWith({ state: 'completed', runId: 'r', text: 'ok' })
    const runner = createDailyBriefProviderRunner({
      port: { invoke, startFreshPart },
      botId: 'bot-rabbit', timeoutMs: 1_000, log: () => undefined
    })

    const first = await runner.start({ date: '2026-12-24', periodId: 'default', locale: 'zh-CN', prompt: 'p' })
    await runner.finish(first.sessionId, 'failed')
    const second = await runner.start({ date: '2026-12-24', periodId: 'default', locale: 'zh-CN', prompt: 'p2' })

    expect(startFreshPart).toHaveBeenCalledTimes(2)
    expect([first.sessionId, second.sessionId]).toEqual(['part-1', 'part-2'])
    expect(second.dshTrace).toMatchObject({ sessionId: 'part-2', turn: 1 })
    expect(invoke.mock.calls[1]?.[0]).toMatchObject({ sessionId: 'part-2' })
  })

  it('上一次尝试没走 finish，同一期再 start 也换新段（不沿用旧 claim）', async () => {
    let n = 0
    const startFreshPart = vi.fn(async () => started(`part-${String(++n)}`))
    const runner = createDailyBriefProviderRunner({
      port: { invoke: invokeWith({ state: 'completed', runId: 'r', text: 'ok' }), startFreshPart },
      botId: 'bot-rabbit', timeoutMs: 1_000, log: () => undefined
    })

    const first = await runner.start({ date: '2026-12-24', periodId: 'default', locale: 'zh-CN', prompt: 'p' })
    const second = await runner.start({ date: '2026-12-24', periodId: 'default', locale: 'zh-CN', prompt: 'p2' })

    expect(startFreshPart).toHaveBeenCalledTimes(2)
    expect([first.sessionId, second.sessionId]).toEqual(['part-1', 'part-2'])
  })

  it('runInTaskLane 按卯兔 botId 把换段+多问链整段串行，后一单等前一单结束再换段', async () => {
    const order: string[] = []
    let part = 0
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve })
    let firstInvoke = true
    const startFreshPart = vi.fn(async (_input: Readonly<{ botId: string; signal?: AbortSignal }>) => {
      part += 1
      order.push('fresh:bot-rabbit-lane')
      return started(`part-${String(part)}`)
    })
    const invoke = vi.fn(async (request: { sessionId?: string }) => {
      order.push(`invoke:${request.sessionId ?? 'old'}`)
      if (firstInvoke) {
        firstInvoke = false
        await firstGate
      }
      return {
        outcome: { state: 'completed' as const, runId: 'r', text: 'ok' },
        runId: 'r', replayed: false, mode: 'queued' as const, fieldNames: []
      }
    })
    const runner = createDailyBriefProviderRunner({
      port: { invoke, startFreshPart },
      botId: 'bot-rabbit-lane', timeoutMs: 1_000, log: () => undefined
    })
    const runInTaskLane = runner.runInTaskLane
    if (runInTaskLane === undefined) throw new Error('runner.runInTaskLane is missing')
    const runTask = (label: string, date: string) => runInTaskLane(`briefing:${date}:default:zh-CN`, async () => {
      order.push(`${label}:begin`)
      const first = await runner.start({ date, periodId: 'default', locale: 'zh-CN', prompt: 'p' })
      await runner.continue(first.sessionId, 'writing')
      await runner.finish(first.sessionId, 'accepted')
      order.push(`${label}:end`)
    })

    const a = runTask('A', '2026-12-24')
    await Promise.resolve()
    const b = runTask('B', '2026-12-25')
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(order).not.toContain('B:begin')
    expect(order.filter((step) => step === 'fresh:bot-rabbit-lane')).toHaveLength(1)

    releaseFirst()
    await Promise.all([a, b])

    expect(order).toEqual([
      'A:begin', 'fresh:bot-rabbit-lane', 'invoke:part-1', 'invoke:part-1', 'A:end',
      'B:begin', 'fresh:bot-rabbit-lane', 'invoke:part-2', 'invoke:part-2', 'B:end'
    ])
  })
})

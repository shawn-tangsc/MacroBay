import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { InvocationPort, InvocationResult } from '@platform/ai/agent/capabilities/invocation'
import { runInBotLane } from '@platform/ai/agent/frameworks/dsh/dshBotLane'
import {
  beginAnalysisRun, claimFreshPartForRun, resetNewsRunContextForTest
} from '@platform/ai/agent/capabilities/runtime'

import {
  calendarInterpretationFailureCodes, createCalendarInterpretationInvoke, idempotencyKeyOf
} from './calendarInterpretationInvoke'
import { createCalendarInterpretationIoStore } from './calendarInterpretationIoStore'

afterEach(() => {
  resetNewsRunContextForTest()
})

/**
 * 解读改走 DSH 丑牛（用户 2026-12-15）：换的是调用点，不是契约。
 *
 * 判据只看两件事：**端口收到了什么**（botId、幂等键、正文）与**回执行写了什么**（状态、明细码、
 * 题面留不留）。措辞不出现在断言里——那是 bot 的 skill 管的事。
 */
const identity = { eventKey: 'US.CPI.RELEASE.2026-M10', dataKey: 'dk-1', locale: 'zh-CN' as const, generation: 2 }

function ioStore(): ReturnType<typeof createCalendarInterpretationIoStore> {
  return createCalendarInterpretationIoStore(new DatabaseSync(':memory:') as never)
}

function portReturning(result: InvocationResult): { port: InvocationPort; calls: Array<Record<string, unknown>> } {
  const calls: Array<Record<string, unknown>> = []
  const port: InvocationPort = {
    invoke: async (input) => { calls.push(input as unknown as Record<string, unknown>); return result },
    startFreshPart: async () => ({ state: 'started', sessionId: 'fresh-default' } as const)
  }
  return { port, calls }
}

const completed = (text: string): InvocationResult => ({
  outcome: { state: 'completed', runId: 'run-1', text },
  runId: 'run-1', mode: 'terminal', fieldNames: ['output'], replayed: false
})

const request = {
  taskId: 'market-intelligence.calendar-interpretation:US.CPI.RELEASE.2026-M10:dk-1',
  identity,
  messages: [{ role: 'user' as const, content: '任务：解读这条宏观发布。' }, { role: 'user' as const, content: '{"values":{"actual":"3.2%"}}' }],
  parse: (value: unknown) => ({ text: typeof value === 'string' ? value : '' })
}

describe('解读调用点：DSH 丑牛', () => {
  it('解析不到运行时 → 具名 dsh-runtime-unavailable，不发任何请求、不落回执、不退回本地模型', async () => {
    const io = ioStore()
    const invoke = createCalendarInterpretationInvoke({ resolveRuntime: async () => undefined, timeoutMs: 1_000, io })
    const result = await invoke(request)
    expect(result.ok).toBe(false)
    expect(result).toMatchObject({ errorCode: 'model-not-ready', failureDetailCode: calendarInterpretationFailureCodes.runtimeUnavailable })
    expect(io.readByEventKey({ eventKey: identity.eventKey })).toHaveLength(0)
  })

  it('端口收到丑牛的 botId、解读身份做幂等键、正文是两条消息拼起来的那一段', async () => {
    const { port, calls } = portReturning(completed('正文一段'))
    const invoke = createCalendarInterpretationInvoke({ resolveRuntime: async () => ({ port, botId: 'session-ox' }), timeoutMs: 1_000 })
    const result = await invoke(request)
    expect(result).toMatchObject({ ok: true, output: { text: '正文一段' }, providerId: 'dsh', modelId: 'session-ox' })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      botId: 'session-ox',
      idempotencyKey: `calendar-interpretation:${identity.eventKey}:${identity.dataKey}:${identity.locale}:${identity.generation}`,
      timeoutMs: 1_000
    })
    expect(String(calls[0]!.text)).toContain('任务：解读这条宏观发布。')
    expect(String(calls[0]!.text)).toContain('{"values":{"actual":"3.2%"}}')
  })

  it('每个解读任务开始前先开干净 part，并把新 sessionId 带进这次调用', async () => {
    const events: string[] = []
    const freshCalls: Array<Record<string, unknown>> = []
    const calls: Array<Record<string, unknown>> = []
    const port: InvocationPort = {
      startFreshPart: async (input) => {
        events.push('fresh')
        freshCalls.push(input as unknown as Record<string, unknown>)
        expect(input.botId).toBe('session-ox')
        return { state: 'started', sessionId: 'fresh-part-1' }
      },
      invoke: async (input) => { events.push('invoke'); calls.push(input as unknown as Record<string, unknown>); return completed('正文一段') }
    }
    const invoke = createCalendarInterpretationInvoke({ resolveRuntime: async () => ({ port, botId: 'session-ox' }), timeoutMs: 1_000 })
    const result = await invoke(request)
    expect(result).toMatchObject({ ok: true })
    expect(events).toEqual(['fresh', 'invoke'])
    expect(calls[0]).toMatchObject({ botId: 'session-ox', sessionId: 'fresh-part-1' })
    // 忙时由端口排队等当前轮结束（平台统一口径），这里不传 2 秒超时信号把排队截断。
    expect(freshCalls).toEqual([{ botId: 'session-ox' }])
    // 换段结果随 trace 落账：运行行据此能说出「这次发到了哪个新段」。
    expect(result.trace).toMatchObject({ sessionId: 'fresh-part-1' })
  })

  it('两个解读任务各换各的 part：后一单不复用前一单换出来的新段', async () => {
    let freshCount = 0
    const freshCalls: Array<Record<string, unknown>> = []
    const calls: Array<Record<string, unknown>> = []
    const port: InvocationPort = {
      startFreshPart: async (input) => {
        freshCalls.push(input as unknown as Record<string, unknown>)
        freshCount += 1
        return { state: 'started', sessionId: `fresh-${freshCount}` }
      },
      invoke: async (input) => { calls.push(input as unknown as Record<string, unknown>); return completed('正文一段') }
    }
    const invoke = createCalendarInterpretationInvoke({ resolveRuntime: async () => ({ port, botId: 'session-ox' }), timeoutMs: 1_000 })
    await invoke(request)
    await invoke(request)
    expect(freshCalls).toHaveLength(2)
    expect(calls.map((call) => call.sessionId)).toEqual(['fresh-1', 'fresh-2'])
  })

  it('换段没开成只记 MI_DSH_FRESH_PART，每次任务各记各的 runId；两条都具名失败、不向旧段发问', async () => {
    const logs: Array<{ level: string; event: string; fields: Record<string, unknown> }> = []
    const calls: Array<Record<string, unknown>> = []
    const port: InvocationPort = {
      startFreshPart: async () => ({ state: 'not-started', code: 'dsh-part-busy' }),
      invoke: async (input) => { calls.push(input as unknown as Record<string, unknown>); return completed('正文一段') }
    }
    const invoke = createCalendarInterpretationInvoke({
      resolveRuntime: async () => ({ port, botId: 'session-ox' }), timeoutMs: 1_000,
      log: (level, event, fields) => logs.push({ level, event, fields: fields ?? {} })
    })
    await expect(invoke(request)).resolves.toMatchObject({
      ok: false, failureDetailCode: calendarInterpretationFailureCodes.freshPartFailed
    })
    await expect(invoke(request)).resolves.toMatchObject({
      ok: false, failureDetailCode: calendarInterpretationFailureCodes.freshPartFailed
    })
    const freshLogs = logs.filter((line) => line.event === 'MI_DSH_FRESH_PART')
    expect(freshLogs).toHaveLength(2)
    expect(freshLogs.every((line) => line.fields.surface === 'calendar-interpretation'
      && line.fields.botId === 'session-ox'
      && line.fields.state === 'not-started'
      && line.fields.code === 'dsh-part-busy')).toBe(true)
    expect(new Set(freshLogs.map((line) => line.fields.runId)).size).toBe(2)
    expect(calls).toHaveLength(0)
  })

  it('同一 bot 上另一条 run 正占着会话时不抢它的 part：记 another-analysis-active，本单具名失败、不落旧段', async () => {
    const logs: Array<{ level: string; event: string; fields: Record<string, unknown> }> = []
    const freshCalls: Array<Record<string, unknown>> = []
    const calls: Array<Record<string, unknown>> = []
    const port: InvocationPort = {
      startFreshPart: async (input) => { freshCalls.push(input as unknown as Record<string, unknown>); return { state: 'started', sessionId: 'fresh-cut' } },
      invoke: async (input) => { calls.push(input as unknown as Record<string, unknown>); return completed('正文一段') }
    }
    beginAnalysisRun('other-run')
    expect(claimFreshPartForRun('other-run', 'session-ox')).toBe('claim')
    const invoke = createCalendarInterpretationInvoke({
      resolveRuntime: async () => ({ port, botId: 'session-ox' }), timeoutMs: 1_000,
      log: (level, event, fields) => logs.push({ level, event, fields: fields ?? {} })
    })
    await expect(invoke(request)).resolves.toMatchObject({
      ok: false, failureDetailCode: calendarInterpretationFailureCodes.freshPartFailed
    })
    expect(freshCalls).toHaveLength(0)
    expect(calls).toHaveLength(0)
    expect(logs.some((line) => line.event === 'MI_DSH_FRESH_PART'
      && line.fields.surface === 'calendar-interpretation'
      && line.fields.code === 'another-analysis-active')).toBe(true)
  })

  it('MACROBAY_FRESH_PART_BEFORE_TASK=0 整体回滚：不换段、照常发', async () => {
    const previous = process.env.MACROBAY_FRESH_PART_BEFORE_TASK
    process.env.MACROBAY_FRESH_PART_BEFORE_TASK = '0'
    try {
      const freshCalls: Array<Record<string, unknown>> = []
      const calls: Array<Record<string, unknown>> = []
      const port: InvocationPort = {
        startFreshPart: async (input) => { freshCalls.push(input as unknown as Record<string, unknown>); return { state: 'started', sessionId: 'fresh-1' } },
        invoke: async (input) => { calls.push(input as unknown as Record<string, unknown>); return completed('正文一段') }
      }
      const invoke = createCalendarInterpretationInvoke({ resolveRuntime: async () => ({ port, botId: 'session-ox' }), timeoutMs: 1_000 })
      await expect(invoke(request)).resolves.toMatchObject({ ok: true })
      expect(freshCalls).toHaveLength(0)
      expect(calls).toHaveLength(1)
      expect(calls[0]).not.toHaveProperty('sessionId')
    } finally {
      if (previous === undefined) delete process.env.MACROBAY_FRESH_PART_BEFORE_TASK
      else process.env.MACROBAY_FRESH_PART_BEFORE_TASK = previous
    }
  })

  it('同一 bot 两个解读任务并发：整段走 bot lane 串行，后一单等前一单结束再换段', async () => {
    const events: string[] = []
    let releaseFirst!: () => void
    const firstHeld = new Promise<void>((resolve) => { releaseFirst = resolve })
    let freshCount = 0
    let invokeCount = 0
    const port: InvocationPort = {
      startFreshPart: async () => {
        freshCount += 1
        const sessionId = `fresh-${freshCount}`
        events.push(`fresh:${sessionId}`)
        return { state: 'started', sessionId }
      },
      invoke: async () => {
        invokeCount += 1
        const index = invokeCount
        events.push(`invoke-start:${index}`)
        if (index === 1) await firstHeld
        events.push(`invoke-end:${index}`)
        return completed('正文一段')
      }
    }
    const invoke = createCalendarInterpretationInvoke({
      resolveRuntime: async () => ({ port, botId: 'session-ox-lane-serial' }), timeoutMs: 1_000
    })
    const first = invoke(request)
    await vi.waitFor(() => expect(events).toEqual(['fresh:fresh-1', 'invoke-start:1']))
    const second = invoke(request)
    // 第二单已发出但还在排队：第一单结束前既不能换段，也不能发请求。
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(events).toEqual(['fresh:fresh-1', 'invoke-start:1'])
    releaseFirst()
    await Promise.all([first, second])
    expect(events).toEqual([
      'fresh:fresh-1', 'invoke-start:1', 'invoke-end:1',
      'fresh:fresh-2', 'invoke-start:2', 'invoke-end:2'
    ])
  })

  it('同 bot 被 ask_bot 等别的入口占着时排队等它结束再换段，不落旧 part', async () => {
    const freshCalls: string[] = []
    const calls: Array<Record<string, unknown>> = []
    const port: InvocationPort = {
      startFreshPart: async (input) => { freshCalls.push(input.botId); return { state: 'started', sessionId: 'fresh-lane' } },
      invoke: async (input) => { calls.push(input as unknown as Record<string, unknown>); return completed('正文一段') }
    }
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    const otherEntry = runInBotLane({ botId: 'session-ox-lane-ask', workKey: 'ask-bot-1' }, async () => { await held })
    const invoke = createCalendarInterpretationInvoke({
      resolveRuntime: async () => ({ port, botId: 'session-ox-lane-ask' }), timeoutMs: 1_000
    })
    const pending = invoke(request)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(freshCalls).toEqual([])
    expect(calls).toEqual([])
    release()
    await otherEntry
    await expect(pending).resolves.toMatchObject({ ok: true })
    expect(freshCalls).toEqual(['session-ox-lane-ask'])
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ sessionId: 'fresh-lane' })
  })

  it('换段没开成（忙）→ 本单具名失败，零 invoke，不落旧段', async () => {
    const calls: Array<Record<string, unknown>> = []
    const port: InvocationPort = {
      startFreshPart: async () => ({ state: 'not-started', code: 'dsh-part-busy' }),
      invoke: async (input) => { calls.push(input as unknown as Record<string, unknown>); return completed('正文一段') }
    }
    const invoke = createCalendarInterpretationInvoke({ resolveRuntime: async () => ({ port, botId: 'session-ox' }), timeoutMs: 1_000 })
    await expect(invoke(request)).resolves.toMatchObject({
      ok: false, failureDetailCode: calendarInterpretationFailureCodes.freshPartFailed
    })
    expect(calls).toHaveLength(0)
  })

  it('成功：回执行先有题面（inflight）再回填 answered，按口径不留原文', async () => {
    const io = ioStore()
    const port: InvocationPort = {
      invoke: async () => {
        // 调用进行中：题面已经在库里，状态仍是 inflight——「先落题面」不是事后补写的。
        const [row] = io.readByEventKey({ eventKey: identity.eventKey })
        expect(row?.outputStatus).toBe('inflight')
        expect(row?.prompt).toMatchObject({ state: 'read' })
        expect(row?.botId).toBe('session-ox')
        return completed('正文一段')
      },
      startFreshPart: async () => ({ state: 'started', sessionId: 'fresh-io' } as const)
    }
    const invoke = createCalendarInterpretationInvoke({
      resolveRuntime: async () => ({ port, botId: 'session-ox' }), timeoutMs: 1_000, io
    })
    await invoke(request)
    const [row] = io.readByEventKey({ eventKey: identity.eventKey })
    expect(row).toMatchObject({ outputStatus: 'answered', generation: 2, providerId: 'dsh' })
    // 成功不留原文：题面与答复正文都抹掉，只留摘要与字节数（摘要在 complete 里重算过）。
    expect(row?.prompt).toEqual({ state: 'withheld' })
  })

  it('端口抛错 → dsh-invoke-failed，回执行留 failed 且题面原文可读', async () => {
    const io = ioStore()
    const port: InvocationPort = {
      invoke: async () => { throw new Error('socket closed') },
      startFreshPart: async () => ({ state: 'started', sessionId: 'fresh-io' } as const)
    }
    const invoke = createCalendarInterpretationInvoke({
      resolveRuntime: async () => ({ port, botId: 'session-ox' }), timeoutMs: 1_000, io
    })
    const result = await invoke(request)
    expect(result).toMatchObject({ ok: false, errorCode: 'provider-error', failureDetailCode: calendarInterpretationFailureCodes.invokeFailed })
    const [row] = io.readByEventKey({ eventKey: identity.eventKey })
    expect(row).toMatchObject({ outputStatus: 'failed', failureDetailCode: calendarInterpretationFailureCodes.invokeFailed })
    // 失败必留原文：题面仍是可读的那一段（照它就能重放）。
    expect(row?.prompt).toMatchObject({ state: 'read' })
  })

  it('端口回失败态 → 读者面仍是平台闭集，DSH 原码进明细', async () => {
    const { port } = portReturning({
      outcome: { state: 'failed', runId: 'run-9', code: 'dsh-run-failed', detail: 'ACCOUNT_QUOTA', retryable: true },
      runId: 'run-9', mode: 'queued', fieldNames: [], replayed: false
    })
    const invoke = createCalendarInterpretationInvoke({ resolveRuntime: async () => ({ port, botId: 'session-ox' }), timeoutMs: 1_000 })
    await expect(invoke(request)).resolves.toMatchObject({
      ok: false, errorCode: 'provider-error', failureDetailCode: 'dsh-run-failed'
    })
  })

  it('超时 → timeout；没跑起来 → model-not-ready（不是「模型写错了」）', async () => {
    const timedOut = portReturning({
      outcome: { state: 'timeout', runId: 'run-2', code: 'dsh-run-timeout' },
      runId: 'run-2', mode: 'queued', fieldNames: [], replayed: false
    })
    await expect(createCalendarInterpretationInvoke({
      resolveRuntime: async () => ({ port: timedOut.port, botId: 'session-ox' }), timeoutMs: 1_000
    })(request)).resolves.toMatchObject({ ok: false, errorCode: 'timeout', failureDetailCode: 'dsh-run-timeout' })

    const notReady = portReturning({
      outcome: { state: 'failed', runId: 'run-3', code: 'dsh-not-ready', retryable: true },
      runId: 'run-3', mode: 'queued', fieldNames: [], replayed: false
    })
    await expect(createCalendarInterpretationInvoke({
      resolveRuntime: async () => ({ port: notReady.port, botId: 'session-ox' }), timeoutMs: 1_000
    })(request)).resolves.toMatchObject({ ok: false, errorCode: 'model-not-ready', failureDetailCode: 'dsh-not-ready' })
  })
})

describe('解读回执行的保留期', () => {
  it('30 天前的行会在下一次 begin 时被清掉，保留期内的一行不动', () => {
    const io = ioStore()
    const day = 24 * 60 * 60 * 1000
    const at = Date.parse('2026-12-15T00:00:00.000Z')
    io.begin({ ...identity, prompt: 'old', atMs: at - 31 * day })
    io.begin({ ...identity, prompt: 'fresh', atMs: at - 29 * day })
    expect(io.readByEventKey({ eventKey: identity.eventKey })).toHaveLength(2)
    io.begin({ ...identity, prompt: 'today', atMs: at })
    const rows = io.readByEventKey({ eventKey: identity.eventKey })
    expect(rows).toHaveLength(2)
    expect(rows.every((row) => row.prompt.state === 'read')).toBe(true)
  })
})

describe('幂等键', () => {
  it('同一份数据同一语言同一版 → 同一个键；换语言或换版就是另一个键', () => {
    const base = idempotencyKeyOf(identity)
    expect(idempotencyKeyOf({ ...identity })).toBe(base)
    expect(idempotencyKeyOf({ ...identity, locale: 'en-US' })).not.toBe(base)
    expect(idempotencyKeyOf({ ...identity, generation: 3 })).not.toBe(base)
    expect(base).toContain(identity.eventKey)
  })
})

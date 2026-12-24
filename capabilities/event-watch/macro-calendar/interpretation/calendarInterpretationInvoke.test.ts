import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it, vi } from 'vitest'

import type { InvocationPort, InvocationResult } from '@platform/ai/agent/capabilities/invocation'

import {
  calendarInterpretationFailureCodes, createCalendarInterpretationInvoke, idempotencyKeyOf
} from './calendarInterpretationInvoke'
import { createCalendarInterpretationIoStore } from './calendarInterpretationIoStore'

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
    startFreshPart: async () => ({ state: 'not-started', code: 'dsh-new-part-unsupported' } as const)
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
    const calls: Array<Record<string, unknown>> = []
    const port: InvocationPort = {
      startFreshPart: async (input) => { events.push('fresh'); expect(input.botId).toBe('session-ox'); return { state: 'started', sessionId: 'fresh-part-1' } },
      invoke: async (input) => { events.push('invoke'); calls.push(input as unknown as Record<string, unknown>); return completed('正文一段') }
    }
    const invoke = createCalendarInterpretationInvoke({ resolveRuntime: async () => ({ port, botId: 'session-ox' }), timeoutMs: 1_000 })
    await expect(invoke(request)).resolves.toMatchObject({ ok: true })
    expect(events).toEqual(['fresh', 'invoke'])
    expect(calls[0]).toMatchObject({ botId: 'session-ox', sessionId: 'fresh-part-1' })
  })

  it('换段没开成（忙/不支持）只记日志、照常发，且不把旧段猜成新段', async () => {
    const calls: Array<Record<string, unknown>> = []
    const port: InvocationPort = {
      startFreshPart: async () => ({ state: 'not-started', code: 'dsh-part-busy' }),
      invoke: async (input) => { calls.push(input as unknown as Record<string, unknown>); return completed('正文一段') }
    }
    const invoke = createCalendarInterpretationInvoke({ resolveRuntime: async () => ({ port, botId: 'session-ox' }), timeoutMs: 1_000 })
    await expect(invoke(request)).resolves.toMatchObject({ ok: true })
    expect(calls).toHaveLength(1)
    expect(calls[0]).not.toHaveProperty('sessionId')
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
      startFreshPart: async () => ({ state: 'not-started', code: 'dsh-new-part-unsupported' } as const)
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
      startFreshPart: async () => ({ state: 'not-started', code: 'dsh-new-part-unsupported' } as const)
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

import { describe, expect, it, vi } from 'vitest'

import type { InvocationOutcome } from '@platform/ai/agent/capabilities/invocation'
import { createDailyBriefProviderRunner } from '@capabilities/briefing'

/**
 * 日报生成走 DSH 卯兔（runner 层换实现，下游六块校验/存库/推送一行不改）。
 * 事实包整段作为首条消息发出；失败具名；trace 交回去写 attempts。
 */
const invokeWith = (outcome: InvocationOutcome, toolCalls: readonly Readonly<{ name: string; callId: string | null }>[] = []) =>
  vi.fn(async () => ({ outcome, runId: 'session-1046036e', replayed: false, mode: 'queued' as const, fieldNames: ['output', 'runId', 'status'], toolCalls }))

describe('DSH 日报 runner', () => {
  it('sends the fact packet as the first message under a fixed idempotency key', async () => {
    const invoke = invokeWith({ state: 'completed', runId: 'session-1046036e', text: '六块正文' })
    const runner = createDailyBriefProviderRunner({
      port: {
        invoke,
        // 随带平台的端口改动（`b5bb5d137` 把 `startFreshPart` 变必填）：日报不复用会话，按旧能力给 not-started。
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

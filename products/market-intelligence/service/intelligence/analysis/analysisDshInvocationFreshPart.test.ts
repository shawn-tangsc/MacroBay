import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DshFreshPartOutcome } from '@platform/desktop/main/dsh/dshInvocationPort'
import { resetAnalysisDiagnosticLog, setAnalysisDiagnosticLog } from './analysisDiagnosticLog'
import { createDshAnalysisInvocation } from './analysisDshInvocation'

/**
 * 每个新任务开工前先换一段干净 part（用户 2026-12-12 定）。
 *
 * 与 2026-12-08 那条「分析绝不主动开 new-part」的旧判据相反，原因写清楚：旧实现在**每次调用前**
 * 都换、没有上界，撞忙后第一问白等超时；现在只在**该 task 的第一次调用前**换一次，2 秒上界，
 * 忙/失败只记日志、照常开跑。旧用例由本文件接管，不保留「绝不调用」的断言。
 */

type StartResult = DshFreshPartOutcome

function harness(input: {
  start?: () => Promise<StartResult>
  enabled?: boolean
} = {}) {
  const order: string[] = []
  const startFreshPart = vi.fn(async (_request: { botId: string; signal?: AbortSignal }): Promise<StartResult> => {
    order.push('fresh')
    return input.start?.() ?? { state: 'started' as const, sessionId: 'session-fresh' }
  })
  const invoke = vi.fn(async (request: { idempotencyKey: string }) => {
    order.push(`call:${request.idempotencyKey}`)
    return {
      outcome: { state: 'completed' as const, runId: 'run-1', text: '{}' },
      runId: 'run-1', replayed: false, mode: 'terminal' as const, fieldNames: []
    }
  })
  const author = createDshAnalysisInvocation({
    resolveRuntime: async () => ({ botId: 'session-monkey', port: { startFreshPart, invoke } as never }),
    timeoutMs: 1_000,
    ...(input.enabled === false ? {} : { freshPartBeforeRun: true })
  })
  return { author, order, startFreshPart, invoke }
}

const ask = (overrides: Record<string, unknown> = {}) => ({
  taskId: 'run-1', messages: [], parse: (value: unknown) => value, ...overrides
})

beforeEach(() => setAnalysisDiagnosticLog(() => undefined))
afterEach(() => resetAnalysisDiagnosticLog())

describe('新闻分析：下一单开始前换一段干净 part', () => {
  it('第一次问之前先换一次，然后才发问', async () => {
    const h = harness()

    await h.author.invoke(ask() as never)

    expect(h.order).toEqual(['fresh', 'call:analysis:run-1:1'])
    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
    expect(h.startFreshPart).toHaveBeenCalledWith(expect.objectContaining({ botId: 'session-monkey' }))
    // 不自己指定 sessionId：换段后落 bot 的当前 part。
    expect(h.invoke).toHaveBeenCalledWith(expect.not.objectContaining({ sessionId: expect.anything() }))
  })

  it('同一单的第二问不重复换（四问中途不换）', async () => {
    const h = harness()
    await h.author.invoke(ask() as never)
    await h.author.invoke(ask() as never)

    expect(h.order).toEqual(['fresh', 'call:analysis:run-1:1', 'call:analysis:run-1:2'])
    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
  })

  it('连续两次分析：每一单都换，不是只在第一次换', async () => {
    const h = harness()
    await h.author.invoke(ask({ taskId: 'run-1' }) as never)
    await h.author.invoke(ask({ taskId: 'run-2' }) as never)

    expect(h.order).toEqual(['fresh', 'call:analysis:run-1:1', 'fresh', 'call:analysis:run-2:1'])
    expect(h.startFreshPart).toHaveBeenCalledTimes(2)
  })

  it('文本多轮（invokeText）同样在首问前换一次', async () => {
    const h = harness()
    await h.author.invokeText({ taskId: 'run-text', messages: [], timeoutMs: 1_000 })

    expect(h.order[0]).toBe('fresh')
    expect(h.order[1]).toMatch(/^call:text:run-text:/)
    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
  })

  it('换段失败（忙）→ 照样开跑、只记一条、不重试', async () => {
    const logs: Array<{ level: string; event: string; fields: Record<string, unknown> }> = []
    setAnalysisDiagnosticLog((level, event, fields) => { logs.push({ level, event, fields: fields ?? {} }) })
    const h = harness({ start: async () => ({ state: 'not-started', code: 'dsh-part-busy', detail: 'busy' }) })

    const result = await h.author.invoke(ask() as never)

    expect(result).toMatchObject({ ok: true })
    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
    expect(h.order).toEqual(['fresh', 'call:analysis:run-1:1'])
    expect(logs).toEqual([{
      level: 'info',
      event: 'MI_DSH_FRESH_PART',
      fields: { runId: 'run-1', botId: 'session-monkey', state: 'not-started', code: 'dsh-part-busy', detail: 'busy' }
    }])
  })

  it('换段抛错 → 分析不失败、不重试，日志带 fresh-part-threw', async () => {
    const logs: Array<{ level: string; event: string; fields: Record<string, unknown> }> = []
    setAnalysisDiagnosticLog((level, event, fields) => { logs.push({ level, event, fields: fields ?? {} }) })
    const h = harness({ start: async () => { throw new Error('socket hang up') } })

    const result = await h.author.invoke(ask() as never)

    expect(result).toMatchObject({ ok: true })
    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
    expect(logs[0]).toMatchObject({
      level: 'warn', event: 'MI_DSH_FRESH_PART',
      fields: { runId: 'run-1', state: 'not-started', code: 'fresh-part-threw', detail: 'socket hang up' }
    })
  })

  it('开关关掉（freshPartBeforeRun 不传）→ 一次都不换', async () => {
    const h = harness({ enabled: false })
    await h.author.invoke(ask() as never)

    expect(h.startFreshPart).not.toHaveBeenCalled()
    expect(h.order).toEqual(['call:analysis:run-1:1'])
  })
})

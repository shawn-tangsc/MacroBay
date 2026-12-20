import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FreshPartOutcome } from '@platform/ai/agent/capabilities/invocation'
import { resetAnalysisDiagnosticLog, setAnalysisDiagnosticLog } from '@platform/ai/analysis-run/run/diagnosticLog'
import { createDshAnalysisInvocation } from './dshInvocation'
import {
  beginNewsAnalysisRun,
  endNewsAnalysisRun,
  resetNewsRunContextForTest
} from '@platform/ai/agent/capabilities/runtime'

/**
 * 新闻分析：换 part 只发生在**上一单整条链结束之后、下一单第一问之前**。
 *
 * 2026-12-13 真库事故：多问链 taskId 是 `${runId}:q1`、`:q2`，按 taskId 记账会在链中间换掉会话，
 * 后几问落进没有前文的新 part，模型只能寒暄。现在按 runId 记账，并由新闻轮次接线 begin/end；
 * 链中途、或另一条链在跑，一律不换。
 */

type StartResult = FreshPartOutcome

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
    buildTaskMessages: () => [],
    ...(input.enabled === false ? {} : { freshPartBeforeRun: true })
  })
  return { author, order, startFreshPart, invoke }
}

const ask = (taskId: string) => ({ taskId, messages: [], parse: (value: unknown) => value })

beforeEach(() => setAnalysisDiagnosticLog(() => undefined))
afterEach(() => {
  resetNewsRunContextForTest()
  resetAnalysisDiagnosticLog()
})

describe('新闻分析：换 part 的时机', () => {
  it('第一问之前换一次，然后才发问', async () => {
    const h = harness()
    beginNewsAnalysisRun('run-1')

    await h.author.invoke(ask('run-1:q1') as never)

    expect(h.order[0]).toBe('fresh')
    expect(h.order[1]).toBe('call:analysis:run-1:q1:1')
    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
  })

  it('多问链中途的第二问不换（同一 run 只一次）', async () => {
    const h = harness()
    beginNewsAnalysisRun('run-1')
    await h.author.invoke(ask('run-1:q1') as never)
    await h.author.invoke(ask('run-1:q2') as never)

    expect(h.order.filter((step) => step === 'fresh')).toHaveLength(1)
    expect(h.order).toEqual([
      'fresh', 'call:analysis:run-1:q1:1', 'call:analysis:run-1:q2:1'
    ])
  })

  it('单与单之间：上一单 end 后，下一单第一问前再换', async () => {
    const h = harness()
    beginNewsAnalysisRun('run-1')
    await h.author.invoke(ask('run-1:q1') as never)
    endNewsAnalysisRun('run-1')

    beginNewsAnalysisRun('run-2')
    await h.author.invoke(ask('run-2:q1') as never)

    expect(h.order).toEqual([
      'fresh', 'call:analysis:run-1:q1:1',
      'fresh', 'call:analysis:run-2:q1:1'
    ])
    expect(h.startFreshPart).toHaveBeenCalledTimes(2)
  })

  it('另一条链正在进行时，不切它的 part', async () => {
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    setAnalysisDiagnosticLog((_level, event, fields) => { logs.push({ event, fields: fields ?? {} }) })
    const h = harness()
    beginNewsAnalysisRun('run-1')
    await h.author.invoke(ask('run-1:q1') as never)

    // run-2 想开始，但 run-1 的链还没结束：begin 不抢占，换 part 请求也不许执行。
    expect(beginNewsAnalysisRun('run-2')).toBe(false)
    await h.author.invoke(ask('run-2:q1') as never)

    expect(h.order.filter((step) => step === 'fresh')).toHaveLength(1)
    expect(logs.some((line) => line.event === 'MI_DSH_FRESH_PART'
      && line.fields.runId === 'run-2' && line.fields.code === 'another-analysis-active')).toBe(true)
  })

  it('没有 begin（不是新闻链）→ 即使开关开着也不换', async () => {
    const h = harness()
    await h.author.invoke(ask('run-1:q1') as never)

    expect(h.startFreshPart).not.toHaveBeenCalled()
    expect(h.order).toEqual(['call:analysis:run-1:q1:1'])
  })

  it('文本多轮（invokeText）同样只在链的第一问前换', async () => {
    const h = harness()
    beginNewsAnalysisRun('run-text')
    await h.author.invokeText({ taskId: 'run-text:q1', messages: [], timeoutMs: 1_000 })
    await h.author.invokeText({ taskId: 'run-text:q2', messages: [], timeoutMs: 1_000 })

    expect(h.order.filter((step) => step === 'fresh')).toHaveLength(1)
    expect(h.order[0]).toBe('fresh')
  })

  it('换段失败（忙）→ 照样开跑、只记一条、不重试', async () => {
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    setAnalysisDiagnosticLog((_level, event, fields) => { logs.push({ event, fields: fields ?? {} }) })
    const h = harness({ start: async () => ({ state: 'not-started', code: 'dsh-part-busy', detail: 'busy' }) })
    beginNewsAnalysisRun('run-1')

    const result = await h.author.invoke(ask('run-1:q1') as never)

    expect(result).toMatchObject({ ok: true })
    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
    expect(logs).toEqual([{
      event: 'MI_DSH_FRESH_PART',
      fields: { runId: 'run-1', botId: 'session-monkey', state: 'not-started', code: 'dsh-part-busy', detail: 'busy' }
    }])
  })

  it('换段抛错 → 分析不失败、不重试，日志带 fresh-part-threw', async () => {
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    setAnalysisDiagnosticLog((_level, event, fields) => { logs.push({ event, fields: fields ?? {} }) })
    const h = harness({ start: async () => { throw new Error('socket hang up') } })
    beginNewsAnalysisRun('run-1')

    const result = await h.author.invoke(ask('run-1:q1') as never)

    expect(result).toMatchObject({ ok: true })
    expect(h.startFreshPart).toHaveBeenCalledTimes(1)
    expect(logs[0]).toMatchObject({
      event: 'MI_DSH_FRESH_PART',
      fields: { runId: 'run-1', state: 'not-started', code: 'fresh-part-threw', detail: 'socket hang up' }
    })
  })

  it('开关关掉（freshPartBeforeRun 不传）→ 一次都不换', async () => {
    const h = harness({ enabled: false })
    beginNewsAnalysisRun('run-1')
    await h.author.invoke(ask('run-1:q1') as never)

    expect(h.startFreshPart).not.toHaveBeenCalled()
  })
})

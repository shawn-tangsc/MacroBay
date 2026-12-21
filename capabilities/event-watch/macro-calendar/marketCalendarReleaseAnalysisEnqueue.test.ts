import { describe, expect, it, vi } from 'vitest'

import { createCalendarReleaseAnalysisEnqueue } from '@capabilities/event-watch'

type SignalAnalysisRequest = Parameters<Parameters<typeof createCalendarReleaseAnalysisEnqueue>[0]['requestAnalysis']>[0]

/**
 * 待跑表 → 分析入队的适配：形状由合同校验（`assertSignalRequest`），这里钉住会被静默搞坏的事。
 */
const dueAt = '2026-11-27T13:15:00.000Z'
const queued = { state: 'queued' as const, groupId: 'g', attemptLedgerId: 'l', jobRunId: 'r' }

function adapter(outcome: unknown = queued) {
  const requestAnalysis = vi.fn(async (_request: SignalAnalysisRequest) => outcome as typeof queued)
  return { enqueue: createCalendarReleaseAnalysisEnqueue({ requestAnalysis }), requestAnalysis }
}

describe('日历发布分析入队适配', () => {
  it('把每一行说成「同一场发布的同一次运行」', async () => {
    const { enqueue, requestAnalysis } = adapter()
    await enqueue({ releaseKey: 'US.CPI|2026-10|2026-11-27', phase: 'initial', dueAt })

    const request = requestAnalysis.mock.calls[0]![0]
    expect(request.groupType).toBe('macro')
    expect(request.signals).toHaveLength(1)
    expect(request.signals[0]!.signal).toMatchObject({
      moduleId: 'macro-calendar',
      // 首份与复盘是两个规则名：混成一个，账本就分不清这次花的钱买的是哪一份。
      ruleId: 'release-initial',
      severity: 'high',
      observedAt: dueAt,
      asset: null,
      readiness: 'available',
      triggerOwner: 'module-signal'
    })
    // 去重键由合同构造（时刻桶由 cadence 决定），不是这里手拼的。
    expect(request.signals[0]!.signal.dedupeKey).toContain('macro-calendar')
    expect(request.signals[0]!.signal.dedupeKey).toContain('release-initial')
  })

  it('把这场发布的事件键带进请求（运行行靠它知道自己分析的是哪一场）', async () => {
    const { enqueue, requestAnalysis } = adapter()
    await enqueue({ releaseKey: 'US.CPI|2026-10|2026-11-27', phase: 'initial', dueAt })
    // releaseKey 的第一段就是事件键：格式知识只在 `marketCalendarAnalysisReleaseKey` 一处，由往返用例钉住。
    expect(requestAnalysis.mock.calls[0]![0].eventKey).toBe('US.CPI')
  })

  it('判定时记的门槛进 values：数字进、枚举不进', async () => {
    const { enqueue, requestAnalysis } = adapter()
    await enqueue({
      releaseKey: 'US.CPI|2026-10|2026-11-27', phase: 'initial', dueAt,
      triggerBasis: { thresholdPp: 0.2, observedPp: 2.1 }
    })
    expect(requestAnalysis.mock.calls[0]![0].signals[0]!.signal.values)
      .toEqual({ dueOffsetMinutes: 15, thresholdPp: 0.2, observedPp: 2.1 })
  })

  it('同一场发布同一阶段，两次入队得到同一个去重键', async () => {
    const { enqueue, requestAnalysis } = adapter()
    await enqueue({ releaseKey: 'US.CPI|2026-10|2026-11-27', phase: 'review', dueAt })
    await enqueue({ releaseKey: 'US.CPI|2026-10|2026-11-27', phase: 'review', dueAt })

    const keys = requestAnalysis.mock.calls.map(call => call[0].signals[0]!.signal.dedupeKey)
    expect(keys[0]).toBe(keys[1])
  })

  it('能力关掉时如实回报 disabled（调用方据此记 source-disabled，不假装已排上）', async () => {
    const { enqueue } = adapter({ state: 'disabled' })
    await expect(enqueue({ releaseKey: 'k', phase: 'initial', dueAt })).resolves.toBe('disabled')
  })
})

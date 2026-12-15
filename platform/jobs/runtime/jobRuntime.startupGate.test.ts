import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createJobRuntime } from './jobRuntime'
import { createStartupQuietWindow } from './startupQuietWindow'

/**
 * 启动静默窗（2026-12-09）：首帧之后 10 秒内后台作业等窗口结束再跑，
 * **用户主动**的不受限；被推迟的作业不丢、不重复。
 *
 * 判据（Chief）：
 *  a 冷启动后首页可交互/出齐的耗时 —— 只能真机量，这里给的是机制；
 *  b 首帧后 10 秒内，模型类作业启动次数 = 0；
 *  c 10 秒后照常跑，不丢、不重复触发；
 *  d 用户主动（立即运行）不受静默窗限制。
 */
function definition(id: string, handlerId: string, trigger: { kind: 'manual' | 'startup' } = { kind: 'manual' }) {
  return {
    id,
    owner: 'platform' as const,
    handlerId,
    title: id,
    trigger,
    payload: {}
  }
}

describe('作业运行时的启动静默窗', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('静默窗内：后台派发被推迟并点名，窗口结束后恰好跑一次（b + c）', async () => {
    const deferred: string[] = []
    const runs: string[] = []
    const gate = createStartupQuietWindow({ onDeferred: (info) => deferred.push(info.jobId) })
    const runtime = createJobRuntime({ startupGate: gate })
    runtime.registerHandler('model-call', async () => {
      runs.push('model-call')
    })
    setSchedule(runtime, definition('job-model', 'model-call', { kind: 'startup' }))

    gate.arm()
    const pending = runtime.enqueueStartup('job-model')

    await vi.advanceTimersByTimeAsync(5_000)
    expect(runs).toEqual([])
    expect(deferred).toEqual(['job-model'])

    await vi.advanceTimersByTimeAsync(5_000)
    await pending
    expect(runs).toEqual(['model-call'])
  })

  it('用户主动的「立即运行」不进静默窗（d）', async () => {
    const runs: string[] = []
    const gate = createStartupQuietWindow({})
    const runtime = createJobRuntime({ startupGate: gate })
    runtime.registerHandler('model-call', async () => {
      runs.push('model-call')
    })
    setSchedule(runtime, definition('job-model', 'model-call'))

    gate.arm()
    await runtime.enqueueManual('job-model')

    expect(runs).toEqual(['model-call'])
  })

  it('自动路径用 enqueueManual 时显式 deferDuringStartupQuiet 才进窗，默认（用户）不进', async () => {
    const runs: string[] = []
    const gate = createStartupQuietWindow({})
    const runtime = createJobRuntime({ startupGate: gate })
    runtime.registerHandler('collect', async () => {
      runs.push('collect')
    })
    setSchedule(runtime, definition('job-automatic', 'collect'))

    gate.arm()
    const deferred = runtime.enqueueManual('job-automatic', { deferDuringStartupQuiet: true })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(runs).toEqual([])

    // 同一作业的「用户点了」路径（默认）不受影响：立刻跑
    await runtime.enqueueManual('job-automatic')
    expect(runs).toEqual(['collect'])

    await vi.advanceTimersByTimeAsync(9_000)
    await deferred
    expect(runs).toEqual(['collect', 'collect'])
  })

  it('一次性运行默认进静默窗；用户动作传 bypassStartupQuiet 时立刻跑（d）', async () => {
    const runs: string[] = []
    const gate = createStartupQuietWindow({})
    const runtime = createJobRuntime({ startupGate: gate })
    runtime.registerHandler('one-shot', async () => {
      runs.push('one-shot')
    })

    gate.arm()
    const deferred = runtime.enqueueDefinition(definition('job-pipeline', 'one-shot'))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(runs).toEqual([])

    await runtime.enqueueDefinition(definition('job-replay', 'one-shot'), { bypassStartupQuiet: true })
    expect(runs).toEqual(['one-shot'])

    await vi.advanceTimersByTimeAsync(9_000)
    await deferred
    expect(runs).toEqual(['one-shot', 'one-shot'])
  })

  it('定时触发在窗口内只留一次待跑：窗口一开不会同时跑 N 份', async () => {
    const runs: string[] = []
    const gate = createStartupQuietWindow({})
    const runtime = createJobRuntime({ startupGate: gate })
    runtime.registerHandler('collect', async () => {
      runs.push('collect')
    })
    setSchedule(runtime, {
      ...definition('job-interval', 'collect'),
      trigger: { kind: 'interval', intervalMs: 1_000, anchor: 'lastStart' }
    })

    gate.arm()
    await vi.advanceTimersByTimeAsync(9_000)
    // 9 次 tick 都落在窗口里：一次都不跑
    expect(runs).toEqual([])

    await vi.advanceTimersByTimeAsync(1_000)
    await flushUntil(() => runs.length > 0)
    runtime.stopAll()
    // 合并后最多两次：窗口内那次待跑 + 窗口结束那一刻正好到点的那一跳。
    // 关键是**不是 9 次**——不合并的话，9 次 tick 会在窗口一开同时跑 9 份。
    expect(runs.length).toBeLessThanOrEqual(2)
    expect(runs.every((entry) => entry === 'collect')).toBe(true)
  })

  it('首帧之前：定时触发的逾期补跑不跑，首帧到达后再等满静默窗（b，2026-12-13 补）', async () => {
    const runs: string[] = []
    const deferred: string[] = []
    const gate = createStartupQuietWindow({ onDeferred: (info) => deferred.push(info.jobId) })
    const runtime = createJobRuntime({ startupGate: gate })
    runtime.registerHandler('collect', async () => {
      runs.push('collect')
    })
    setSchedule(runtime, {
      ...definition('job-interval', 'collect'),
      trigger: { kind: 'interval', intervalMs: 1_000, anchor: 'lastStart' }
    })

    // 冷启动第 1 秒就到期（真机上是逾期补跑：24 路采集在首帧前 21 秒里全起来了）。
    await vi.advanceTimersByTimeAsync(1_000)
    expect(runs).toEqual([])

    // 首帧在第 5 秒到：窗口到第 15 秒，中途一次都不跑。
    await vi.advanceTimersByTimeAsync(4_000)
    gate.arm()
    expect(deferred).toContain('job-interval')
    await vi.advanceTimersByTimeAsync(9_999)
    expect(runs).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    await flushUntil(() => runs.length > 0)
    expect(runs[0]).toBe('collect')
    runtime.stopAll()
  })

  it('没有静默窗时后台作业照旧立刻跑（默认行为不变）', async () => {
    const runs: string[] = []
    const runtime = createJobRuntime()
    runtime.registerHandler('model-call', async () => {
      runs.push('model-call')
    })
    setSchedule(runtime, definition('job-model', 'model-call', { kind: 'startup' }))

    await runtime.enqueueStartup('job-model')
    expect(runs).toEqual(['model-call'])
  })
})

async function flushUntil(condition: () => boolean): Promise<void> {
  for (let round = 0; round < 50; round += 1) {
    if (condition()) return
    await vi.advanceTimersByTimeAsync(0)
  }
}

function setSchedule(runtime: ReturnType<typeof createJobRuntime>, definition: object): void {
  runtime.setSchedule({ ...definition, audience: 'user' } as never)
}

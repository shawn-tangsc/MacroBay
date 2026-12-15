import { describe, expect, it } from 'vitest'

import {
  MAIN_EVENT_LOOP_LAG_THRESHOLD_MS,
  MAIN_EVENT_LOOP_PROBE_INTERVAL_MS,
  createEventLoopLagProbe,
  eventLoopProbeEnabled
} from './mainEventLoopLag'

type Logged = Readonly<{ level: string; event: string; fields?: Record<string, unknown> }>

/** 可控时钟 + 可控调度：用例手动推进时间与触发 tick，不依赖真实 setTimeout。 */
function harness(): Readonly<{
  advance: (ms: number) => void
  fireDue: () => void
  logs: Logged[]
  probe: ReturnType<typeof createEventLoopLagProbe>
  scheduledDelays: number[]
  pending: number
}> {
  let clock = 1_000
  let next: { at: number; run: () => void } | null = null
  const logs: Logged[] = []
  const scheduledDelays: number[] = []
  const probe = createEventLoopLagProbe({
    log: (level, event, fields) => { logs.push({ level, event, ...(fields === undefined ? {} : { fields }) }) },
    now: () => clock,
    schedule: (run, delayMs) => {
      scheduledDelays.push(delayMs)
      next = { at: clock + delayMs, run }
      return { unref: () => undefined }
    },
    cancel: () => { next = null }
  })
  return {
    advance: (ms) => { clock += ms },
    fireDue: () => {
      const due = next
      if (due === null) return
      next = null
      // 时钟推进到「计划时刻 + 本用例想制造的迟滞」由调用方通过 advance 完成
      due.run()
    },
    logs,
    probe,
    scheduledDelays,
    get pending() { return next === null ? 0 : 1 }
  }
}

describe('main.event-loop-lag 探针', () => {
  it('默认开；MACROBAY_EVENT_LOOP_PROBE=0 才关', () => {
    expect(eventLoopProbeEnabled({})).toBe(true)
    expect(eventLoopProbeEnabled({ MACROBAY_EVENT_LOOP_PROBE: '1' })).toBe(true)
    expect(eventLoopProbeEnabled({ MACROBAY_EVENT_LOOP_PROBE: '0' })).toBe(false)
  })

  it('按 200ms 间隔排一次，且不叠任务（同一时刻只有一根定时器）', () => {
    const h = harness()
    h.probe.start()
    expect(h.scheduledDelays).toEqual([MAIN_EVENT_LOOP_PROBE_INTERVAL_MS])
    expect(h.pending).toBe(1)
    h.probe.stop()
  })

  it('迟滞超过 50ms 才写 main.event-loop-lag，且数值等于迟滞', () => {
    const h = harness()
    h.probe.start()
    // 计划在 +200ms 触发，实际晚了 120ms
    h.advance(MAIN_EVENT_LOOP_PROBE_INTERVAL_MS + 120)
    h.fireDue()
    expect(h.logs).toHaveLength(1)
    expect(h.logs[0]?.event).toBe('main.event-loop-lag')
    expect(h.logs[0]?.level).toBe('warn')
    expect(h.logs[0]?.fields).toEqual({ lagMs: 120 })
    h.probe.stop()
  })

  it('迟滞不超过 50ms 时一行都不打（正常时零噪音）', () => {
    const h = harness()
    h.probe.start()
    h.advance(MAIN_EVENT_LOOP_PROBE_INTERVAL_MS + MAIN_EVENT_LOOP_LAG_THRESHOLD_MS)
    h.fireDue()
    expect(h.logs).toHaveLength(0)
    h.probe.stop()
  })

  it('每次只量本周期迟滞，不累计（一次 120ms 之后回到准点就不再报）', () => {
    const h = harness()
    h.probe.start()
    h.advance(MAIN_EVENT_LOOP_PROBE_INTERVAL_MS + 120)
    h.fireDue()
    // 下一次准点触发
    h.advance(MAIN_EVENT_LOOP_PROBE_INTERVAL_MS)
    h.fireDue()
    expect(h.logs).toHaveLength(1)
    h.probe.stop()
  })

  it('stop 幂等且之后不再排定时器', () => {
    const h = harness()
    const stop = h.probe.start()
    stop()
    stop()
    expect(h.pending).toBe(0)
    const count = h.scheduledDelays.length
    h.advance(1_000)
    expect(h.scheduledDelays).toHaveLength(count)
  })
})

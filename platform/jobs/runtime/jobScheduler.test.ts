import { describe, expect, it, vi } from 'vitest'

import type { JobDefinition } from '../contracts/jobTypes'
import {
  MAX_TIMER_DELAY_MS,
  createJobScheduler,
  cronTimerDelayMs,
  nextCronSearchStartMs
} from './jobScheduler'
import { computeNextCronRunAt } from './jobCronSchedule'

describe('jobScheduler', () => {
  it('caps a far-future cron delay so the timer cannot fire at the wrong time', () => {
    const nowMs = Date.UTC(2026, 0, 1)
    // A yearly cron is 365 days out; the runtime would clamp that raw delay to 1 ms.
    expect(cronTimerDelayMs(Date.UTC(2027, 0, 1), nowMs)).toBe(MAX_TIMER_DELAY_MS)
    expect(MAX_TIMER_DELAY_MS).toBe(2_147_483_647)
    expect(cronTimerDelayMs(nowMs + 30_000, nowMs)).toBe(30_000)
    expect(cronTimerDelayMs(nowMs, nowMs)).toBe(0)
    expect(cronTimerDelayMs(nowMs - 1, nowMs)).toBe(0)
  })

  it('does not fire a cron whose next slot is months away', async () => {
    await withFakeTimers(async () => {
      vi.setSystemTime(new Date('2026-01-02T00:00:00.000Z'))
      const enqueue = vi.fn()
      const scheduler = createJobScheduler({ enqueue, isLocked: () => false })

      scheduler.setSchedule(createDefinition({ id: 'cron-yearly', trigger: { kind: 'cron', expression: '0 0 1 1 *' } }))
      await vi.advanceTimersByTimeAsync(24 * 60 * 60_000)

      expect(enqueue).not.toHaveBeenCalled()
    })
  })

  it('restarts the cron search at wake-up time so missed slots are not replayed', () => {
    const slotMs = Date.UTC(2026, 0, 1, 10, 5)
    expect(nextCronSearchStartMs(slotMs, slotMs)).toBe(slotMs + 60_000)
    expect(nextCronSearchStartMs(slotMs, slotMs + 30_000)).toBe(slotMs + 60_000)
    // Two days asleep: every slot in between is missed and must not be replayed.
    const wokeAtMs = slotMs + 2 * 24 * 60 * 60_000
    expect(nextCronSearchStartMs(slotMs, wokeAtMs)).toBe(wokeAtMs)
  })

  it('fails cron calculation fast for invalid timezone and start values', () => {
    expect(computeNextCronRunAt('0 9 * * *', 'Bad/Zone', Date.UTC(2026, 0, 1))).toBeNull()
    for (const startMs of [Number.NaN, Infinity, Number.MAX_SAFE_INTEGER, 8_640_000_000_000_001]) {
      expect(computeNextCronRunAt('0 9 * * *', 'UTC', startMs)).toBeNull()
    }
  })
  it('enqueues manual jobs immediately', async () => {
    const enqueue = vi.fn()
    const scheduler = createJobScheduler({ enqueue })

    const definition = createDefinition({ id: 'manual-1', trigger: { kind: 'manual' } })
    scheduler.setSchedule(definition)

    await scheduler.triggerManual('manual-1')
    expect(enqueue).toHaveBeenCalledWith(definition)
  })

  it('skips interval ticks while the concurrency key is locked', async () => {
    await withFakeTimers(async () => {
      const enqueue = vi.fn()
      const isLocked = vi.fn(() => true)
      const scheduler = createJobScheduler({ enqueue, isLocked })

      const definition = createDefinition({
        id: 'interval-1',
        trigger: { kind: 'interval', intervalMs: 1000, anchor: 'lastComplete' },
        concurrencyKey: 'lock-1'
      })
      scheduler.setSchedule(definition)

      vi.advanceTimersByTime(1000)
      expect(enqueue).not.toHaveBeenCalled()

    })
  })

  it('fires interval jobs after the configured delay for lastStart anchor', async () => {
    await withFakeTimers(async () => {
      const enqueue = vi.fn()
      const scheduler = createJobScheduler({ enqueue, isLocked: () => false })

      const definition = createDefinition({
        id: 'interval-2',
        trigger: { kind: 'interval', intervalMs: 2000, anchor: 'lastStart' }
      })
      scheduler.setSchedule(definition)

      vi.advanceTimersByTime(1999)
      expect(enqueue).not.toHaveBeenCalled()

      vi.advanceTimersByTime(1)
      expect(enqueue).toHaveBeenCalledWith(definition)

    })
  })

  it('schedules the next lastComplete interval after run completion', async () => {
    await withFakeTimers(async () => {
      const enqueue = vi.fn()
      const scheduler = createJobScheduler({ enqueue, isLocked: () => false })

      const definition = createDefinition({
        id: 'interval-last-complete',
        trigger: { kind: 'interval', intervalMs: 2000, anchor: 'lastComplete' }
      })
      scheduler.setSchedule(definition)
      scheduler.notifyRunCompleted('interval-last-complete')

      vi.advanceTimersByTime(1999)
      expect(enqueue).not.toHaveBeenCalled()

      vi.advanceTimersByTime(1)
      expect(enqueue).toHaveBeenCalledWith(definition)

    })
  })

  it('fires cron jobs at the next matching minute and reschedules the following match', async () => {
    await withFakeTimers(async () => {
      vi.setSystemTime(new Date('2026-01-01T10:10:30.000Z'))
      const enqueue = vi.fn()
      const scheduler = createJobScheduler({ enqueue, isLocked: () => false })

      const definition = createDefinition({
        id: 'cron-1',
        trigger: { kind: 'cron', expression: '15 * * * *' }
      })
      scheduler.setSchedule(definition)

      await vi.advanceTimersByTimeAsync(269_000)
      expect(enqueue).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1_000)
      expect(enqueue).toHaveBeenCalledTimes(1)
      expect(enqueue).toHaveBeenLastCalledWith(definition)

      await vi.advanceTimersByTimeAsync(3_599_000)
      expect(enqueue).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(1_000)
      expect(enqueue).toHaveBeenCalledTimes(2)
      expect(enqueue).toHaveBeenLastCalledWith(definition)

    })
  })

  it('fires cron jobs using the configured timezone instead of raw UTC fields', async () => {
    await withFakeTimers(async () => {
      vi.setSystemTime(new Date('2026-01-01T10:10:30.000Z'))
      const enqueue = vi.fn()
      const scheduler = createJobScheduler({ enqueue, isLocked: () => false })

      const definition = createDefinition({
        id: 'cron-timezone',
        trigger: { kind: 'cron', expression: '15 5 * * *', timezone: 'America/New_York' }
      })
      scheduler.setSchedule(definition)

      await vi.advanceTimersByTimeAsync(269_000)
      expect(enqueue).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1_000)
      expect(enqueue).toHaveBeenCalledTimes(1)
      expect(enqueue).toHaveBeenLastCalledWith(definition)

    })
  })

  it('skips locked cron slots and retries on the next matching minute', async () => {
    await withFakeTimers(async () => {
      vi.setSystemTime(new Date('2026-01-01T10:14:30.000Z'))
      const enqueue = vi.fn()
      let locked = true
      const scheduler = createJobScheduler({
        enqueue,
        isLocked: () => locked
      })

      const definition = createDefinition({
        id: 'cron-locked',
        trigger: { kind: 'cron', expression: '* * * * *' },
        concurrencyKey: 'lock-1'
      })
      scheduler.setSchedule(definition)

      await vi.advanceTimersByTimeAsync(30_000)
      expect(enqueue).not.toHaveBeenCalled()

      locked = false
      await vi.advanceTimersByTimeAsync(60_000)
      expect(enqueue).toHaveBeenCalledTimes(1)
      expect(enqueue).toHaveBeenLastCalledWith(definition)

    })
  })

  it('clears schedules when removed', async () => {
    await withFakeTimers(async () => {
      const enqueue = vi.fn()
      const scheduler = createJobScheduler({ enqueue, isLocked: () => false })

      const definition = createDefinition({
        id: 'interval-3',
        trigger: { kind: 'interval', intervalMs: 1000, anchor: 'lastStart' }
      })
      scheduler.setSchedule(definition)
      scheduler.removeSchedule('interval-3')

      vi.advanceTimersByTime(2000)
      expect(enqueue).not.toHaveBeenCalled()

    })
  })

  /**
   * `lastComplete` 的口径只有一条：**下一次 = 上次完成 + 间隔**（与设置页投影同一个公式）。
   *
   * 原来注册时按「此刻 + 间隔」重挂，于是重启比间隔更频繁的机器上，每次启动都把它往后推一整个
   * 间隔——历史里那条完成记录一直没被用上，这个作业永远轮不到。
   */
  it('re-arms a lastComplete interval from the persisted completion, not from the registration time', async () => {
    await withFakeTimers(async () => {
      vi.setSystemTime(new Date('2026-11-26T10:00:00.000Z'))
      const enqueue = vi.fn()
      const scheduler = createJobScheduler({
        enqueue,
        isLocked: () => false,
        hasActiveRun: () => false,
        lastCompletedAt: () => '2026-11-26T09:40:00.000Z'
      })

      const definition = createDefinition({
        id: 'interval-hourly',
        trigger: { kind: 'interval', intervalMs: 3_600_000, anchor: 'lastComplete' }
      })
      scheduler.setSchedule(definition)

      // 上次完成 09:40 + 1 小时 = 10:40。按「注册时刻 + 1 小时」会等到 11:00。
      vi.advanceTimersByTime(39 * 60_000)
      expect(enqueue).not.toHaveBeenCalled()

      vi.advanceTimersByTime(60_000)
      expect(enqueue).toHaveBeenCalledTimes(1)
      expect(enqueue).toHaveBeenCalledWith(definition)
    })
  })

  it('fires once immediately when the persisted completion is already older than one interval', async () => {
    await withFakeTimers(async () => {
      vi.setSystemTime(new Date('2026-11-26T10:00:00.000Z'))
      const enqueue = vi.fn()
      const scheduler = createJobScheduler({
        enqueue,
        isLocked: () => false,
        hasActiveRun: () => false,
        // 90 分钟前完成的：这一轮已经欠着了。
        lastCompletedAt: () => '2026-11-26T08:30:00.000Z'
      })

      scheduler.setSchedule(createDefinition({
        id: 'interval-overdue',
        trigger: { kind: 'interval', intervalMs: 3_600_000, anchor: 'lastComplete' }
      }))

      vi.advanceTimersByTime(1)
      // 补一次就够：欠多少轮都只补一轮，不把漏掉的每一轮重放（那是几百次并发采集）。
      expect(enqueue).toHaveBeenCalledTimes(1)
    })
  })

  it('waits a full interval when no completion was ever recorded', async () => {
    await withFakeTimers(async () => {
      vi.setSystemTime(new Date('2026-11-26T10:00:00.000Z'))
      const enqueue = vi.fn()
      const scheduler = createJobScheduler({
        enqueue,
        isLocked: () => false,
        hasActiveRun: () => false,
        lastCompletedAt: () => null
      })

      scheduler.setSchedule(createDefinition({
        id: 'interval-never-ran',
        trigger: { kind: 'interval', intervalMs: 3_600_000, anchor: 'lastComplete' }
      }))

      vi.advanceTimersByTime(3_599_999)
      expect(enqueue).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(enqueue).toHaveBeenCalledTimes(1)
    })
  })

  it('keeps a repeated setSchedule on the same deadline and leaves other definitions alone', async () => {
    await withFakeTimers(async () => {
      vi.setSystemTime(new Date('2026-11-26T10:00:00.000Z'))
      const enqueue = vi.fn()
      const completions: Record<string, string | null> = {
        'interval-a': '2026-11-26T09:40:00.000Z', // 10:40 到期
        'interval-b': '2026-11-26T09:55:00.000Z' // 10:55 到期
      }
      const scheduler = createJobScheduler({
        enqueue,
        isLocked: () => false,
        hasActiveRun: () => false,
        lastCompletedAt: (definitionId) => completions[definitionId] ?? null
      })

      const definitionA = createDefinition({
        id: 'interval-a',
        trigger: { kind: 'interval', intervalMs: 3_600_000, anchor: 'lastComplete' }
      })
      const definitionB = createDefinition({
        id: 'interval-b',
        trigger: { kind: 'interval', intervalMs: 3_600_000, anchor: 'lastComplete' }
      })

      scheduler.setSchedule(definitionA)
      scheduler.setSchedule(definitionB)
      // 开关切换会重复注册：同一条定义重挂不能把 A 自己或 B 的到期时刻往后推。
      scheduler.setSchedule(definitionA)

      vi.advanceTimersByTime(40 * 60_000)
      expect(enqueue.mock.calls.map(([definition]) => definition.id)).toEqual(['interval-a'])

      vi.advanceTimersByTime(15 * 60_000)
      expect(enqueue.mock.calls.map(([definition]) => definition.id)).toEqual(['interval-a', 'interval-b'])
    })
  })

  it('does not catch up while a run of the same definition is still active', async () => {
    await withFakeTimers(async () => {
      vi.setSystemTime(new Date('2026-11-26T10:00:00.000Z'))
      const enqueue = vi.fn()
      const scheduler = createJobScheduler({
        enqueue,
        isLocked: () => false,
        hasActiveRun: () => true,
        lastCompletedAt: () => '2026-11-26T08:30:00.000Z'
      })

      scheduler.setSchedule(createDefinition({
        id: 'interval-busy',
        trigger: { kind: 'interval', intervalMs: 3_600_000, anchor: 'lastComplete' }
      }))

      vi.advanceTimersByTime(1)
      // 在跑的那一轮结束时会 `notifyRunCompleted` 重挂；现在补一次就是同一间隔里的第二次运行。
      expect(enqueue).not.toHaveBeenCalled()
    })
  })
})

function createDefinition(overrides: Partial<JobDefinition>): JobDefinition {
  return {
    id: 'job-default',
    owner: 'capability',
    capabilityId: 'sample-product',
    handlerId: 'handler',
    title: 'Job',
    trigger: { kind: 'manual' },
    payload: {},
    ...overrides
  }
}

/**
 * 假计时器只在**这一段**里生效：`useRealTimers` 必须走 `finally`。
 *
 * 写在断言之后的还原是同一个病：一红就把假时间留给后面的用例，后面的红点就成了假证据。
 */
async function withFakeTimers<T>(run: () => Promise<T> | T): Promise<T> {
  vi.useFakeTimers()
  try {
    return await run()
  } finally {
    vi.useRealTimers()
  }
}

describe('jobScheduler lastComplete chain', () => {
  it('keeps the chain alive when the catch-up tick lands on a locked concurrency key', async () => {
    await withFakeTimers(async () => {
      vi.setSystemTime(new Date('2026-11-26T10:00:00.000Z'))
      const enqueue = vi.fn()
      let locked = true
      const scheduler = createJobScheduler({
        enqueue,
        isLocked: () => locked,
        hasActiveRun: () => false,
        lastCompletedAt: () => '2026-11-26T08:30:00.000Z'
      })

      scheduler.setSchedule(createDefinition({
        id: 'interval-locked',
        concurrencyKey: 'collector',
        trigger: { kind: 'interval', intervalMs: 3_600_000, anchor: 'lastComplete' }
      }))

      // 逾期的那一轮撞上锁：不跑，但这不等于「以后都不跑」。
      vi.advanceTimersByTime(1)
      expect(enqueue).not.toHaveBeenCalled()

      locked = false
      vi.advanceTimersByTime(3_600_000)
      expect(enqueue).toHaveBeenCalledTimes(1)
    })
  })
})

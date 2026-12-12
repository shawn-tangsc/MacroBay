import { describe, expect, it, vi } from 'vitest'

import type { JobRuntime } from '@platform/jobs'
import { MARKET_STATE_WEEKLY_JOB_ID, marketStateWeeklyDefinition, registerMarketStateWeeklyJob, marketStateWeeklyTriggerKey } from './marketStateWeeklyRegimeJob'

/**
 * 周档作业（用户 2026-12-13 拍板；方案 184 §1.1）。
 *
 * 四条要守的：cron `0 8 * * 1` + 读者时区；关闭时**移除定义**（不是 handler 早退）；
 * 运行**必须带 `moduleId: 'market-state'`**（不带会回落到产品侧作者、写不出正文）；
 * 触发键是 `market-state.weekly.<ISO 周>`，不是信号键。
 */
function fakeRuntime() {
  const schedules: unknown[] = []
  const removed: string[] = []
  const handlers = new Map<string, (payload: unknown, context: unknown) => Promise<void>>()
  const runtime = {
    registerHandler: (id: string, handler: (payload: unknown, context: unknown) => Promise<void>) => { handlers.set(id, handler) },
    setSchedule: (definition: unknown) => { schedules.push(definition) },
    removeSchedule: (id: string) => { removed.push(id) }
  } as unknown as JobRuntime
  return { runtime, schedules, removed, handlers }
}

describe('周档作业', () => {
  it('定义：周一 08:00 + 读者时区，一个定义一个 handler', () => {
    const definition = marketStateWeeklyDefinition({ timeZone: 'Asia/Shanghai' })
    expect(definition).toMatchObject({
      handlerId: MARKET_STATE_WEEKLY_JOB_ID,
      trigger: { kind: 'cron', expression: '0 8 * * 1', timezone: 'Asia/Shanghai' }
    })
  })

  it('启用时挂调度，关闭时移除——关掉就是没有定义', () => {
    const { runtime, schedules, removed } = fakeRuntime()
    const job = registerMarketStateWeeklyJob(runtime, { enqueue: () => undefined, timeZone: () => 'Asia/Shanghai' })
    job.apply(true)
    expect(schedules).toHaveLength(1)
    job.apply(false)
    expect(removed).toEqual(['market-intelligence.marketStateWeekly'])
  })

  it('运行必须带 moduleId: market-state（不带就跑成「没人写」）', async () => {
    const { runtime, handlers } = fakeRuntime()
    const requests: Array<Record<string, unknown>> = []
    registerMarketStateWeeklyJob(runtime, {
      enqueue: request => { requests.push(request as unknown as Record<string, unknown>) },
      timeZone: () => 'Asia/Shanghai',
      now: () => new Date('2026-12-14T00:00:00.000Z')
    })
    await handlers.get(MARKET_STATE_WEEKLY_JOB_ID)!(undefined, undefined)
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ moduleId: 'market-state', reasonCode: 'market-state-weekly', triggerKey: 'market-state.weekly.2026-W51' })
  })

  it('周键：同一周同一个键，跨周换一个', () => {
    expect(marketStateWeeklyTriggerKey(new Date('2026-12-14T00:00:00.000Z'))).toBe('market-state.weekly.2026-W51')
    expect(marketStateWeeklyTriggerKey(new Date('2026-12-15T00:00:00.000Z'))).toBe('market-state.weekly.2026-W51')
    expect(marketStateWeeklyTriggerKey(new Date('2026-12-22T00:00:00.000Z'))).toBe('market-state.weekly.2026-W52')
  })
})

import { describe, expect, it, vi } from 'vitest'

import type { EventGroup } from '../../../contracts/marketAnalysisContracts'
import { createWeeklyRegimeStarter } from './marketStateWeeklyRegimeTrigger'
import { MARKET_STATE_WEEKLY_JOB_ID, registerMarketStateWeeklyJob, marketStateWeeklyTriggerKey } from './marketStateWeeklyRegimeJob'
import type { JobRuntime } from '@platform/jobs'

/**
 * 周档端到端（用户 2026-12-13 拍板；方案 184 §1.1/§1.2）：作业 handler → `createWeeklyRegimeStarter`
 * 一跳走完「造组 → 造运行（带 `moduleId: 'market-state'`）」，同一触发键再有运行就 `not-due`。
 *
 * 这一条是**装配级**的：不喂判据、不 mock 内部函数，只假 repository 与入队函数（它们本身就是端口），
 * 证明生产链路真的从「作业跑了」走到「入队带对了身份」。
 */
function harness() {
  const groups: EventGroup[] = []
  const runs: Array<{ id: string; eventGroupId: string; triggerKey?: string; moduleId?: string }> = []
  const requests: Array<Record<string, unknown>> = []
  const starter = createWeeklyRegimeStarter({
    repository: {
      listEventGroups: () => groups,
      appendEventGroup: group => { groups.push(group) },
      listRuns: () => runs as never
    },
    requestGroupCorrection: () => async (eventGroupId, triggerKey, moduleId) => {
      requests.push({ eventGroupId, triggerKey, moduleId })
      runs.push({ id: `run-${runs.length + 1}`, eventGroupId, ...(triggerKey === undefined ? {} : { triggerKey }), ...(moduleId === undefined ? {} : { moduleId }) })
      return { eventGroupId, queued: true as const }
    },
    now: () => '2026-12-14T00:00:00.000Z'
  })
  const handlers = new Map<string, (payload: unknown, context: unknown) => Promise<void>>()
  const schedules: unknown[] = []
  const runtime = {
    registerHandler: (id: string, handler: (payload: unknown, context: unknown) => Promise<void>) => { handlers.set(id, handler) },
    setSchedule: (definition: unknown) => { schedules.push(definition) },
    removeSchedule: vi.fn()
  } as unknown as JobRuntime
  return { starter, groups, runs, requests, runtime, handlers, schedules }
}

describe('周档端到端：作业 → 造组 → 造运行（带 moduleId）', () => {
  it('一次周档：造本周的组、入队带 moduleId: market-state，且只跑一次', async () => {
    const { starter, groups, requests, runtime, handlers, schedules } = harness()
    const job = registerMarketStateWeeklyJob(runtime, {
      enqueue: async request => { await starter(request) },
      timeZone: () => 'Asia/Shanghai',
      now: () => new Date('2026-12-14T00:00:00.000Z')
    })
    job.apply(true)
    expect(schedules).toHaveLength(1)
    await handlers.get(MARKET_STATE_WEEKLY_JOB_ID)!(undefined, undefined)

    expect(groups).toHaveLength(1)
    expect(requests).toEqual([{ eventGroupId: expect.any(String), triggerKey: 'market-state.weekly.2026-W51', moduleId: 'market-state' }])

    // 同一周再跑一次：不再造组、不再入队（重启补跑与连点都不会多花一次调用）。
    await handlers.get(MARKET_STATE_WEEKLY_JOB_ID)!(undefined, undefined)
    expect(requests).toHaveLength(1)
  })

  it('关闭：移除定义（关掉＝没有定义，不是 handler 早退）', () => {
    const { runtime } = harness()
    const job = registerMarketStateWeeklyJob(runtime, { enqueue: () => undefined, timeZone: () => 'Asia/Shanghai' })
    job.apply(false)
    expect((runtime.removeSchedule as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]?.[0]).toBe('market-intelligence.marketStateWeekly')
  })

  it('触发键形态：market-state.weekly.<年>-W<周>', () => {
    expect(marketStateWeeklyTriggerKey(new Date('2026-12-14T00:00:00.000Z'))).toBe('market-state.weekly.2026-W51')
  })
})

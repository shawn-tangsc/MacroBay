import { describe, expect, it } from 'vitest'

import type { JobRuntime, ScheduledJobDefinition } from '@platform/jobs'

import { MARKET_STATE_WEEKLY_JOB_ID, marketStateWeeklyPolicy } from './marketStateWeeklyRegimeJob'
import {
  runMarketStateWeeklyCatchUp,
  startMarketStateWeeklyRegime,
  type MarketStateWeeklyRegimeLog
} from './marketStateWeeklyRegimeRuntime'

const SHANGHAI = 'Asia/Shanghai'
const NOW = new Date('2026-12-14T05:16:00.000Z') // 北京周一 13:16（真机重启那一刻）

function logs(): { entries: readonly { level: string; event: string; fields?: Readonly<Record<string, unknown>> }[]; log: MarketStateWeeklyRegimeLog } {
  const entries: { level: string; event: string; fields?: Readonly<Record<string, unknown>> }[] = []
  return { entries, log: (level, event, fields) => { entries.push({ level, event, ...(fields === undefined ? {} : { fields }) }) } }
}

describe('周档启动补跑编排（从 crossAsset.ts 迁入）', () => {
  it('本周已跑过：不排，留一行 skip', async () => {
    const { entries, log } = logs()
    const decision = await runMarketStateWeeklyCatchUp({
      now: NOW,
      timeZone: SHANGHAI,
      hasRunThisWeek: () => true,
      startWeeklyRegime: async () => 'queued',
      log
    })
    expect(decision).toEqual({ action: 'skip', reason: 'already-ran', triggerKey: 'market-state.weekly.2026-W51' })
    expect(entries).toEqual([{
      level: 'info', event: 'MI_MARKET_STATE_WEEKLY_CATCH_UP',
      fields: { action: 'skip', reason: 'already-ran', triggerKey: 'market-state.weekly.2026-W51' }
    }])
  })

  it('还没到本周一 08:00（读者时区）：不排', async () => {
    const decision = await runMarketStateWeeklyCatchUp({
      now: new Date('2026-12-14T12:00:00.000Z'),
      timeZone: 'America/New_York',
      hasRunThisWeek: () => false,
      startWeeklyRegime: async () => 'queued'
    })
    expect(decision.action).toBe('skip')
    if (decision.action === 'skip') expect(decision.reason).toBe('not-due')
  })

  it('已过点且本周没有运行：补跑一跳，键/moduleId/原因码与定时那一跳一致', async () => {
    const { entries, log } = logs()
    const requests: unknown[] = []
    const decision = await runMarketStateWeeklyCatchUp({
      now: NOW,
      timeZone: SHANGHAI,
      hasRunThisWeek: () => false,
      startWeeklyRegime: async request => { requests.push(request); return 'queued' },
      log
    })
    expect(requests).toEqual([{
      triggerKey: 'market-state.weekly.2026-W51',
      moduleId: 'market-state',
      reasonCode: 'market-state-weekly',
      requestedAt: NOW.toISOString()
    }])
    expect(decision).toEqual({
      action: 'enqueue', outcome: 'queued', triggerKey: 'market-state.weekly.2026-W51',
      weekDueAt: '2026-12-14T00:00:00.000Z'
    })
    expect(entries.at(-1)).toEqual({
      level: 'info', event: 'MI_MARKET_STATE_WEEKLY_CATCH_UP',
      fields: {
        action: 'enqueue', outcome: 'queued', triggerKey: 'market-state.weekly.2026-W51',
        weekDueAt: '2026-12-14T00:00:00.000Z', reason: 'startup-catch-up'
      }
    })
  })

  it('入队抛错只留 warn，不向装配根抛出', async () => {
    const { entries, log } = logs()
    const decision = await runMarketStateWeeklyCatchUp({
      now: NOW,
      timeZone: SHANGHAI,
      hasRunThisWeek: () => false,
      startWeeklyRegime: async () => { throw new Error('queue-down') },
      log
    })
    expect(decision).toEqual({ action: 'failed', error: 'queue-down' })
    expect(entries.at(-1)).toMatchObject({
      level: 'warn', event: 'MI_MARKET_STATE_WEEKLY_CATCH_UP',
      fields: { action: 'failed', error: 'queue-down' }
    })
  })

  it('时钟读不出来：不排，也不猜', async () => {
    const decision = await runMarketStateWeeklyCatchUp({
      now: new Date('not-a-time'),
      timeZone: SHANGHAI,
      hasRunThisWeek: () => false,
      startWeeklyRegime: async () => 'queued'
    })
    expect(decision).toEqual({ action: 'skip', reason: 'invalid-clock' })
  })

  it('装配：注册 handler 并按读者时区挂上排期，启动补跑按仓库运行记录去重', async () => {
    const handlers = new Map<string, unknown>()
    const schedules: ScheduledJobDefinition[] = []
    const jobRuntime = {
      registerHandler: (handlerId: string, handler: unknown) => { handlers.set(handlerId, handler) },
      setSchedule: (definition: ScheduledJobDefinition) => { schedules.push(definition) },
      removeSchedule: () => undefined
    } as unknown as JobRuntime
    const { entries, log } = logs()
    startMarketStateWeeklyRegime({
      jobRuntime,
      repository: {
        listEventGroups: () => [],
        appendEventGroup: () => undefined,
        listRuns: () => [{ triggerKey: 'market-state.weekly.2026-W51' }] as never
      },
      requestGroupCorrection: () => async () => ({ eventGroupId: 'g', queued: true as const }),
      readerTimeZone: () => SHANGHAI,
      now: () => NOW,
      log
    })
    expect(handlers.has(MARKET_STATE_WEEKLY_JOB_ID)).toBe(true)
    expect(schedules).toHaveLength(1)
    expect(schedules[0]).toMatchObject({
      id: marketStateWeeklyPolicy.definitionId,
      handlerId: marketStateWeeklyPolicy.jobId,
      owner: 'capability',
      capabilityId: 'market-watch',
      trigger: { kind: 'cron', expression: '0 8 * * 1', timezone: SHANGHAI }
    })
    // 启动补跑挂在微任务里（等平台登记分析仓之后才跑）：等它落完再断言日志。
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(entries).toContainEqual({
      level: 'info', event: 'MI_MARKET_STATE_WEEKLY_CATCH_UP',
      fields: { action: 'skip', reason: 'already-ran', triggerKey: 'market-state.weekly.2026-W51' }
    })
  })
})

import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'

import type { JobHandler } from '@platform/jobs'

import { createEnabledZeroXRouterFeeds } from '../intelligence/macro-calendar/enabledCalendarFeeds'
import { narwhalSourceEventIdForIdentity } from '../intelligence/macro-calendar/marketCalendarMetricIdentity'
import { wireZeroXRouterCalendarSchedule } from './zeroXRouterCalendarSchedule'

/**
 * 0xrouter 三路日历的两件接线（2026-11-16）：
 * ① 调度器**真的被装配**——「设置里打开了」必须等于「作业注册了」，禁用必须 `removeSchedule`；
 * ② 采集成功后把观测转成标准行——不转，作业跑起来界面也是空的。
 *
 * 真库现场就是这两处都断：profile 全开、观测表停在 11-12、代码里调度器没有生产调用点。
 */

const feeds = {
  economicData: 'macro-calendar-0xrouter-economic-data',
  financialEvents: 'macro-calendar-0xrouter-financial-events',
  centralBank: 'macro-calendar-0xrouter-central-bank-activities'
} as const

function fakeJobRuntime() {
  const handlers = new Map<string, () => Promise<void>>()
  const scheduled: string[] = []
  const removed: string[] = []
  const enqueued: string[] = []
  return {
    handlers, scheduled, removed, enqueued,
    runtime: {
      registerHandler: (id: string, handler: JobHandler) => {
        handlers.set(id, () => handler({}, {} as never))
      },
      setSchedule: (definition: { id: string }) => { if (!scheduled.includes(definition.id)) scheduled.push(definition.id) },
      removeSchedule: (id: string) => { removed.push(id); const at = scheduled.indexOf(id); if (at >= 0) scheduled.splice(at, 1) },
      // 作业行本身与本用例无关（只关心「排了没有」），平台类型要求整个 JobRunRecord，这里按未验证处理。
      enqueueDefinition: async (definition: { id: string }) => { enqueued.push(definition.id); return { id: definition.id } as never }
    }
  }
}

/** 观测表只还原回填用到的列（列名与真表一致）。 */
function openDatabase(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  database.exec(`create table mi_macro_calendar_market_event_observations (
    source_event_id text not null, provider_id text not null, market_fact_key text,
    display_name text not null, country_code text, indicator_id text, event_kind text not null,
    scheduled_date text not null, scheduled_at text not null,
    consensus_json text, provider_previous_json text, provider_actual_json text,
    importance text not null, measure_keys_json text, last_seen_at text)`)
  database.prepare(`insert into mi_macro_calendar_market_event_observations
    (source_event_id, provider_id, market_fact_key, display_name, country_code, event_kind, scheduled_date,
     scheduled_at, provider_actual_json, importance, measure_keys_json, last_seen_at)
    values (?, 'narwhal', ?, 'cpi yoy', 'USA', 'economic-indicator', '2026-10-15', '2026-10-15T12:30:00.000Z',
      ?, 'high', '["x"]', '2026-11-14T00:00:00.000Z')`)
    .run('event-cpi-2026-10',
      JSON.stringify(['narwhal', 'macro-calendar-narwhal-economic-data', 'zh',
        JSON.parse(narwhalSourceEventIdForIdentity({ countryCode: 'USA', metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-10' }))]),
      JSON.stringify({ displayValue: '3.7' }))
  return database
}

const standardRowCount = (database: DatabaseSync) =>
  Number((database.prepare("select count(*) n from sqlite_master where name = 'mi_calendar_events'").get() as { n: number }).n) === 0
    ? 0
    : Number((database.prepare('select count(*) n from mi_calendar_events').get() as { n: number }).n)

describe('0xrouter 三路日历调度接线', () => {
  it('启用几路就注册几个定义；关掉一路再对账，该定义从日程里消失且不再采集', async () => {
    const jobs = fakeJobRuntime()
    let enabledFeeds: string[] = [feeds.economicData, feeds.financialEvents]
    const refreshAutomatic = vi.fn(async () => ({ state: 'succeeded', items: [] }))
    const schedule = wireZeroXRouterCalendarSchedule({
      jobRuntime: jobs.runtime, database: new DatabaseSync(':memory:'), analysisDatabase: new DatabaseSync(':memory:'),
      refreshAutomatic, readReadiness: async () => ({ enabled: true, hasCredential: true }),
      readEnabledFeeds: () => enabledFeeds, startImmediately: false
    })
    await schedule.initialize()
    expect(jobs.scheduled.sort()).toEqual([
      'market-intelligence.refreshMarketCalendar.automatic.economic-data',
      'market-intelligence.refreshMarketCalendar.automatic.financial-events'
    ])
    /**
     * 启动那次刷新**不在 `initialize()` 里当场排**：它要等渲染层首帧 + 2.5 秒短延迟
     * （`zeroXRouterCalendarScheduler.deferFirstRefresh`，2026-12 的启动链改动）。
     * 这条判据由 `0xrouter-calendar/calendarSchedulerBootRegistration.test.ts` 用假计时器接管
     * ——它逐拍断言「首帧前一条都不排、首帧后每条各排一次」。这里不再重复一个比它弱的当场断言。
     */

    enabledFeeds = [feeds.economicData]
    await schedule.syncSchedule()
    expect(jobs.removed).toContain('market-intelligence.refreshMarketCalendar.automatic.financial-events')
    expect(jobs.scheduled).toEqual(['market-intelligence.refreshMarketCalendar.automatic.economic-data'])

    // 被禁掉那一路的 handler 就算被调用也不许采集。
    const financialHandler = [...jobs.handlers.entries()].find(([id]) => id.includes('financial-events'))?.[1]
    expect(financialHandler).toBeDefined()
    await financialHandler!()
    expect(refreshAutomatic).not.toHaveBeenCalled()

    // 仍启用的那一路照常采集。
    const economicHandler = [...jobs.handlers.entries()].find(([id]) => id.includes('economic-data'))?.[1]
    await economicHandler!()
    expect(refreshAutomatic).toHaveBeenCalledWith([feeds.economicData])
    schedule.dispose()
  })

  it('装配层喂的是 0xrouter 自己的启用读取器：档案里启用的三路都必须注册（接错读取器就不注册）', async () => {
    const jobs = fakeJobRuntime()
    // 真读取器 + 真档案形状：三路都启用，而它们**不在**通用自动采集名单里。
    const readEnabledFeeds = createEnabledZeroXRouterFeeds({
      listProfiles: async () => Object.values(feeds).map((sourceId) => ({ sourceId, enabled: true }))
    })
    const schedule = wireZeroXRouterCalendarSchedule({
      jobRuntime: jobs.runtime, database: new DatabaseSync(':memory:'), analysisDatabase: new DatabaseSync(':memory:'),
      refreshAutomatic: async () => ({ state: 'succeeded', items: [] }),
      readReadiness: async () => ({ enabled: true, hasCredential: true }),
      readEnabledFeeds, startImmediately: false
    })
    await schedule.initialize()
    expect(jobs.scheduled.sort()).toEqual([
      'market-intelligence.refreshMarketCalendar.automatic.central-bank-activities',
      'market-intelligence.refreshMarketCalendar.automatic.economic-data',
      'market-intelligence.refreshMarketCalendar.automatic.financial-events'
    ])
    schedule.dispose()
  })

  it('采集成功 → 把观测转成标准行；全都不成功就不转', async () => {
    const jobs = fakeJobRuntime()
    const database = openDatabase()
    let refreshState = 'succeeded'
    const refreshAutomatic = async () => refreshState === 'succeeded'
      ? { state: 'succeeded' as const, items: [{ state: 'succeeded', storedRows: 1 }] }
      : { state: 'unavailable' as const, failureCode: 'storage-unavailable', items: [{ state: 'unavailable' }] }

    const logs: { event: string; fields?: Record<string, unknown> }[] = []
    const analysisDatabase = new DatabaseSync(':memory:')
    const schedule = wireZeroXRouterCalendarSchedule({
      jobRuntime: jobs.runtime, database, analysisDatabase, refreshAutomatic,
      readReadiness: async () => ({ enabled: true, hasCredential: true }),
      readEnabledFeeds: () => [feeds.economicData],
      // 用例里观测行按 narwhal 的形状造（回填那侧已覆盖两种来源的解码）。
      observationProviderId: 'narwhal',
      log: (_level, event, fields) => { logs.push({ event, fields }) },
      // 待跑表按发布日收窄范围：注入时钟让「今天」等于这条观测的发布日。
      now: () => new Date('2026-10-15T13:00:00.000Z'),
      startImmediately: false
    })
    await schedule.initialize()
    const handler = [...jobs.handlers.entries()].find(([id]) => id.includes('economic-data'))![1]

    await handler()
    expect(standardRowCount(database)).toBe(1)
    // 发布落地 → 待跑表两行（CPI 年率是一级指标，发布即触发；+15 与 +60 分钟）。
    // 待跑表在**分析库**里，日历库里没有这张表（两边各建一张空表就是原来那个 bug）。
    const due = analysisDatabase.prepare(
      'select release_key, phase, due_at, status from mi_market_calendar_analysis_due order by due_at').all() as
      Array<{ release_key: string; phase: string; due_at: string; status: string }>
    expect(due.map((entry) => entry.phase)).toEqual(['initial', 'review'])
    expect(due[0]!.due_at).toBe('2026-10-15T12:45:00.000Z')
    expect(due[1]!.due_at).toBe('2026-10-15T13:30:00.000Z')
    expect(due.every((entry) => entry.status === 'pending')).toBe(true)
    expect(due[0]!.release_key.startsWith('event-cpi-2026-10|2026-10|')).toBe(true)
    expect(logs.map((entry) => entry.event)).toContain('macro-calendar.release-analysis-due')
    expect(logs.at(-1)?.event).toBe('macro-calendar.zero-xrouter-standard-rows')
    expect(logs.at(-1)?.fields?.releases).toBe(1)

    // 断网那一轮：调度器把失败判成作业失败（`last_error` 里要能读出原因），且不转、不写。
    refreshState = 'unavailable'
    await expect(handler()).rejects.toThrow(/did not complete/)
    expect(logs.filter((entry) => entry.event === 'macro-calendar.zero-xrouter-standard-rows')).toHaveLength(1)
    schedule.dispose()
  })

describe('没有新观测时不重写整张标准表（Chief 2026-11-29）', () => {
  it('连续三次 refresh 只在第一次转；观测更新后才再转一次', async () => {
    const jobs = fakeJobRuntime()
    const database = openDatabase()
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const schedule = wireZeroXRouterCalendarSchedule({
      jobRuntime: jobs.runtime, database, analysisDatabase: database,
      refreshAutomatic: async () => ({ state: 'succeeded', items: [{ state: 'succeeded', storedRows: 1 }] }) as never,
      readReadiness: async () => ({ enabled: true, hasCredential: true }),
      readEnabledFeeds: () => [feeds.economicData],
      observationProviderId: 'narwhal',
      log: (_level, event, fields) => { logs.push({ event, fields }) },
      startImmediately: false
    })
    await schedule.initialize()
    const handler = [...jobs.handlers.entries()].find(([id]) => id.includes('economic-data'))![1]

    await handler()
    await handler()
    await handler()
    const rewrites = logs.filter((entry) => entry.event === 'macro-calendar.zero-xrouter-standard-rows')
    const skips = logs.filter((entry) => entry.event === 'macro-calendar.zero-xrouter-standard-rows-skipped')
    // 第一次全量转一次，后两次水位线没变 → 不转。
    expect(rewrites).toHaveLength(1)
    expect(skips).toHaveLength(2)

    // 新观测（更新的 last_seen_at + 新值）→ 再转一次，而且只写这一条。
    database.prepare("update mi_macro_calendar_market_event_observations set last_seen_at = '2026-11-15T00:00:00.000Z', provider_actual_json = ?").run(JSON.stringify({ displayValue: '3.9' }))
    await handler()
    expect(logs.filter((entry) => entry.event === 'macro-calendar.zero-xrouter-standard-rows')).toHaveLength(2)
    expect(logs.at(-1)?.fields?.written).toBe(1)
    schedule.dispose()
  })
})
})

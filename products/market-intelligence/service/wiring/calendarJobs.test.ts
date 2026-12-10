import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'

import type { JobContext } from '@platform/jobs'

import { createMacroCalendarJobsWiring } from './calendarJobs'
import { ensureCalendarStandardTables } from '../intelligence/macro-calendar/marketCalendarStandardTable'
import { dualWriteMeasureRows } from '../intelligence/macro-calendar/marketCalendarStandardDualWrite'
import {
  createMacroCalendarReleaseTimeOverrideCache, createMacroCalendarReleaseTimeOverrideStore,
  type MacroCalendarReleaseTimeOverride
} from '../intelligence/macro-calendar/macroCalendarReleaseTimeOverrideStore'
import type { WebMetadataAnalyst } from '../intelligence/macro-calendar/marketCalendarWebMetadataTick'

/**
 * **装配那一步的判据**（Chief 2026-12-10）：注入点不为空 + 一条日期型事件真被派出去，覆盖层写上、
 * 渲染层读的那份内存视图跟着生效。
 *
 * 为什么要这一条：作业本体（`runWebMetadataTick`）另有 10 例，但「装配处没接」时整条不跑，
 * 而真机上「没接线」与「没查到」在页面上长得一样——所以装配本身要有一条用例。
 */
const metricKey = 'US.NONFARM.SA.CHANGE'
const dayMs = 24 * 60 * 60 * 1_000
const eventDate = new Date(Date.now() + 2 * dayMs).toISOString().slice(0, 10)
const eventKey = `US|${metricKey}|2026-11|${eventDate}`

function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  ensureCalendarStandardTables(db)
  dualWriteMeasureRows(db, { providerId: '0xrouter', parserVersion: 'v1',
    observedAt: new Date().toISOString(), rows: [{
      countryCode: 'US', metricKey, periodKey: '2026-11', scheduledDate: eventDate,
      sourceEventId: 'x-1', timePrecision: 'date' as const, status: 'scheduled' as const
    }] })
  return db
}

function overrideStorage() {
  let rows: MacroCalendarReleaseTimeOverride[] = []
  return {
    readAll: async () => rows,
    writeAll: async (next: MacroCalendarReleaseTimeOverride[]) => { rows = next }
  }
}

describe('日历后台作业装配：时间补齐', () => {
  it('接上取证口后：日期型事件被派出去 → 覆盖层写入 → 渲染层的内存视图立刻看到', async () => {
    const db = database()
    const store = createMacroCalendarReleaseTimeOverrideStore(overrideStorage())
    const cache = createMacroCalendarReleaseTimeOverrideCache(store)
    const analyst = vi.fn<WebMetadataAnalyst>(async (request) => Object.freeze({
      kind: 'found' as const, scheduledAt: `${request.eventDate}T19:00:00.000Z`,
      scheduledDate: request.eventDate, sourceUrl: 'https://www.bls.gov/schedule/empsit.htm',
      fetchedAt: new Date().toISOString(), snippet: 'scheduled to be released at 2:00 p.m. (ET)'
    }))

    const handlers = new Map<string, (payload: unknown, context: JobContext) => Promise<void>>()
    const wiring = createMacroCalendarJobsWiring({
      jobRuntime: {
        registerHandler: (handlerId: string, handler: (payload: unknown, context: JobContext) => Promise<void>) => {
          handlers.set(handlerId, handler)
        },
        setSchedule: () => undefined, removeSchedule: () => undefined,
        enqueueStartup: async () => ({ id: 'x' }), enqueueDefinition: async () => ({ id: 'x' }),
        getRun: () => undefined
      } as never,
      profiles: { list: async () => [{ providerId: 'macro-calendar-fed', enabled: true }] } as never,
      health: { collectAndUpdateHealth: async ({ descriptorId }: { descriptorId: string }) => ({
        providerId: 'macro-calendar-fed', descriptorId, state: 'updated', healthStatus: 'healthy',
        consecutiveFailures: 0
      }) } as never,
      database: db,
      readActual: async () => undefined,
      webMetadataAnalyst: analyst,
      releaseTimeOverrides: store,
      releaseTimeOverrideCache: cache
    })
    expect(wiring).toBeDefined()

    const handler = handlers.get('market-intelligence.refreshMacroCalendar')
    expect(handler).toBeTypeOf('function')
    await handler!({}, { jobRunId: 'run-1', signal: new AbortController().signal } as JobContext)

    // ① 派出去的那一条：入参只有三个字段（不带历史、不带别的结果）。
    expect(analyst).toHaveBeenCalledTimes(1)
    expect(Object.keys(analyst.mock.calls[0]![0]).sort()).toEqual(['eventDate', 'eventKey', 'metricKey'])

    // ② 覆盖层写上，来源标 web-backfill 并带域名。
    await expect(store.get(eventKey)).resolves.toMatchObject({
      eventKey, scheduledAt: `${eventDate}T19:00:00.000Z`, scheduledDate: eventDate,
      source: 'web-backfill', domain: 'www.bls.gov'
    })

    // ③ 渲染层读的那份内存视图同步生效（不 apply 的话就是「存上了、界面上看不到」）。
    expect(cache.get(eventKey)).toMatchObject({ scheduledAt: `${eventDate}T19:00:00.000Z`, source: 'web-backfill' })
    db.close()
  })

  it('没接取证口时整条不跑：不会把这一条记成「查不到」', async () => {
    const db = database()
    const handlers = new Map<string, (payload: unknown, context: JobContext) => Promise<void>>()
    createMacroCalendarJobsWiring({
      jobRuntime: {
        registerHandler: (handlerId: string, handler: (payload: unknown, context: JobContext) => Promise<void>) => {
          handlers.set(handlerId, handler)
        },
        setSchedule: () => undefined, removeSchedule: () => undefined,
        enqueueStartup: async () => ({ id: 'x' }), enqueueDefinition: async () => ({ id: 'x' }),
        getRun: () => undefined
      } as never,
      profiles: { list: async () => [{ providerId: 'macro-calendar-fed', enabled: true }] } as never,
      health: { collectAndUpdateHealth: async ({ descriptorId }: { descriptorId: string }) => ({
        providerId: 'macro-calendar-fed', descriptorId, state: 'updated', healthStatus: 'healthy',
        consecutiveFailures: 0
      }) } as never,
      database: db,
      readActual: async () => undefined
    })
    await handlers.get('market-intelligence.refreshMacroCalendar')!({},
      { jobRunId: 'run-2', signal: new AbortController().signal } as JobContext)
    // 队列表连建都没建：没接线时整条不跑，不是「试过、没查到」。
    const table = db.prepare("select name from sqlite_master where type = 'table' and name = 'mi_calendar_web_metadata'").get()
    expect(table).toBeUndefined()
    db.close()
  })
})

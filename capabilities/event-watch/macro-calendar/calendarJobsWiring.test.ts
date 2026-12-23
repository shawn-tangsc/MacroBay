import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'

import type { JobContext } from '@platform/jobs'

import { createMacroCalendarJobsWiring } from './calendarJobsWiring'
import { ensureCalendarStandardTables } from '@capabilities/event-watch'
import { dualWriteMeasureRows } from '@capabilities/event-watch'
import {
  createMacroCalendarReleaseTimeOverrideCache, createMacroCalendarReleaseTimeOverrideStore,
  type MacroCalendarReleaseTimeOverride
} from '@capabilities/event-watch'
import type { WebMetadataAnalyst } from '@capabilities/event-watch'
import { macroCalendarScheduleJobPolicy } from '@capabilities/event-watch'
import { createOxDivisionMemberStore } from '@capabilities/event-watch'
import { calendarEventKeyOfIdentity } from '@capabilities/event-watch'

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
/** 页面（月格/当日列表/详情）查覆盖层的键：身份四段派生，与手填那条写入口同一个。 */
const readerEventKey = calendarEventKeyOfIdentity({
  countryCode: 'US', metricKey, periodKey: '2026-11', firstScheduledDate: eventDate
})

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

/**
 * 小弟实体**由装配根交一份进来**（生产上是 `bootstrap` 那个实例）。这一层不许自己按数据目录再建：
 * 那既要求 Electron 的 `app`（用例里没有），又会让同一文件有两个缓存互相盖掉。
 */
function memberStore() {
  let rows: never[] = []
  return createOxDivisionMemberStore({
    readAll: async () => rows,
    writeAll: async (next) => { rows = [...next] as never[] }
  })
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

    const members = memberStore()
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
      divisionMembers: members,
      releaseTimeOverrides: store,
      releaseTimeOverrideCache: cache
    })
    expect(wiring).toBeDefined()

    // 取证两拍已从采集作业抽到独立作业（10 分钟节拍）：这里要调的是**证据拍**那个 handler，
    // 采集 handler 已经不再跑它们了（抽出来后本用例没跟上，红过一阵）。
    const handler = handlers.get(macroCalendarScheduleJobPolicy.webEvidenceHandlerId)
    expect(handler).toBeTypeOf('function')
    await handler!({}, { jobRunId: 'run-1', signal: new AbortController().signal } as JobContext)

    // ① 派出去的那一条：入参只有三个字段（不带历史、不带别的结果）。
    expect(analyst).toHaveBeenCalledTimes(1)
    expect(Object.keys(analyst.mock.calls[0]![0]).sort()).toEqual(['eventDate', 'eventKey', 'metricKey'])

    // ② 覆盖层写上，来源标 web-backfill 并带域名。
    await expect(store.get(readerEventKey)).resolves.toMatchObject({
      eventKey: readerEventKey, scheduledAt: `${eventDate}T19:00:00.000Z`, scheduledDate: eventDate,
      source: 'web-backfill', domain: 'www.bls.gov'
    })

    // ③ 渲染层读的那份内存视图同步生效（不 apply 的话就是「存上了、界面上看不到」）。
    expect(cache.get(readerEventKey)).toMatchObject({ scheduledAt: `${eventDate}T19:00:00.000Z`, source: 'web-backfill' })
    /**
     * ④ 用的是**装配根交进来的那个丑牛事业部名单**：这一拍派出去了，取证那只小弟就留下痕迹。
     *
     * 断言形状随小弟模型改过（用户 2026-12-11/13：小弟按角色固定、一只可以同时在干几条）：
     * 名单里不再是一条「任务行」，而是两个角色（取证 / 校验），痕迹看 `attempts`（领活即 +1）
     * 与 `lastActionAt`。判据仍是「装配处不给就一个都没有」——所以先断言名单非空，再看取证那只。
     */
    const listed = await members.list()
    expect(listed.length, '装配根没把丑牛事业部名单交进来').toBeGreaterThan(0)
    const fetcher = listed.find((member) => member.memberId.includes('fetcher'))
    expect(fetcher, '取证那只小弟不在名单里').toBeDefined()
    expect(fetcher!.attempts).toBeGreaterThanOrEqual(1)
    expect(fetcher!.lastActionAt).toBeDefined()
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
    await handlers.get(macroCalendarScheduleJobPolicy.webEvidenceHandlerId)!({},
      { jobRunId: 'run-2', signal: new AbortController().signal } as JobContext)
    // 队列表连建都没建：没接线时整条不跑，不是「试过、没查到」。
    const table = db.prepare("select name from sqlite_master where type = 'table' and name = 'mi_calendar_web_metadata'").get()
    expect(table).toBeUndefined()
    db.close()
  })

  it('采集作业写点的 zsh 流水把 macro-calendar-* 映射为 zodiac-ox', async () => {
    resetHallStreamForTests()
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
    const handler = handlers.get(macroCalendarScheduleJobPolicy.handlerId)
    expect(handler).toBeTypeOf('function')
    await handler!({}, { jobRunId: 'run-key', signal: new AbortController().signal } as JobContext)
    const lines = readHallLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ actorKey: 'zodiac-ox', routine: true })
    expect(lines[0]?.text).toContain('丑牛')
    resetHallStreamForTests()
    db.close()
  })

})

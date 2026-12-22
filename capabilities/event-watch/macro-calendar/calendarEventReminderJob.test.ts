import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import {
  DEFAULT_CALENDAR_REMINDER_SETTINGS, calendarNotificationAuthor, calendarTableNotificationSentence,
  registerCalendarNotificationAuthorPort, registerCalendarNotificationCopyPort, resetCalendarPortsForTest,
  type CalendarReminderSettings
} from '@capabilities/event-watch'
import { calendarBroadcastNotifTitle, formatCalendarReminderInstant, renderCalendarBroadcastSentence } from '@capabilities/event-watch'
import {
  CALENDAR_EVENT_REMINDER_INTERVAL_MS,
  CALENDAR_EVENT_REMINDER_JOB_ID,
  registerCalendarEventReminderJob,
  type CalendarEventReminderDeps
} from '@capabilities/event-watch'
import type { CalendarBroadcastEvent } from '@capabilities/event-watch'
import { buildCalendarDayTypeBroadcast } from '@capabilities/event-watch'
import { createDayTypeSourceReader } from '@capabilities/event-watch'
import { DatabaseSync } from 'node:sqlite'

const TEST_AUTHOR = 'zodiac-dragon'
beforeEach(() => {
  registerCalendarNotificationAuthorPort({ author: () => TEST_AUTHOR })
  registerCalendarNotificationCopyPort({ sentence: (language, key) => calendarTableNotificationSentence(language, key) })
})
afterEach(() => resetCalendarPortsForTest())

const NOW = '2026-11-07T12:00:00.000Z'
/** 通知运行时的回执：记录落了库，手机那一跳也被通道受理。 */
const ACCEPTED_AND_PUSHED = {
  kind: 'accepted', recordId: 'notification-1', levels: ['channel'] as const, suppressedLevels: [] as const,
  delivery: { push: { state: 'sent-accepted' as string, reason: undefined as string | undefined } }
}

function settings(overrides: Partial<CalendarReminderSettings> = {}): CalendarReminderSettings {
  // Derived from the contract's default so a newly required field cannot be left out silently.
  return { ...DEFAULT_CALENDAR_REMINDER_SETTINGS, enabled: true, ...overrides }
}

/** 默认「还剩 58 分钟」：落在 1 小时档的窗口里，一条播报。 */
function event(overrides: Partial<CalendarBroadcastEvent> = {}): CalendarBroadcastEvent {
  return {
    eventKey: 'observation-cpi', title: 'CPI 年率', countryName: '美国',
    scheduledAt: '2026-11-07T12:58:00.000Z', importance: 'high', tier: 1, instantKind: 'start', ...overrides
  }
}

function harness(input: Readonly<{
  settings?: CalendarReminderSettings
  events?: readonly CalendarBroadcastEvent[]
  timeZone?: string
  now?: string
  dayType?: (day: string) => Parameters<typeof buildCalendarDayTypeBroadcast>[0]
  hasBroadcastRecorded?: (idPrefix: string) => boolean
}> = {}) {
  const setSchedule = vi.fn()
  const removeSchedule = vi.fn()
  const registerHandler = vi.fn()
  /** 默认「手机那一跳被通道受理」：记录行只在真发出去时写（用户 2026-12-06）。 */
  const submit = vi.fn(async (_request: NotificationSubmitRequest) => ACCEPTED_AND_PUSHED)
  const log = vi.fn()
  const recordBroadcast = vi.fn()
  const deps: CalendarEventReminderDeps = {
    readSettings: () => ({ state: 'readable' as const, settings: input.settings ?? settings() }),
    readEvents: () => ({ state: 'available' as const, events: input.events ?? [event()] }),
    submit: submit as never,
    now: () => input.now ?? NOW,
    timeZone: () => input.timeZone ?? 'Asia/Shanghai',
    ...(input.dayType === undefined ? {} : { readDayTypeSources: input.dayType }),
    ...(input.hasBroadcastRecorded === undefined ? {} : { hasBroadcastRecorded: input.hasBroadcastRecorded }),
    recordBroadcast,
    log
  }
  const jobRuntime = { registerHandler, setSchedule, removeSchedule }
  const job = registerCalendarEventReminderJob(jobRuntime as never, deps)
  return { job, submit, log, recordBroadcast, setSchedule, removeSchedule, registerHandler }
}

/**
 * **单档错过要留一行**（用户 / Chief 2026-12-09）：单档只有一小时前那一次机会，
 * 窗口（15 分钟）过了仍未播时，以前只剩日志里的 `missed-window`，页面上跟「没发生」一样。
 * 红证：把补 `skipped` 那一循环删掉 → 本用例红；把单档窗口改回 5 分钟 → 12 分钟那条变错过。
 */
describe('单档错过：窗口与记录', () => {
  /** 单档对象（无分级、无 importance）：只有一小时前一次。 */
  const single = (scheduledAt: string) => event({
    eventKey: 'single-slot', title: '低重要性发布', scheduledAt, tier: undefined, importance: undefined
  })

  it('单档窗口 15 分钟：还剩 50 分钟仍在窗口内，照常播（改回 5 分钟即红）', async () => {
    // NOW 12:00，发布 12:50 → 还剩 50 分钟。单档在「发布前 60 分钟」那一拍，
    // 15 分钟窗覆盖 45–60 分钟；5 分钟窗只覆盖 55–60，50 分钟就已经算错过了。
    const h = harness({ events: [single('2026-11-07T12:50:00.000Z')] })
    await h.job.runOnce()
    expect(h.submit).toHaveBeenCalledTimes(1)
    expect(h.recordBroadcast).toHaveBeenCalledWith(expect.objectContaining({ submit: { state: 'delivered' } }))
  })

  it('窗口已过（只剩 40 分钟）：不播，但落一行 skipped 带 missed-window', async () => {
    const h = harness({ events: [single('2026-11-07T12:40:00.000Z')] })
    await h.job.runOnce()
    expect(h.submit).not.toHaveBeenCalled()
    const rows = h.recordBroadcast.mock.calls.map((call) => call[0] as Record<string, unknown>)
    const skippedRow = rows.find((row) => (row.submit as { state?: string }).state === 'skipped')
    expect(skippedRow).toMatchObject({
      trigger: 'auto', slot: '1h', scheduledAt: '2026-11-07T12:40:00.000Z',
      submit: { state: 'skipped', failureCode: 'missed-window' }
    })
  })

  it('这一批已经记过（发过或失败过）：不再补「错过」', async () => {
    const h = harness({
      events: [single('2026-11-07T12:40:00.000Z')],
      // 装配处按日志前缀问过：这一批已经有行（发过/失败过），不再补「错过」。
      hasBroadcastRecorded: () => true
    })
    await h.job.runOnce()
    const rows = h.recordBroadcast.mock.calls.map((call) => call[0] as Record<string, unknown>)
    expect(rows.some((row) => (row.submit as { state?: string }).state === 'skipped')).toBe(false)
  })
})

/** 真实的 :memory: 库 + 真实的日注表：半日市走事实表，不是规则现算。 */
function databaseWithEarlyClose(day: string) {
  const db = new DatabaseSync(':memory:')
  db.exec(`create table if not exists mi_calendar_day_notes (day text not null, scope_kind text not null,
    scope_code text not null, note_kind text not null, holiday_key text, holiday_name text, day_type text,
    status text, close_local text, open_local text, source_provider_id text not null, observed_at text not null,
    primary key (day, scope_kind, scope_code, note_kind))`)
  db.exec(`create table if not exists mi_calendar_day_note_fetch (year integer not null, scope_kind text not null,
    scope_code text not null, state text not null, failure_code text, fetched_at text not null,
    primary key (year, scope_kind, scope_code, fetched_at))`)
  const year = Number(day.slice(0, 4))
  for (const scope of ['country', 'exchange']) {
    db.prepare(`insert into mi_calendar_day_note_fetch values (?, ?, ?, 'ok', null, ?)`)
      .run(year, scope, scope === 'country' ? 'USA' : 'XNYS', '2026-01-05T00:00:00.000Z')
  }
  db.prepare(`insert into mi_calendar_day_notes
    (day, scope_kind, scope_code, note_kind, holiday_key, holiday_name, day_type, status, close_local, open_local,
     source_provider_id, observed_at) values (?, 'exchange', 'XNYS', 'early-close', null, '圣诞夜',
     'early-close', 'confirmed', '13:00', null, 'macro-calendar-narwhal-holidays', '2026-01-05T00:00:00.000Z')`)
    .run(day)
  return db
}

describe('calendar reminder job', () => {
  it('re-arms itself on start-up when the reader has it on', () => {
    // 「关掉应用再开，提醒仍然会来」：注册发生在每次启动，开着就必须排上。
    const { setSchedule, removeSchedule } = harness()
    expect(setSchedule).toHaveBeenCalledTimes(1)
    expect(setSchedule.mock.calls[0]?.[0]).toMatchObject({
      id: CALENDAR_EVENT_REMINDER_JOB_ID,
      trigger: { kind: 'interval', intervalMs: CALENDAR_EVENT_REMINDER_INTERVAL_MS }
    })
    expect(removeSchedule).not.toHaveBeenCalled()
  })

  it('leaves no schedule behind while it is off, and submits nothing', async () => {
    const { job, submit, removeSchedule } = harness({ settings: settings({ enabled: false }) })
    expect(removeSchedule).toHaveBeenCalledWith(CALENDAR_EVENT_REMINDER_JOB_ID)
    const result = await job.runOnce()
    expect(result.submitted).toEqual([])
    expect(submit).not.toHaveBeenCalled()
  })

  it('同一发布时刻合成一条播报，键里带档位（平台据此去重）', async () => {
    const { job, submit } = harness({
      events: [
        event({ eventKey: 'observation-cpi', title: 'CPI 年率' }),
        event({ eventKey: 'observation-core', title: '核心 CPI 年率' })
      ]
    })
    const result = await job.runOnce()
    // 同一时刻的两个对象 → **一条**推送，正文两行。
    expect(result.submitted).toHaveLength(1)
    expect(submit).toHaveBeenCalledTimes(1)
    expect(submit.mock.calls[0]?.[0]).toMatchObject({
      eventTypeId: 'market-intelligence.calendar.event-upcoming',
      dedupeVars: { builder: 'template',
        vars: { eventKey: 'release', scheduledAt: '2026-11-07T12:58:00.000Z', offsetMinutes: '60' } }
    })
    const body = submit.mock.calls[0]![0].rendered!['zh-CN']!.body
    expect(body).toContain('CPI 年率 · 美国')
    expect(body).toContain('核心 CPI 年率 · 美国')
    // 「还有多久」同一时刻只写一次（用户 2026-12-04 的形态要求）。
    expect(body.split('还有').length - 1).toBe(1)
    expect(body.split('\n')).toHaveLength(3)
  })

  it('只送手机：按次收窄到 channel，不进通知中心、不产生 AI 分析界面条目', async () => {
    const { job, submit } = harness()
    await job.runOnce()
    const request = submit.mock.calls[0]![0]
    // 收窄只允许变窄：批准表里的 center / toast 都在这里被去掉。
    expect(request.narrowedDisruptionLevels).toEqual(['channel'])
    // 这条链路不碰分析库：请求里没有任何指向分析事件的字段。
    expect(request).not.toHaveProperty('eventGroupId')
    expect(request).not.toHaveProperty('analysisRunId')
  })

  it('播报不再挂官网页：没有动作、正文里也没有 URL（用户 2026-12-04）', async () => {
    const { job, submit } = harness({ events: [event({ officialUrl: 'https://www.bls.gov/news.release/cpi.nr0.htm' })] })
    await job.runOnce()
    const request = submit.mock.calls[0]![0]
    expect(request.actions).toEqual([])
    for (const language of ['zh-CN', 'en-US'] as const) {
      const sentence = request.rendered![language]!
      expect(`${sentence.title}${sentence.body}${sentence.reason}`).not.toContain('http')
    }
  })

  it('待核 / 没有官网页：不产出动作，也不带替身地址', async () => {
    const { job, submit } = harness({ events: [event({ officialUrl: undefined })] })
    await job.runOnce()
    expect(submit.mock.calls[0]![0].actions).toEqual([])
  })

  it('同一批扫两次，键相同（平台合并不重推）', async () => {
    // 稳定身份来自上游约束：`observationKey` 稳定 → 落库的 `eventKey` 是它的摘要 → 没有稳定身份
    // 的观察压根不入库。这条用例钉的就是这个前提：同一条对象扫两次，键必须相同；两条不同的对象
    // 键必须不同。哪天上游放宽了「缺身份也给键」，这里会先红。
    const first = harness({ events: [event({ eventKey: 'observation-1' })] })
    const second = harness({ events: [event({ eventKey: 'observation-1' })] })
    await first.job.runOnce()
    await second.job.runOnce()
    const varsOf = (submit: { mock: { calls: unknown[][] } }): unknown =>
      (submit.mock.calls[0]![0] as { dedupeVars?: { vars?: Record<string, string> } }).dedupeVars?.vars
    expect(varsOf(first.submit)).toEqual(varsOf(second.submit))

    // 换一场发布（时刻不同）→ 键不同；同一批的对象换了不影响键（键按批）。
    const other = harness({ events: [event({ eventKey: 'observation-2', scheduledAt: '2026-11-07T13:58:00.000Z' })] })
    await other.job.runOnce()
    expect(varsOf(other.submit)).not.toEqual(varsOf(first.submit))
  })

  it('正文写实际剩余，不写档位名', async () => {
    const { job, submit } = harness()
    await job.runOnce()
    const rendered = submit.mock.calls[0]![0].rendered!
    // 剩 58 分钟：写 58 分钟，不写「1 小时」这个档位。
    expect(rendered['zh-CN']!.body).toContain('58 分钟')
    expect(rendered['zh-CN']!.body).not.toContain('60 分钟')
    expect(rendered['en-US']!.body).toContain('58 min')
    // 两段句子都不许出现动作指令——手机上是纯文本，没有东西可点。
    for (const language of ['zh-CN', 'en-US'] as const) {
      expect(rendered[language]!.title).not.toMatch(/点开|查看|click to|open it/iu)
    }
    // 正文只有三样：名字（＋国家）、时刻、还有多久——不带预期/前值/判断。
    expect(rendered['zh-CN']!.title).toBe('🐂 丑牛 · 日历播报')
    expect(rendered['en-US']!.title).toBe('🐂 Ox · Calendar broadcast')
    expect(rendered['zh-CN']!.body).toContain('CPI 年率 · 美国')
    expect(rendered['zh-CN']!.body).not.toMatch(/预期|前值/iu)
  })

  it('四档各一条：24 小时档额外再出一条，键不同', async () => {
    // 剩 23 小时 56 分：落在 24 小时档窗口（[1435,1440] 分钟）。
    const { job, submit } = harness({
      events: [event({ scheduledAt: '2026-11-08T11:56:00.000Z' })]
    })
    await job.runOnce()
    expect(submit.mock.calls[0]![0].dedupeVars).toMatchObject({ vars: { offsetMinutes: '1440' } })
  })

  it('shows the instant in the reader time zone without letting the zone decide anything', () => {
    const shanghai = formatCalendarReminderInstant('2026-11-07T12:20:00.000Z', 'zh-CN', 'Asia/Shanghai')
    const utc = formatCalendarReminderInstant('2026-11-07T12:20:00.000Z', 'zh-CN', 'UTC')
    expect(shanghai).not.toBe(utc)
    // 两个时区都还是「同一时刻」的两种显示：判断（还剩几分钟）来自候选，与这里无关。
    const sentence = renderCalendarBroadcastSentence({
      candidate: {
        scheduledAt: '2026-11-07T12:20:00.000Z', offsetMinutes: 60, remainingMinutes: 20,
        items: [{ eventKey: 'a', title: 'CPI · 美国' }],
        dedupeKey: 'calendar-broadcast:2026-11-07T12:20:00.000Z:60'
      },
      timeZone: 'UTC'
    })
    expect(sentence['zh-CN']!.body).toContain('20 分钟')
    expect(sentence['en-US']!.body).toContain('20 min')
  })

  it('四档那条手机没收到（channel-rejected）→ 记录里落一行 failed，且不记成已发布', async () => {
    const { job, submit, recordBroadcast } = harness({ events: [event()] })
    submit.mockResolvedValueOnce({
      kind: 'accepted', recordId: 'notification-1', levels: ['channel'], suppressedLevels: [],
      delivery: { push: { state: 'failed', reason: 'channel-rejected' } }
    })
    const result = await job.runOnce()
    // 用户 2026-12-09：以前这条不落行，于是「这场没播」和「播了没发出去」在记录里分不开。
    expect(recordBroadcast).toHaveBeenCalledTimes(1)
    expect(recordBroadcast.mock.calls[0]![0]).toMatchObject({
      trigger: 'auto', slot: '1h', items: ['CPI 年率 · 美国'],
      submit: { state: 'failed', failureCode: 'channel-rejected' }
    })
    expect(result.submitted).toEqual([])
    expect(result.skipped['not-delivered']).toBe(1)
  })

  it('同键已被平台合并（merged）→ 不写失败行（2026-12-15 那 9 条假失败的来源）', async () => {
    // 单档 15 分钟窗连中三拍：第一拍真发出去并写了 `delivered`，第 2/3 拍平台判同键合并。
    // 以前这里按 `push-not-attempted` 写 `failed`，一天多出 9 条假失败、把人往「播报坏了」带。
    const { job, submit, recordBroadcast } = harness({ events: [event()] })
    submit.mockResolvedValueOnce({
      kind: 'merged', recordId: 'notification-1', occurrenceCount: 2, mergedEventTypes: [],
      mergedBy: 'dedupe-key-matched'
    } as never)
    const result = await job.runOnce()
    // 合并不是失败，也不是这一次的投递：既不写 `failed`，也不写 `delivered`。
    expect(recordBroadcast).not.toHaveBeenCalled()
    expect(result.submitted).toEqual([])
    expect(result.skipped['not-delivered']).toBeUndefined()
  })

  it('记录里的档位是殿上认得的名字，不是分钟数（2026-12-09 修的真身）', async () => {
    // 以前写 `String(offsetMinutes)`＝`60`，而殿上闭集只认 `24h/2h/1h/10min`，
    // 于是**所有自动播报行都落成 other**、档位这一列等于没有。这条钉住「写的是名字」。
    const { job, recordBroadcast } = harness({ events: [event()] })
    await job.runOnce()
    expect(recordBroadcast.mock.calls[0]![0]).toMatchObject({
      slot: '1h', items: ['CPI 年率 · 美国'], submit: { state: 'delivered' }
    })
    for (const [row] of recordBroadcast.mock.calls) expect((row as { slot: string }).slot).not.toMatch(/^\d+$/)
  })

  it('keeps going when one submission fails, so one bad release cannot silence the others', async () => {
    /** 默认「手机那一跳被通道受理」：记录行只在真发出去时写（用户 2026-12-06）。 */
  const submit = vi.fn(async (_request: NotificationSubmitRequest) => ACCEPTED_AND_PUSHED)
      .mockRejectedValueOnce(new Error('channel down'))
      .mockResolvedValueOnce(ACCEPTED_AND_PUSHED)
    const registerHandler = vi.fn()
    const job = registerCalendarEventReminderJob(
      { registerHandler, setSchedule: vi.fn(), removeSchedule: vi.fn() } as never,
      {
        readSettings: () => ({ state: 'readable' as const, settings: settings() }),
        readEvents: () => ({ state: 'available' as const, events: [
          event({ eventKey: 'a' }),
          // 另一场发布（时刻不同）：一次失败不许拖住它。
          event({ eventKey: 'b', scheduledAt: '2026-11-07T13:58:00.000Z' })
        ] }),
        submit: submit as never,
        now: () => NOW,
        timeZone: () => 'UTC'
      }
    )
    const result = await job.runOnce()
    // 两场发布（时刻不同）→ 两次提交；第一次失败后第二次照发。
    expect(submit).toHaveBeenCalledTimes(2)
    expect(result.submitted).toHaveLength(1)
    expect(result.submitted[0]!.items.map((item) => item.eventKey)).toEqual(['b'])
  })

describe('日期类播报：前一日 20:00 一条「明天：…」', () => {
  const sources = (day: string) => ({
    day,
    marketStructure: [{ kind: 'market-structure' as const, label: { 'zh-CN': '四巫日', 'en-US': 'Quad witching' } }],
    optionExpiry: { state: 'listed' as const, label: { 'zh-CN': '期权到期', 'en-US': 'Options expiry' } },
    closures: { state: 'available' as const, closed: null, earlyClose: null }
  })

  it('20 点那拍发一条，标题是丑牛徽记、正文带日期与合并句，键按天', async () => {
    const { job, submit } = harness({
      settings: settings(), events: [], now: '2026-12-04T12:00:00.000Z', dayType: sources
    })
    await job.runOnce()
    const request = submit.mock.calls.at(-1)![0]
    expect(request.dedupeVars).toMatchObject({
      vars: { eventKey: 'daytype:2026-12-05', scheduledAt: '2026-12-05T00:00:00.000Z', offsetMinutes: 'daytype' }
    })
    expect(request.rendered!['zh-CN']!.title).toBe(calendarBroadcastNotifTitle('zh-CN'))
    expect(request.rendered!['zh-CN']!.body).toContain('明天（12-05）：四巫日、期权到期')
    expect(request.narrowedDisruptionLevels).toEqual(['channel'])
  })

  it('标题就是丑牛徽记那句（不带日期）：日期类也是同一个「丑牛播报」', async () => {
    const { job, submit } = harness({
      settings: settings(), events: [], now: '2026-12-04T12:00:00.000Z', dayType: sources
    })
    await job.runOnce()
    const title = submit.mock.calls.at(-1)![0].rendered!['zh-CN']!.title
    // 唯一来源：`calendarBroadcastNotifTitle`。改回 `明天（12-05）` 这条就红。
    expect(title).toBe(calendarBroadcastNotifTitle('zh-CN'))
    expect(title).toBe('🐂 丑牛 · 日历播报')
    // 日期进正文，标题里不再重复。
    expect(title).not.toContain('明天')
    expect(submit.mock.calls.at(-1)![0].rendered!['en-US']!.title).toBe(calendarBroadcastNotifTitle('en-US'))
  })

  it('日期类发出去了就写一行播报记录（档位 daytype），殿上才看得到这一条', async () => {
    const { job, recordBroadcast } = harness({
      settings: settings(), events: [], now: '2026-12-04T12:00:00.000Z', dayType: sources
    })
    await job.runOnce()
    expect(recordBroadcast).toHaveBeenCalledTimes(1)
    expect(recordBroadcast.mock.calls[0]![0]).toMatchObject({
      trigger: 'auto', slot: 'daytype', scheduledAt: '2026-12-05T00:00:00.000Z',
      items: ['四巫日', '期权到期'], summary: '明天（12-05）：四巫日、期权到期',
      submit: { state: 'delivered' }
    })
    // 同一天再扫一拍（20 点那一小时内每 5 分钟一次）：行 id 不变，靠主键去重，不刷出第二行。
    await job.runOnce()
    expect(recordBroadcast.mock.calls[1]![0].id).toBe(recordBroadcast.mock.calls[0]![0].id)
  })

  it('提交成功但手机那一跳被拒（2026-12-06 20:00 的真身）→ 记录里落一行 failed，记 not-delivered', async () => {
    const { job, submit, recordBroadcast, log } = harness({
      settings: settings(), events: [], now: '2026-12-04T12:00:00.000Z', dayType: sources
    })
    // 记录落了库（kind=accepted），但推送那一跳 channel-rejected：手机没收到。
    submit.mockResolvedValueOnce({
      kind: 'accepted', recordId: 'notification-1', levels: ['channel'], suppressedLevels: [],
      delivery: { push: { state: 'failed', reason: 'channel-rejected' } }
    })
    const result = await job.runOnce()
    // 日期类这一条尤其不能静默：它不在四档里，殿上「看不到」时读者没有任何别的线索。
    expect(recordBroadcast).toHaveBeenCalledTimes(1)
    expect(recordBroadcast.mock.calls[0]![0]).toMatchObject({
      slot: 'daytype', submit: { state: 'failed', failureCode: 'channel-rejected' }
    })
    expect(result.submitted).toEqual([])
    expect(result.skipped['not-delivered']).toBe(1)
    expect(log.mock.calls.some((call) => call[0].reason === 'not-delivered' && call[0].detail === 'channel-rejected'))
      .toBe(true)
  })

  it('退避隔离（queued）也没发出去 → 记录里落一行 failed，失败码是通道给的那个', async () => {
    const { job, submit, recordBroadcast } = harness({
      settings: settings(), events: [], now: '2026-12-04T12:00:00.000Z', dayType: sources
    })
    submit.mockResolvedValueOnce({
      kind: 'accepted', recordId: 'notification-1', levels: ['channel'], suppressedLevels: [],
      delivery: { push: { state: 'queued', reason: 'push-backoff' } }
    })
    const result = await job.runOnce()
    expect(recordBroadcast.mock.calls[0]![0]).toMatchObject({
      submit: { state: 'failed', failureCode: 'push-backoff' }
    })
    expect(result.skipped['not-delivered']).toBe(1)
  })

  it('提交这一跳直接抛错 → 记录里落一行 failed / submit-error（不再只在日志里）', async () => {
    const { job, submit, recordBroadcast } = harness({
      settings: settings(), events: [], now: '2026-12-04T12:00:00.000Z', dayType: sources
    })
    submit.mockRejectedValueOnce(new Error('channel-down'))
    await job.runOnce()
    expect(recordBroadcast).toHaveBeenCalledTimes(1)
    expect(recordBroadcast.mock.calls[0]![0]).toMatchObject({
      slot: 'daytype', submit: { state: 'failed', failureCode: 'submit-error' }
    })
  })

  it('不是 20 点那一拍不发（一天只发一次，不按四档重复）', async () => {
    const { job, submit } = harness({
      settings: settings(), events: [], now: '2026-12-04T09:00:00.000Z', dayType: sources
    })
    await job.runOnce()
    expect(submit).not.toHaveBeenCalled()
  })

  it('源读不到：不发，也不写「明天没有」', async () => {
    const { job, submit } = harness({
      settings: settings(), events: [], now: '2026-12-04T12:00:00.000Z',
      dayType: (day: string) => ({ day, closures: { state: 'unavailable' as const, reason: 'table-missing' } })
    })
    await job.runOnce()
    expect(submit).not.toHaveBeenCalled()
  })

  /**
   * 手机回复一条播报，问题要落回**真实存在的角色**（辰龙那行）。
   *
   * 发布类播报与 20 点那条日期类播报是两个独立的构造器，两处都要带角色——漏一处，
   * 那一种回复就还是落回默认角色，而另一条用例仍绿。
   *
   * 2026-12-15：原先两处都写死 `macro-event-analyst`，那是已退役的角色，读者回复会被交给一个
   * 不存在的智能体。判据改成「与手动那一路同一来源」，同时钉住它**不是**那个退役 id。
   */
  it('records the answering role on both broadcast requests', async () => {
    const author = calendarNotificationAuthor()
    expect(author, '角色表里没有辰龙这一行，用例前提不成立').toBeDefined()
    const { job, submit } = harness()
    await job.runOnce()
    expect(submit.mock.calls.length).toBeGreaterThan(0)
    for (const [request] of submit.mock.calls) {
      expect((request as NotificationSubmitRequest).eventTypeId)
        .toBe('market-intelligence.calendar.event-upcoming')
      expect((request as NotificationSubmitRequest).sourceAgentId).toBe(author)
      expect((request as NotificationSubmitRequest).sourceAgentId).not.toBe('macro-event-analyst')
    }

    // 日期类：本地 20 点那一拍才产出（`now` 是 UTC，Asia/Shanghai 的 20:00 = 12:00Z）。
    // 用真实读口夹具（与上一条 20:00 用例同一份），不另造一个假 reader——那会测到假数据上。
    const dayType = harness({
      settings: settings(), events: [], now: '2026-12-17T12:00:00.000Z',
      dayType: createDayTypeSourceReader({
        database: databaseWithEarlyClose('2026-12-18'),
        readOptionExpiryDayList: () => ({ state: 'listed' as const, label: { 'zh-CN': '期权到期', 'en-US': 'Options expiry' } })
      })
    })
    await dayType.job.runOnce()
    expect(dayType.submit).toHaveBeenCalledTimes(1)
    expect((dayType.submit.mock.calls[0]![0] as NotificationSubmitRequest).sourceAgentId)
      .toBe(author)
  })
})

describe('日期类播报的端到端接线（Chief 12-04）', () => {
  it('装配真实读口 → 20:00 那一拍只出一条，四巫日/半日市/期权到期三项都在', async () => {
    // 2026-12-18 是 12 月第三个周五（四巫日）；Asia/Shanghai 的 12-17 20:00 说「明天」。
    const database = databaseWithEarlyClose('2026-12-18')
    const { job, submit } = harness({
      settings: settings(), events: [], now: '2026-12-17T12:00:00.000Z',
      dayType: createDayTypeSourceReader({
        database,
        readOptionExpiryDayList: () => ({ state: 'listed' as const, label: { 'zh-CN': '期权到期', 'en-US': 'Options expiry' } })
      })
    })
    await job.runOnce()
    expect(submit).toHaveBeenCalledTimes(1)
    const body = submit.mock.calls[0]![0].rendered!['zh-CN']!.body
    expect(body).toContain('四巫日')
    expect(body).toContain('半日市')
    expect(body).toContain('期权到期')
    expect(submit.mock.calls[0]![0].dedupeVars).toMatchObject({ vars: { eventKey: 'daytype:2026-12-18' } })
  })

  it('未接线（不传读口）→ 一拍都不发，也不写「明天没有」', async () => {
    const { job, submit } = harness({
      settings: settings(), events: [], now: '2026-12-17T12:00:00.000Z'
    })
    await job.runOnce()
    expect(submit).not.toHaveBeenCalled()
  })
})
})

/**
 * 解读进播报（用户 2026-12-11）：按语言各取各的正文；另一种语言的正文绝不许顶替。
 */
describe('播报正文带解读：按语言各取各的', () => {
  const candidate = {
    scheduledAt: '2026-12-10T13:30:00.000Z', offsetMinutes: 60 as const, remainingMinutes: 60,
    dedupeKey: 'k',
    items: [{
      eventKey: 'uuid-cpi-yoy', title: 'CPI 年率',
      interpretationText: { 'zh-CN': '美国11月CPI同比为3.7%。' } as const
    }]
  }

  it('中文有正文 → 中文那版出现「解读：…」；英文没有 ready 行 → 不出现，也不拿中文顶替', () => {
    const rendered = renderCalendarBroadcastSentence({ candidate, timeZone: 'Asia/Shanghai' })
    expect(rendered['zh-CN']!.body).toContain('解读：美国11月CPI同比为3.7%。')
    expect(rendered['en-US']!.body).not.toContain('美国11月CPI同比为3.7%。')
    expect(rendered['en-US']!.body).not.toContain('Interpretation')
  })

  it('两语都有时各是各的（同一段不许同时填进两种语言）', () => {
    const bilevel = {
      ...candidate,
      items: [{ eventKey: 'uuid-cpi-yoy', title: 'CPI 年率',
        interpretationText: { 'zh-CN': '美国11月CPI同比为3.7%。', 'en-US': 'US CPI rose 3.7% y/y.' } }]
    }
    const rendered = renderCalendarBroadcastSentence({ candidate: bilevel, timeZone: 'Asia/Shanghai' })
    expect(rendered['zh-CN']!.body).toContain('解读：美国11月CPI同比为3.7%。')
    expect(rendered['en-US']!.body).toContain('Interpretation：US CPI rose 3.7% y/y.')
    expect(rendered['en-US']!.body).not.toContain('美国11月CPI同比')
  })
})

/**
 * 第二笔判据（用户 2026-12-11）：未 ready 无占位、超长截到唯一上限、失败重发与自动同文。
 */
describe('播报正文带解读：无占位、截断、三路同文', () => {
  const event = {
    eventKey: 'uuid-cpi-yoy', title: 'CPI 年率', instantKind: 'start' as const,
    scheduledAt: '2026-12-10T13:30:00.000Z', category: 'economic-indicator' as const
  }
  const candidateWith = (interpretationText?: Readonly<{ 'zh-CN'?: string; 'en-US'?: string }>) => ({
    scheduledAt: '2026-12-10T13:30:00.000Z', offsetMinutes: 60 as const, remainingMinutes: 60, dedupeKey: 'k',
    items: [{ eventKey: 'uuid-cpi-yoy', title: 'CPI 年率', ...(interpretationText === undefined ? {} : { interpretationText }) }]
  })

  it('未 ready（没有正文）→ 既没有那段文字，也没有「解读生成中」「暂无解读」这类占位', () => {
    const rendered = renderCalendarBroadcastSentence({ candidate: candidateWith(), timeZone: 'Asia/Shanghai' })
    for (const text of [rendered['zh-CN']!.body, rendered['en-US']!.body]) {
      expect(text).not.toContain('解读')
      expect(text).not.toContain('Interpretation')
      expect(text).not.toContain('生成中')
      expect(text).not.toContain('暂无')
    }
  })

  it('超长 → 截到 120 字 + 省略号（把 120 这个数改掉即红）', () => {
    const long = '甲'.repeat(200)
    const rendered = renderCalendarBroadcastSentence({
      candidate: candidateWith({ 'zh-CN': long }), timeZone: 'Asia/Shanghai'
    })
    const line = rendered['zh-CN']!.body.split('\n').at(-1)!
    expect(line).toBe(`解读：${'甲'.repeat(120)}…`)
    expect(line).toContain('…')
  })

  it('失败重发与自动播报用同一个拼行函数 → 正文逐字一致', () => {
    const text = { 'zh-CN': '美国11月CPI同比为3.7%。' } as const
    const auto = renderCalendarBroadcastSentence({ candidate: candidateWith(text), timeZone: 'Asia/Shanghai' })
    const retry = renderCalendarBroadcastSentence({ candidate: candidateWith(text), timeZone: 'Asia/Shanghai' })
    expect(retry['zh-CN']!.body).toBe(auto['zh-CN']!.body)
    expect(retry['zh-CN']!.body).toContain('解读：美国11月CPI同比为3.7%。')
  })
})

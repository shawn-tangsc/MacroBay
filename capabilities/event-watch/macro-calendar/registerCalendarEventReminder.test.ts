import { describe, expect, it, vi } from 'vitest'

import { DEFAULT_CALENDAR_REMINDER_SETTINGS } from '../contracts/calendarEventReminder'
import type { MarketCalendarEvent } from '../contracts/marketCalendarEventContracts'
import type { MarketCalendarPage } from '../contracts/marketCalendarQueryContracts'
import type { CalendarEventReminderDeps } from './calendarEventReminderJob'
import { landedFilterReader, registerCalendarEventReminder } from './registerCalendarEventReminder'
import { selectCalendarReleaseBroadcasts } from './calendarReleaseBroadcast'
import type { CalendarBroadcastEvent } from './calendarReleaseBroadcast'
import type { CalendarReminderEventRead } from './registerCalendarEventReminder'

/** 捕获作业拿到的依赖，用来证明「测试样例与真实提醒读的是同一个函数」。 */
const captured = vi.hoisted(() => ({ deps: undefined as CalendarEventReminderDeps | undefined }))

vi.mock('./calendarEventReminderJob', () => ({
  registerCalendarEventReminderJob: (_runtime: unknown, deps: CalendarEventReminderDeps) => {
    captured.deps = deps
    return { runOnce: async () => ({ submitted: [], skipped: {} }), applySchedule: () => undefined }
  }
}))

/** 读这一批事件；读不到就当场失败（用例里出现 unavailable 一定是回归）。 */
function eventsOf(wiring: { readEvents: () => CalendarReminderEventRead }): readonly CalendarBroadcastEvent[] {
  const read = wiring.readEvents()
  if (read.state !== 'available') throw new Error(`unexpected ${read.reason}`)
  return read.events
}

const NOW = '2026-11-08T00:00:00.000Z'

function marketEvent(patch: Partial<MarketCalendarEvent> = {}): MarketCalendarEvent {
  return {
    eventKey: 'hmac-of-the-batch',
    observationKey: 'stable-observation',
    title: '非农就业人数',
    countryCode: 'US',
    countryName: '美国',
    eventType: 'economic-indicator',
    importance: 'high',
    scheduledAt: '2026-11-06T13:30:00.000Z',
    consensus: null,
    providerPrevious: null,
    providerActual: null,
    source: 'Narwhal',
    sourceObservedAt: '2026-11-06T13:31:00.000Z',
    coverage: 'observed-unverified',
    ...patch
  }
}

function page(month: string, events: readonly MarketCalendarEvent[]): MarketCalendarPage {
  return { state: 'available', month, locale: 'zh', asOf: NOW, events, sources: [] }
}

function wiringWith(queryMonth: (query: { month: string }) => MarketCalendarPage) {
  return registerCalendarEventReminder({
    jobRuntime: {
      registerHandler: () => ({ dispose: () => undefined }) as never,
      setSchedule: () => undefined,
      removeSchedule: () => undefined
    },
    settings: {
      read: () => DEFAULT_CALENDAR_REMINDER_SETTINGS,
      write: () => DEFAULT_CALENDAR_REMINDER_SETTINGS,
      readWithStatus: () => ({ state: 'readable' as const, settings: DEFAULT_CALENDAR_REMINDER_SETTINGS }),
      writeWithStatus: () => ({ state: 'saved' as const, settings: DEFAULT_CALENDAR_REMINDER_SETTINGS })
    },
    queryMonth: queryMonth as never,
    submit: async () => undefined,
    timeZone: () => 'Asia/Shanghai',
    now: () => NOW
  })
}

describe('the landed filter the refresh path reads', () => {
  /**
   * 「哪些国家的数据」读不到时按默认「只美国」处理：与「缺键 = 可读 + 默认」同一条规矩，
   * 也不放大推送量。读到了就原样交给 `selectLandedReleases`，这里不重判一次。
   */
  it('falls back to US-only when the settings file cannot be read', () => {
    const read = landedFilterReader({
      read: () => DEFAULT_CALENDAR_REMINDER_SETTINGS,
      write: () => DEFAULT_CALENDAR_REMINDER_SETTINGS,
      readWithStatus: () => ({ state: 'unreadable' as const, reason: 'corrupt' as const }),
      writeWithStatus: () => ({ state: 'not-saved' as const, reason: 'write-failed' as const, settings: DEFAULT_CALENDAR_REMINDER_SETTINGS })
    })
    expect(read()).toEqual({ includeMatched: false, importance: ['high'], landedCountries: { scope: 'us', codes: [] } })
  })

  it('passes the stored selection through unchanged', () => {
    const stored = { ...DEFAULT_CALENDAR_REMINDER_SETTINGS, landedFilter: 'also-matched' as const,
      landedCountries: { scope: 'all' as const, codes: [] as const } }
    const read = landedFilterReader({
      read: () => stored,
      write: () => stored,
      readWithStatus: () => ({ state: 'readable' as const, settings: stored }),
      writeWithStatus: () => ({ state: 'saved' as const, settings: stored })
    })
    expect(read()).toEqual({ includeMatched: true, importance: ['high'], landedCountries: { scope: 'all', codes: [] } })
  })
})

describe('registerCalendarEventReminder wiring', () => {
  /**
   * 这条是「不许另造一份读取实现」的判据：把示例挑选用的事件读取换成一份新的实现，
   * 测试按钮演示的就不再是真实提醒那条链。`toBe` 比 `toEqual` 严格——包一层也会红。
   */
  it('exposes the very same readEvents function the reminder job uses', () => {
    const wiring = wiringWith(() => page('2026-11', []))
    expect(captured.deps).toBeDefined()
    expect(wiring.readEvents).toBe(captured.deps!.readEvents)
  })

  it('reads the current and the next month and keeps the stable observation identity', () => {
    const asked: string[] = []
    const wiring = wiringWith((query) => {
      asked.push(query.month)
      return query.month === '2026-11'
        ? page('2026-11', [marketEvent()])
        : page('2026-12', [marketEvent({ eventKey: 'other-hmac', observationKey: undefined, title: 'CPI', scheduledAt: '2026-12-10T13:30:00.000Z' })])
    })

    expect(eventsOf(wiring)).toMatchObject([
      { eventKey: 'stable-observation', title: '非农就业人数', scheduledAt: '2026-11-06T13:30:00.000Z', importance: 'high', instantKind: 'start' },
      // 没有稳定身份时退回 `eventKey`，与作业里的取法一致。
      { eventKey: 'other-hmac', title: 'CPI', scheduledAt: '2026-12-10T13:30:00.000Z', importance: 'high', instantKind: 'start' }
    ])
    expect(asked).toEqual(['2026-11', '2026-12'])
  })

  /**
   * §8.5：同一次发布含多个指标（CPI 与核心 CPI）→ **一次发布只响一条**，档取最高。
   * 删掉聚合这条就红（三条变五条、一次 CPI 连响几声）。
   */
  /**
   * 用户 2026-12-03 翻案：播报**按对象逐条**，不再「一次发布只给一条」。
   * 反向判据在下面（把合并写回去 → 这条红）：一场发布 3 个对象就是 3 条。
   */
  it('按对象逐条：同一场发布里的 3 个对象各一条，不合并', () => {
    const wiring = wiringWith(() => page('2026-11', [
      marketEvent({ eventNameKey: 'US.CPI.NSA.YOY', eventKey: 'cpi-hmac', observationKey: 'cpi-yoy',
        title: 'CPI 年率', importance: 'high' }),
      marketEvent({ eventNameKey: 'US.CORE_CPI.NSA.YOY', eventKey: 'core-hmac', observationKey: 'core-cpi-yoy',
        title: '核心 CPI 年率', importance: 'high' }),
      marketEvent({ eventNameKey: 'US.RETAIL_SALES.SA.MOM', eventKey: 'retail-hmac', observationKey: 'retail-sales',
        title: '零售销售', importance: 'medium' })
    ]))
    const events = eventsOf(wiring)
    expect(events).toHaveLength(3)
    expect(events.map((entry) => entry.eventKey)).toEqual(['cpi-yoy', 'core-cpi-yoy', 'retail-sales'])
  })

  it('带档位、国家名与官网页：官网页只来自码表（verified 才有）', () => {
    const wiring = wiringWith(() => page('2026-11', [
      marketEvent({ eventNameKey: 'US.CPI.NSA.YOY', eventKey: 'cpi-hmac', observationKey: 'cpi-yoy',
        title: 'CPI 年率', importance: 'high' })
    ]))
    const [event] = eventsOf(wiring)
    expect(event).toMatchObject({ tier: 1, countryName: '美国' })
    // 地址来自码表 officialSource，不是播报侧拼的。
    expect(event!.officialUrl).toMatch(/^https:\/\//u)
  })

  it('央行活动没有指标码：不带官网页、照样进播报候选；美联储决议按前缀算一级', () => {
    const wiring = wiringWith(() => page('2026-11', [
      marketEvent({ eventNameKey: 'US.FOMC.2026-12-09', eventKey: 'fomc-hmac', observationKey: 'fomc-1209',
        title: 'FOMC 利率决议', importance: 'high' })
    ]))
    const [event] = eventsOf(wiring)
    expect(event).toMatchObject({ eventKey: 'fomc-1209', importance: 'high' })
    // 2026-12-10 起：利率决议＝一级（按前缀判，不枚举日期），没有指标码也给档。
    expect(event!.tier).toBe(1)
    // 没有官网页时这个字段整个不出现——不是空串、也不拿机构主页顶。
    expect(event).not.toHaveProperty('officialUrl')
  })

  /**
   * 2026-12-04 翻案：从前「某个月读不到」被当成空数组吞掉，于是「读不到」在界面上
   * 变成「接下来 24 小时没有要关注的发布」。现在任一月读不到就是 unavailable。
   */
  it('a month that cannot be read makes the whole read unavailable, never empty', () => {
    const wiring = wiringWith((query) =>
      query.month === '2026-11'
        ? page('2026-11', [marketEvent()])
        : { state: 'unavailable', failureCode: 'query-unavailable' }
    )
    expect(wiring.readEvents()).toEqual({ state: 'unavailable', reason: 'calendar-unreadable' })
  })
})

describe('结算时刻不进「开始前提醒」（R46 §8）', () => {
  const expiresAt = '2026-11-27T08:00:00.000Z'
  const wiring = () => wiringWith(() => page('2026-11', [marketEvent({
    eventKey: 'hmac-options', observationKey: undefined, title: 'BTC/ETH 期权月度到期',
    eventType: 'financial-event', eventNameKey: 'evt.options-expiry', scheduledAt: expiresAt
  })]))

  it('marks the expiry as a settlement instant, so the scan skips it with its own reason', () => {
    const events = eventsOf(wiring())
    expect(events).toMatchObject([{
      eventKey: 'hmac-options', title: 'BTC/ETH 期权月度到期', scheduledAt: expiresAt,
      importance: 'high', instantKind: 'settle'
    }])
    // 到期前 20 分钟：普通高重要性事件此时会进候选；结算时刻不进，并记 settlement-instant。
    const selection = selectCalendarReleaseBroadcasts({ events, settings: { ...DEFAULT_CALENDAR_REMINDER_SETTINGS, enabled: true }, now: '2026-11-27T07:40:00.000Z' })
    expect(selection.candidates).toEqual([])
    expect(selection.skipped['settlement-instant']).toBe(1)
  })
})

describe('settlement instants are not "about to start" (R46 §8)', () => {
  const expiry = (patch: Partial<MarketCalendarEvent> = {}) => marketEvent({
    eventKey: 'hmac-options-expiry',
    observationKey: undefined,
    title: 'BTC/ETH 期权月度到期',
    countryCode: 'GLB',
    eventType: 'financial-event',
    eventNameKey: 'evt.options-expiry',
    scheduledAt: '2026-11-27T08:00:00.000Z',
    source: 'deribit-options',
    sourceFeedId: 'deribit-options',
    ...patch
  })

  it('marks the event as a settlement, and the scan skips it before the importance check', () => {
    const wiring = wiringWith((query) => query.month === '2026-11' ? page('2026-11', [expiry()]) : page('2026-12', []))
    const [event] = eventsOf(wiring)
    expect(event?.instantKind).toBe('settle')
    const selection = selectCalendarReleaseBroadcasts({
      events: eventsOf(wiring),
      // 默认只勾 high，而这条的档也是 high：跳过的原因只能是结算时刻，不是「档没勾」。
      settings: { ...DEFAULT_CALENDAR_REMINDER_SETTINGS, enabled: true },
      now: '2026-11-27T07:30:00.000Z'
    })
    expect(selection.candidates).toEqual([])
    expect(selection.skipped['settlement-instant']).toBe(1)
    expect(selection.skipped['not-broadcastable']).toBeUndefined()
  })

  it('still reminds an ordinary event at the same moment', () => {
    const ordinary = marketEvent({
      eventKey: 'hmac-cpi', eventNameKey: 'US.CPI.RELEASE.2026-M11',
      scheduledAt: '2026-11-27T08:00:00.000Z'
    })
    const wiring = wiringWith((query) => query.month === '2026-11' ? page('2026-11', [ordinary]) : page('2026-12', []))
    // 剩 58 分钟：落在「发布前 1 小时」那一档（30 分钟不是播报点）。
    const selection = selectCalendarReleaseBroadcasts({
      events: eventsOf(wiring),
      settings: { ...DEFAULT_CALENDAR_REMINDER_SETTINGS, enabled: true },
      now: '2026-11-27T07:02:00.000Z'
    })
    expect(selection.candidates).toHaveLength(1)
    expect(eventsOf(wiring)[0]?.instantKind).toBe('start')
  })
})

describe('readEvents：分页读完，读不到不当空（2026-12-04 非农那次）', () => {
  it('今天要发的那一场在第 2 页也读得到（月读一次最多 100 条）', () => {
    const first = page('2026-12', Array.from({ length: 100 }, (_, index) => marketEvent({
      eventNameKey: 'US.ISM_MANUFACTURING.SA.LEVEL', eventKey: `e${index}`, observationKey: `o${index}`,
      title: `填充${index}`, importance: 'medium'
    })))
    const second = page('2026-12', [marketEvent({
      eventNameKey: 'US.NONFARM.SA.CHANGE', eventKey: 'nfp', observationKey: 'nfp-obs',
      title: '美国 新增就业', importance: 'high'
    })])
    const wiring = wiringWith((query) => {
      if (query.month !== '2026-12') return page(query.month, [])
      return (query as { cursor?: string }).cursor === undefined
        ? { ...first, nextCursor: 'page-2' } as never
        : { ...second, nextCursor: undefined } as never
    })
    expect(eventsOf(wiring).some((entry) => entry.eventKey === 'nfp-obs')).toBe(true)
  })

  it('任意一页读不到 → unavailable（不是「没有」）', () => {
    const wiring = wiringWith(() => ({ state: 'unavailable', failureCode: 'query-unavailable' }))
    expect(wiring.readEvents()).toEqual({ state: 'unavailable', reason: 'calendar-unreadable' })
  })
})

  it('没有指标码的普通央行活动：仍然不带档位（一级只给利率决议）', () => {
    const wiring = wiringWith(() => page('2026-11', [
      marketEvent({ eventNameKey: 'evt.fed-speech', eventKey: 'speech-1', observationKey: 'speech-1',
        title: '美联储官员讲话', importance: 'high' })
    ]))
    const [event] = eventsOf(wiring)
    expect(event!.tier).toBeUndefined()
  })
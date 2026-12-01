import { describe, expect, it } from 'vitest'
import { createMacroCalendarLinkedQueryService } from './macroCalendarLinkedQueryService'
import { optionsExpiryDaysOf } from './macroCalendarMonthLevelProviders'
import type { MarketCalendarEvent, MarketCalendarPage, MarketCalendarQuery } from '../../../contracts/macro/marketCalendarQueryContracts'
import type { MacroEconomicCalendarEventView } from '../../../contracts/macro/economicCalendarQueryContracts'

const query: MarketCalendarQuery = { month: '2026-09', locale: 'zh', asOf: '2026-09-12T00:00:00.000Z' }
const official: MacroEconomicCalendarEventView = { eventKey: 'US.CPI.RELEASE.2026-M08', releaseGroupKey: 'US.CPI.RELEASE.2026-M08',
  eventFamily: 'consumer-price-index', titleKey: 'cpi', countryCode: 'US', importance: 'high', periodKey: '2026-M08',
  lifecycleState: 'released', coverage: 'available', scheduledDate: '2026-09-11', detectedAt: query.asOf,
  // 排期时刻的来源是视图契约的必填字段（官方/惯例默认/读者改写/只有日期）；这条是已发布的官方数据。
  releaseTimeSource: 'official',
  actual: { displayValue: '3%', unit: 'percent' }, previous: { displayValue: '2%', unit: 'percent' },
  consensus: null, consensusState: 'unavailable', surprise: 'consensus-unavailable', providerIds: ['macro-calendar-bls'], caveats: [] }
const marketEvent = (index: number): MarketCalendarEvent => ({ eventKey: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  title: 'Derived CPI', countryCode: 'US', eventType: 'economic-indicator', importance: 'high',
  scheduledAt: '2026-09-11T12:30:00.000Z', source: 'Narwhal', sourceObservedAt: query.asOf, coverage: 'observed-unverified',
  consensus: { displayValue: '0' }, providerActual: null, providerPrevious: { displayValue: '2.1' } })
function page(events: MarketCalendarEvent[], nextCursor?: string): MarketCalendarPage {
  return { state: 'available', ...query, events, ...(nextCursor ? { nextCursor } : {}), sources: [
    { eventType: 'economic-indicator', status: 'success', sourceObservedAt: query.asOf },
    { eventType: 'financial-event', status: 'unavailable', sourceObservedAt: null },
    { eventType: 'central-bank-activity', status: 'unavailable', sourceObservedAt: null }
  ] }
}
/** 端口签名从工厂依赖里取，不另写一份（形状 3：mock 的返回类型必须按端口收窄）。 */
type LinkPort = NonNullable<Parameters<typeof createMacroCalendarLinkedQueryService>[0]['link']>

const derivedLink: LinkPort = (event, market) => ({ officialEventKey: event.eventKey,
  officialPeriodKey: event.periodKey, officialScheduledDate: event.scheduledDate, officialScheduledAt: event.scheduledAt ?? null,
  officialDetectedAt: event.detectedAt, timeDisplaySource: 'provider-scheduled' as const, displayScheduledAt: market.scheduledAt,
  // 这条链接是从市场读数推出来的，官方侧没有数值：两个字段显式写 null，不靠类型放宽。
  officialActual: null, officialPrevious: null })

// Derived contract scenarios only; never admission evidence.
describe('linked calendar query composition', () => {
  it('reads the second page before deciding uniqueness and keeps both ambiguous observations', async () => {
    const cursor = '00000000-0000-4000-8000-000000000099'
    const calls: MarketCalendarQuery[] = []
    const service = createMacroCalendarLinkedQueryService({ official: { queryMonth: () => ({ state: 'available', asOf: query.asOf, events: [official] }) },
      market: { queryMonth: input => { calls.push(input); return input.cursor ? page([marketEvent(2)]) : page([marketEvent(1)], cursor) } }, link: derivedLink })
    const result = await service.queryMonth(query)
    expect(calls).toEqual([query, { ...query, cursor }])
    expect(result).toMatchObject({ state: 'available', events: [marketEvent(1), marketEvent(2)] })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.events.every(event => !event.officialLink)).toBe(true)
  })
  it('rejects a failed or scope-mismatched continuation without serving a premature link', async () => {
    const cursor = '00000000-0000-4000-8000-000000000099'
    for (const bad of [{ state: 'unavailable', failureCode: 'query-unavailable' }, { ...page([marketEvent(2)]), asOf: '2026-09-13T00:00:00.000Z' }]) {
      const service = createMacroCalendarLinkedQueryService({ official: { queryMonth: () => ({ state: 'available', asOf: query.asOf, events: [official] }) },
        market: { queryMonth: input => input.cursor ? bad as MarketCalendarPage : page([marketEvent(1)], cursor) }, link: derivedLink })
      expect(await service.queryMonth(query)).toEqual({ state: 'unavailable', failureCode: 'query-unavailable' })
    }
  })
  it('validates the query before accessing dependencies', async () => {
    let calls = 0
    const service = createMacroCalendarLinkedQueryService({ official: { queryMonth: () => { calls++; throw new Error('must not run') } },
      market: { queryMonth: () => { calls++; return page([]) } } })
    expect(await service.queryMonth({ ...query, month: 'invalid' })).toMatchObject({ state: 'unavailable' })
    expect(calls).toBe(0)
  })
  it('binds both queries to one asOf and retains rows with an empty registry', async () => {
    const query = { month: '2026-09', locale: 'zh' as const, asOf: '2026-09-12T00:00:00.000Z' }
    const calls: unknown[] = []
    const event = { eventKey: '00000000-0000-4000-8000-000000000001', title: 'Derived event', countryCode: 'US' as const,
      eventType: 'economic-indicator' as const, importance: 'high' as const, scheduledAt: '2026-09-11T12:30:00.000Z',
      consensus: { displayValue: '0' }, providerPrevious: null, providerActual: null,
      source: 'Narwhal' as const, sourceObservedAt: query.asOf, coverage: 'observed-unverified' as const }
    const service = createMacroCalendarLinkedQueryService({
      official: { queryMonth: input => { calls.push(input); return { state: 'available', asOf: query.asOf, events: [] } } },
      market: { queryMonth: input => { calls.push(input); return { state: 'available', ...query, events: [event], sources: [
        { eventType: 'economic-indicator', status: 'success', sourceObservedAt: query.asOf },
        { eventType: 'financial-event', status: 'unavailable', sourceObservedAt: null },
        { eventType: 'central-bank-activity', status: 'unavailable', sourceObservedAt: null }
      ] } } }
    })
    expect(await service.queryMonth(query)).toMatchObject({ state: 'available', events: [event] })
    expect(calls).toContainEqual({ month: query.month, asOf: query.asOf })
    expect(calls).toContainEqual(query)
  })

  /**
   * 月级字段一次都不能丢（真机缺陷 2026-11-26：11-26 没有「美股休市」、11-27 没有「美股半日市」、
   * 期权到期在月格上的数也没有）。这条组合查询把月页重建成新对象，`{ ...base, events }` 只搬了
   * 事件与来源，`dayNotes` / `dayNotesState` / `optionsExpiry` / `dataStartDate` 全被丢掉；
   * 契约把它们当**可选**，所以校验照样通过——静默消失，既不报错也不说「读不到」。
   *
   * 两个判据：
   * 1. 四个字段原样出现在组合出去的那一页；
   * 2. **只用第一页那一份**：分页读第二页时即使第二页给了别的值，也不许换成第二页的
   *    （同一次读的属性，各页同值；每页各取一份就会让某些页忽然说「读不到」或丢掉短词）。
   */
  it('carries the month-level fields from the first market page, and keeps that one copy across pages', async () => {
    const firstPageCursor = '00000000-0000-4000-8000-000000000099'
    const dayNotes = [{ day: '2026-09-11', closed: { exchange: 'XNYS' as const, dayType: 'full' } }]
    const optionsExpiry = [{ day: '2026-09-25', state: 'not-collected' as const }]
    const marketPage = (events: readonly MarketCalendarEvent[], extra: Record<string, unknown>, nextCursor?: string) =>
      ({ ...page([...events], nextCursor), ...extra }) as MarketCalendarPage
    const service = createMacroCalendarLinkedQueryService({
      official: { queryMonth: () => ({ state: 'available', asOf: query.asOf, events: [official] }) },
      market: { queryMonth: input => input.cursor
        // 第二页故意给不同的值：它不该被用上（一次读只有一个三态、一份标记）。
        ? marketPage([marketEvent(2)], { dayNotesState: 'unavailable', dataStartDate: null })
        : marketPage([marketEvent(1)], { dayNotes, dayNotesState: 'available', optionsExpiry, dataStartDate: '2019-01-01' }, firstPageCursor) },
      link: derivedLink
    })
    const result = await service.queryMonth(query)
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.dayNotes).toEqual(dayNotes)
    expect(result.dayNotesState).toBe('available')
    expect(result.optionsExpiry).toEqual(optionsExpiry)
    expect(result.dataStartDate).toBe('2019-01-01')
    // 事件仍按两页合并，与字段无关。
    expect(result.events.map(event => event.eventKey)).toEqual([marketEvent(1).eventKey, marketEvent(2).eventKey])
  })

  /**
   * 到期这一族只落标准表，观测页里一行都没有（真库 2026-11：观测表 0 行、标准表 1 行）。
   * 组合层要把整月那一族并进事件流，**且只并一次**——它按 eventKey 去重、聚齐所有页之后才并；
   * 若在出口逐页并，同一行会出现在每一页，读侧 `seenEvents` 一见重复就整页判非法。
   */
  it('merges the venue event family once, and reads its size from the merged days', async () => {
    const cursor = '00000000-0000-4000-8000-000000000098'
    const venueEvent: MarketCalendarEvent = { eventKey: '00000000-0000-4000-8000-0000000000e2',
      title: 'BTC/ETH 期权月度到期', countryCode: 'GLB', eventType: 'financial-event', importance: 'high',
      scheduledAt: '2026-09-25T08:00:00.000Z', consensus: null, providerPrevious: null, providerActual: null,
      source: 'deribit-options', sourceFeedId: 'deribit-options',
      sourceObservedAt: '2026-09-11T00:27:42.685Z', coverage: 'observed-unverified', eventNameKey: 'evt.options-expiry' }
    const entry = { day: '2026-09-25', state: 'not-collected' as const }
    const asked: (readonly string[])[] = []
    let venueReads = 0
    const service = createMacroCalendarLinkedQueryService({
      official: { queryMonth: () => ({ state: 'available', asOf: query.asOf, events: [official] }) },
      market: { queryMonth: input => input.cursor ? page([marketEvent(2)]) : page([marketEvent(1)], cursor) },
      link: derivedLink,
      venue: { events: () => { venueReads += 1; return [venueEvent, venueEvent] },
        // 判据在 `optionsExpiryDaysForMonth`（有单测）；这里钉住「问的是并完之后那几天」。
        daysForMonth: (_month, merged) => optionsExpiryDaysOf(merged),
        optionsExpiry: days => { asked.push(days); return [entry] } }
    })
    const result = await service.queryMonth(query)
    if (result.state !== 'available') throw new Error('expected available')
    // 一次读只问一次那一族；重复的两条按 eventKey 合成一条。
    expect(venueReads).toBe(1)
    expect(result.events.filter(event => event.eventKey === venueEvent.eventKey)).toHaveLength(1)
    expect(result.events.map(event => event.eventKey)).toEqual([marketEvent(1).eventKey, marketEvent(2).eventKey, venueEvent.eventKey])
    // 规模问的是**并完之后**的到期日，不是观测页原来那些天。
    expect(asked).toEqual([['2026-09-25']])
    expect(result.optionsExpiry).toEqual([entry])
  })

  /**
   * **只有日/周档的那一天也要问**（2026-11-26 真机）：日/周到期不写事件表，只按事件行推日子就永远
   * 问不到它们——数据在 `mi_options_expiry_days` 里，页面上没有。天由 `daysForMonth` 给（判据在
   * `optionsExpiryDaysForMonth` 一处），这里钉住组合层真的按它问、并且问一次。
   */
  it('asks for the days the expiry table knows even when no event row exists for them', async () => {
    const monthEvent: MarketCalendarEvent = { eventKey: '00000000-0000-4000-8000-0000000000e5',
      title: 'BTC/ETH 期权月度到期', countryCode: 'GLB', eventType: 'financial-event', importance: 'high',
      scheduledAt: '2026-09-25T08:00:00.000Z', consensus: null, providerPrevious: null, providerActual: null,
      source: 'deribit-options', sourceFeedId: 'deribit-options', sourceObservedAt: query.asOf,
      coverage: 'observed-unverified', eventNameKey: 'evt.options-expiry' }
    const asked: (readonly string[])[] = []
    const service = createMacroCalendarLinkedQueryService({
      official: { queryMonth: () => ({ state: 'available', asOf: query.asOf, events: [official] }) },
      market: { queryMonth: () => page([]) },
      venue: { events: () => [monthEvent],
        // 表里这个月有 09-18（只有 day 档、没有事件行）和 09-25（有事件行）：并集不重复。
        daysForMonth: () => ['2026-09-18', '2026-09-25'],
        // 条目形状由契约校验（有数就要带 `snapshotAt`）；这条用例只关心**问了哪几天**。
        optionsExpiry: days => { asked.push(days); return days.map(day => ({ day, state: 'not-collected' as const })) } }
    })
    const result = await service.queryMonth(query)
    if (result.state !== 'available') throw new Error('expected available')
    expect(asked).toEqual([['2026-09-18', '2026-09-25']])
    expect(result.optionsExpiry?.map(entry => entry.day)).toEqual(['2026-09-18', '2026-09-25'])
  })

  it('drops a venue event that is not valid for this page, instead of killing the whole read', async () => {
    const valid: MarketCalendarEvent = { eventKey: '00000000-0000-4000-8000-0000000000e3',
      title: 'BTC/ETH 期权月度到期', countryCode: 'GLB', eventType: 'financial-event', importance: 'high',
      scheduledAt: '2026-09-25T08:00:00.000Z', consensus: null, providerPrevious: null, providerActual: null,
      source: 'deribit-options', sourceFeedId: 'deribit-options', sourceObservedAt: query.asOf,
      coverage: 'observed-unverified', eventNameKey: 'evt.options-expiry' }
    const service = createMacroCalendarLinkedQueryService({
      official: { queryMonth: () => ({ state: 'available', asOf: query.asOf, events: [official] }) },
      market: { queryMonth: () => page([marketEvent(1)]) },
      // 三条都不该进来：别的月、晚于这次快照、以及不是事件形状的东西。
      venue: { events: () => [{ ...valid, scheduledAt: '2026-10-30T08:00:00.000Z' },
        { ...valid, eventKey: '00000000-0000-4000-8000-0000000000e4', sourceObservedAt: '2026-09-20T00:00:00.000Z' },
        { notAnEvent: true } as unknown as MarketCalendarEvent], daysForMonth: () => [], optionsExpiry: () => [] }
    })
    const result = await service.queryMonth(query)
    expect(result).toMatchObject({ state: 'available', events: [marketEvent(1)] })
  })
})

import { randomUUID } from 'node:crypto'
import type { MacroEconomicCalendarMonthResult } from './macroEconomicCalendarQueryService'
import type { MacroEconomicCalendarEventView } from '../../../contracts/macro/economicCalendarQueryContracts'
import { isMarketCalendarEvent, isMarketCalendarPage, isMarketCalendarQuery, marketCalendarPublicPolicy,
  type MarketCalendarDayNote, type MarketCalendarEvent, type MarketCalendarOfficialLink, type MarketCalendarOptionsExpiry,
  type MarketCalendarPage, type MarketCalendarQuery, type MarketCalendarSource } from '../../../contracts/macro/marketCalendarQueryContracts'

// Design 122: three bounded batches, ephemeral pagination; no archive/history reads.
export const MacroCalendarLinkedQueryPolicy = Object.freeze({ maximumEvents: 3000, maximumPages: 3000,
  maximumContexts: 16, contextLifetimeMs: 60_000 })
type CalendarDayNotesState = typeof marketCalendarPublicPolicy.dayNotesStates[number]
type SafeOfficialQuery = { queryMonth: (input: { month: string; asOf: string }) => MacroEconomicCalendarMonthResult }
export type SafeMarketQuery = { queryMonth: (input: MarketCalendarQuery, observe?: (event: MarketCalendarEvent, evidence: { providerId: string; descriptorId: string; locale: string; evidenceHash: string; sourceEventId: string; indicatorId: string | null }) => void) => unknown }
type Context = { query: Omit<MarketCalendarQuery, 'cursor'>; events: readonly MarketCalendarEvent[];
  sources: readonly MarketCalendarSource[]; offset: number; createdAt: number
  /**
   * 月级字段（不是事件、也不进分页）：休市标记与三态、期权到期规模、数据起点。
   * **只从第一页取一份**存进 Context，之后每页都从这份取——同一次读的属性，各页同值；
   * 每页各取一份，翻到某一页就可能忽然说「读不到」或者丢掉短词。
   */
  dayNotes?: readonly MarketCalendarDayNote[]
  dayNotesState?: CalendarDayNotesState
  optionsExpiry?: readonly MarketCalendarOptionsExpiry[]
  dataStartDate?: string | null }

/** Main-only composition. No partial page is linked before the selected batches finish. */
export function createMacroCalendarLinkedQueryService(deps: {
  official: SafeOfficialQuery; market: SafeMarketQuery; now?: () => number
  link?: (official: MacroEconomicCalendarEventView, market: MarketCalendarEvent, evidence?: unknown) => MarketCalendarOfficialLink | undefined
  /**
   * **观测页里没有、标准表里有的那一族事件**（今天只有期权到期：规则生成、只落标准表，观测表 0 行）。
   *
   * 渲染口这条读口按观测重建页，所以 `events` 里没有到期那一行；而规模是挂在「有没有到期事件」
   * 上的——没有事件行，就没有「那些天」可问（真机 2026-11-27 一点数字都没有）。
   *
   * **并在这里、不并 IPC 出口**：这里是唯一把整月各页聚齐的地方。在出口逐页并，同一行会出现在
   * 每一页上——读侧按 `eventKey` 去重，重复一次就整页判非法，前端看到的是同一天好几条。
   */
  venue?: Readonly<{
    events: (scope: Readonly<{ month: string; locale: 'zh' | 'en'; asOf: string }>) => readonly MarketCalendarEvent[]
    /**
     * **该问哪几天的规模**（判据在 `optionsExpiryDaysForMonth` 一处）：到期事件日 ∪ 到期表里这个月
     * 有行的日子。日/周档不写事件表，只按事件行问就永远问不到它们（数据在表里、界面看不到）。
     * 必填不给默认：漏了它就是静默少问几天，而不是报错。
     */
    daysForMonth: (month: string, events: readonly MarketCalendarEvent[]) => readonly string[]
    /** 规模四态**原样**取回（判据只在 `readOptionsExpiryPageEntries` 一处，这里不判）。 */
    optionsExpiry: (days: readonly string[]) => readonly MarketCalendarOptionsExpiry[]
  }>
}) {
  const contexts = new Map<string, Context>()
  const now = deps.now ?? Date.now
  const policy = MacroCalendarLinkedQueryPolicy
  const unavailable = (): MarketCalendarPage => ({ state: 'unavailable', failureCode: 'query-unavailable' })
  function deliver(context: Context): MarketCalendarPage {
    let offset = context.offset
    const events: MarketCalendarEvent[] = []
    /**
     * 月级字段必须跟着走：它们是**同一次读**的属性，不是分页的一部分。
     * 以前这里只搬 `events` / `sources`，`dayNotes` / `dayNotesState` / `optionsExpiry` / `dataStartDate`
     * 被整块丢掉，而契约把它们当可选——于是它们静默消失：月格没有短词、也没有「读不到」那句
     * （真机缺陷 2026-11-26）。缺席与「带了个 undefined」是两件事（后者会让校验判整页不可用），
     * 所以逐个字段只在有值时展开。
     */
    const base = { state: 'available' as const, ...context.query, sources: context.sources,
      ...(context.dayNotes === undefined ? {} : { dayNotes: context.dayNotes }),
      ...(context.dayNotesState === undefined ? {} : { dayNotesState: context.dayNotesState }),
      ...(context.optionsExpiry === undefined ? {} : { optionsExpiry: context.optionsExpiry }),
      ...(context.dataStartDate === undefined ? {} : { dataStartDate: context.dataStartDate }) }
    const cursor = randomUUID()
    while (offset < context.events.length && events.length < marketCalendarPublicPolicy.maximumEvents) {
      const next = context.events[offset]!
      if (Buffer.byteLength(JSON.stringify({ ...base, events: [...events, next], nextCursor: cursor })) > marketCalendarPublicPolicy.pageBytes) break
      events.push(next); offset++
    }
    if (offset < context.events.length) {
      if (!events.length) return unavailable()
      while (contexts.size >= policy.maximumContexts) contexts.delete(contexts.keys().next().value!)
      contexts.set(cursor, { ...context, offset })
    }
    const result = { ...base, events, ...(offset < context.events.length ? { nextCursor: cursor } : {}) }
    return isMarketCalendarPage(result, context.query) ? result : unavailable()
  }
  return Object.freeze({
    async queryMonth(input: unknown): Promise<MarketCalendarPage> {
      if (!isMarketCalendarQuery(input)) return { state: 'unavailable', failureCode: 'input-invalid' }
      try {
        const { month, locale, asOf } = input
        const query = { month, locale, asOf }
        for (const [key, context] of contexts) if (now() - context.createdAt >= policy.contextLifetimeMs) contexts.delete(key)
        if (input.cursor) {
          const context = contexts.get(input.cursor)
          if (!context || JSON.stringify(context.query) !== JSON.stringify(query)) return unavailable()
          return deliver(context)
        }
        let official: MacroEconomicCalendarMonthResult
        try { official = deps.official.queryMonth({ month, asOf }) }
        catch { official = { state: 'unavailable', failureCode: 'calendar-query-unavailable' } }
        const events: MarketCalendarEvent[] = []
        const evidenceByEvent = new Map<string, unknown>()
        let sources: readonly MarketCalendarSource[] | undefined
        /** 月级字段：只认第一页那一份（`pages === 1` 时抓，之后不再覆盖）。 */
        let monthLevel: Pick<Context, 'dayNotes' | 'dayNotesState' | 'optionsExpiry' | 'dataStartDate'> = {}
        const seenCursors = new Set<string>(), seenEvents = new Set<string>()
        let cursor: string | undefined
        let pages = 0
        do {
          const request = { ...query, ...(cursor ? { cursor } : {}) }
          const page = await deps.market.queryMonth(request, (event, evidence) => evidenceByEvent.set(event.eventKey, evidence))
          if (!isMarketCalendarPage(page, request) || page.state !== 'available') return unavailable()
          if (sources && JSON.stringify(sources) !== JSON.stringify(page.sources)) return unavailable()
          sources = page.sources
          if (++pages > policy.maximumPages || events.length + page.events.length > policy.maximumEvents) return unavailable()
          if (pages === 1) {
            monthLevel = {
              ...(page.dayNotes === undefined ? {} : { dayNotes: page.dayNotes }),
              ...(page.dayNotesState === undefined ? {} : { dayNotesState: page.dayNotesState }),
              ...(page.optionsExpiry === undefined ? {} : { optionsExpiry: page.optionsExpiry }),
              ...(page.dataStartDate === undefined ? {} : { dataStartDate: page.dataStartDate })
            }
          }
          for (const event of page.events) {
            if (seenEvents.has(event.eventKey)) return unavailable()
            seenEvents.add(event.eventKey)
            const { officialLink: _ignored, ...independent } = event
            events.push(independent)
          }
          cursor = page.nextCursor
          if (cursor && seenCursors.has(cursor)) return unavailable()
          if (cursor) seenCursors.add(cursor)
        } while (cursor)
        /**
         * 到期这一族：整月一次拿齐，按 `eventKey` 去重后并进这一份事件流（**只并在聚合后的这一遍**
         * ——逐页并会让同一行出现在每一页）。三条过滤与契约的页面校验同源，**并进来的事件不许把
         * 整页拖下水**；不过滤的话，一行不合规就整页判非法、读者看到「读取失败」。
         */
        if (deps.venue !== undefined) {
          try {
            for (const event of deps.venue.events({ month, locale, asOf })) {
              if (!isMarketCalendarEvent(event) || !event.scheduledAt.startsWith(`${month}-`)
                || event.sourceObservedAt > asOf || seenEvents.has(event.eventKey)) continue
              seenEvents.add(event.eventKey)
              const { officialLink: _ignored, ...independent } = event
              events.push(independent)
            }
            // **先并事件、再问规模**：到期日来自事件行 ∪ 到期表里这个月有行的天（日/周档没有事件行）。
            const expiryDays = deps.venue.daysForMonth(month, events)
            if (monthLevel.optionsExpiry === undefined && expiryDays.length > 0) {
              const read = deps.venue.optionsExpiry(expiryDays)
              if (read.length > 0) monthLevel = { ...monthLevel, optionsExpiry: read }
            }
          } catch {
            // 补充事件读失败不改这一页的结论：观测页本身是好的，不能因为「多一条没并上」说读不到。
          }
        }
        const candidates = official.state === 'available' && official.asOf === asOf && deps.link
          ? events.map(event => official.events.flatMap(item => {
            const link = deps.link!(item, event, evidenceByEvent.get(event.eventKey))
            return link && link.officialEventKey === item.eventKey && link.officialDetectedAt === item.detectedAt &&
              item.detectedAt <= asOf && isMarketCalendarEvent({ ...event, officialLink: link }) ? [link] : []
          })) : events.map((): MarketCalendarOfficialLink[] => [])
        const projected = events.map((event, index) => {
          const matches = candidates[index]!
          const link = matches.length === 1 ? matches[0] : undefined
          const unique = link && candidates.filter(items => items.some(item => item.officialEventKey === link.officialEventKey)).length === 1
          return unique ? { ...event, officialLink: link } : event
        })
        return deliver({ query, events: projected, sources: sources!, offset: 0, createdAt: now(), ...monthLevel })
      } catch { return unavailable() }
    }
  })
}

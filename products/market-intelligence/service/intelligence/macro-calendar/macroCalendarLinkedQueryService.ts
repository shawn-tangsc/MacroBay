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

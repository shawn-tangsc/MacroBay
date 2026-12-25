import type { MacroEconomicCalendarMonthResult } from '../macro-calendar/macroEconomicCalendarQueryService'
import type { MarketCalendarEvent } from '../contracts/marketCalendarEventContracts'
import type { MacroReleaseReadResult } from '../contracts/macroReleaseReadContracts'
import { isMacroReleaseQuery } from '../contracts/macroReleaseReadContracts'
import type { MarketCalendarPage } from '../contracts/marketCalendarQueryContracts'
import type { MacroReleaseMarketConsensusReader, OfficialPublishedAtLookup } from '../macro-calendar/macroReleaseRowBuilder'
import { buildMacroReleaseRows, buildOfficialPublishedAtLookup } from '../macro-calendar/macroReleaseRowBuilder'

/**
 * 丑牛发布级读口（辰龙技术契约 §2.5 / B4a）：把标准表月读聚合成发布行。
 *
 * - 资格、主测度、四态事实、阈值/分支模板、FOMC 场次聚合与盘口共识都只在 event-watch 判；
 * - `publishedAt` 只从官方日历的已发布事件来；官方读不到时写 `unavailable`，不拿计划时刻顶；
 * - 任一月读不到 → 整个读口回 `unavailable`，不把读不到说成「没有发布」。
 */
export type MacroReleaseMonthReader = (input: Readonly<{
  month: string; locale: 'zh' | 'en'; asOf: string; cursor?: string
}>) => MarketCalendarPage

export type MacroReleaseOfficialMonthReader = (input: Readonly<{
  month: string; asOf: string
}>) => MacroEconomicCalendarMonthResult

export type MacroReleaseReadDeps = Readonly<{
  readMonth: MacroReleaseMonthReader
  readOfficialMonth?: MacroReleaseOfficialMonthReader
  readMarketConsensus?: MacroReleaseMarketConsensusReader
}>

const MAX_MONTH_PAGES = 100
const MAX_MONTH_EVENTS = 5000

function monthsBetween(from: string, to: string): readonly string[] {
  const start = new Date(from)
  const end = new Date(to)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return []
  const months: string[] = []
  let year = start.getUTCFullYear()
  let month = start.getUTCMonth()
  const endYear = end.getUTCFullYear()
  const endMonth = end.getUTCMonth()
  while (year < endYear || (year === endYear && month <= endMonth)) {
    months.push(`${year}-${String(month + 1).padStart(2, '0')}`)
    month += 1
    if (month > 11) { month = 0; year += 1 }
    if (months.length > 120) break
  }
  return months
}

function readMonthEvents(deps: MacroReleaseReadDeps, input: Readonly<{
  month: string; locale: 'zh' | 'en'; asOf: string
}>): readonly MarketCalendarEvent[] | undefined {
  const events: MarketCalendarEvent[] = []
  let cursor: string | undefined
  for (let pages = 0; pages < MAX_MONTH_PAGES; pages += 1) {
    const page = deps.readMonth({
      month: input.month, locale: input.locale, asOf: input.asOf,
      ...(cursor === undefined ? {} : { cursor })
    })
    if (page.state !== 'available') return undefined
    events.push(...page.events)
    if (events.length > MAX_MONTH_EVENTS) return undefined
    cursor = page.nextCursor
    if (cursor === undefined) return events
  }
  return undefined
}

function officialLookupOf(deps: MacroReleaseReadDeps, months: readonly string[], asOf: string):
OfficialPublishedAtLookup {
  if (deps.readOfficialMonth === undefined) return { state: 'unavailable', reason: 'not-wired' }
  const events = []
  try {
    for (const month of months) {
      const result = deps.readOfficialMonth({ month, asOf })
      if (result.state !== 'available') return { state: 'unavailable', reason: 'calendar-unavailable' }
      events.push(...result.events)
    }
  } catch {
    return { state: 'unavailable', reason: 'calendar-unavailable' }
  }
  return buildOfficialPublishedAtLookup(events)
}

export function createMacroReleaseRead(deps: MacroReleaseReadDeps):
(input: unknown) => Promise<MacroReleaseReadResult> {
  return async (input) => {
    if (!isMacroReleaseQuery(input)) return { state: 'unavailable', failureCode: 'input-invalid' }
    const locale = input.locale ?? 'zh'
    const months = monthsBetween(input.from, input.to)
    if (months.length === 0) return { state: 'unavailable', failureCode: 'input-invalid' }
    try {
      const events: MarketCalendarEvent[] = []
      for (const month of months) {
        const monthEvents = readMonthEvents(deps, { month, locale, asOf: input.asOf })
        if (monthEvents === undefined) return { state: 'unavailable', failureCode: 'query-unavailable' }
        events.push(...monthEvents)
      }
      const officialPublishedAt = officialLookupOf(deps, months, input.asOf)
      const releases = await buildMacroReleaseRows({
        events, from: input.from, to: input.to, asOf: input.asOf, locale,
        ...(input.scope === undefined ? {} : { scope: input.scope }),
        officialPublishedAt,
        ...(deps.readMarketConsensus === undefined ? {} : { readMarketConsensus: deps.readMarketConsensus })
      })
      return { state: 'available', asOf: input.asOf, from: input.from, to: input.to, releases }
    } catch {
      return { state: 'unavailable', failureCode: 'query-unavailable' }
    }
  }
}

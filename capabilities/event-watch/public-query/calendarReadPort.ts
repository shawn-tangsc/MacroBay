import type {
  MacroEconomicCalendarMonthResult
} from '../macro-calendar/macroEconomicCalendarQueryService'
import { createMarketCalendarReadSurface, type MarketCalendarBinding } from '../macro-calendar/marketCalendarReadSurface'
import type {
  MarketCalendarFreshness,
  MarketCalendarPage
} from '../contracts/marketCalendarQueryContracts'
import type { UsEquityTradingDayClosures } from '../macro-calendar/usEquityTradingDayClosures'

/**
 * 日历读口（2026-12-21 §4.1.19 ①：从产品 `public-query/publicQueryService.ts` 迁入）。
 *
 * 官方日历（`macroEconomicCalendarQuery`）与标准表市场日历（`marketCalendarQuery`）是两个
 * 来源的读面，装配根各自晚绑定；这里只做转发与统一失败档，不替它们决定数据。
 */
export type MacroEconomicCalendarQuery = Readonly<{
  queryMonth: (input: unknown) => MacroEconomicCalendarMonthResult | Promise<MacroEconomicCalendarMonthResult>
}>

export type CalendarReadPortInput = Readonly<{
  macroEconomicCalendarQuery?: MacroEconomicCalendarQuery
  marketCalendarQuery?: MarketCalendarBinding
}>

export type CalendarReadPort = Readonly<{
  queryMacroEconomicCalendarMonth: (input: {
    month: string; asOf: string; maxEvents?: number
  }) => Promise<MacroEconomicCalendarMonthResult>
  setMacroEconomicCalendarQuery: (query: MacroEconomicCalendarQuery | undefined) => void
  queryMarketCalendarMonth: (input: unknown) => MarketCalendarPage
  setMarketCalendarQuery: (query: MarketCalendarBinding | undefined) => void
  readUsEquityTradingDayClosures: (years: readonly number[]) => UsEquityTradingDayClosures | undefined
  queryMarketCalendarFreshness: () => Promise<MarketCalendarFreshness>
}>

export function createCalendarReadPort(input: CalendarReadPortInput = {}): CalendarReadPort {
  let macroEconomicCalendarQuery = input.macroEconomicCalendarQuery
  const marketCalendar = createMarketCalendarReadSurface(input.marketCalendarQuery)
  return Object.freeze({
    queryMacroEconomicCalendarMonth: async (queryInput) => macroEconomicCalendarQuery?.queryMonth(queryInput) ?? ({
      state: 'unavailable', failureCode: 'calendar-query-unavailable'
    }),
    setMacroEconomicCalendarQuery(query) {
      macroEconomicCalendarQuery = query ?? undefined
    },
    queryMarketCalendarMonth: (queryInput) => marketCalendar.queryMonth(queryInput),
    setMarketCalendarQuery: (query) => marketCalendar.bind(query ?? undefined),
    readUsEquityTradingDayClosures: (years) => marketCalendar.tradingDayClosures(years),
    queryMarketCalendarFreshness: () => marketCalendar.freshness()
  })
}

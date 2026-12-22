import type {
  CalendarBackfillDayInput, CalendarBackfillDayStateResult, CalendarBackfillIdentity,
  CalendarBackfillStateResult,
  ClearMacroEconomicCalendarManualValueInput, ClearMacroEconomicCalendarReleaseTimeInput,
  EventSourceWritesRead,
  MacroCalendarInterpretationInput, MacroCalendarInterpretationView,
  MacroEconomicCalendarManualValueResult, MacroEconomicCalendarReleaseTimeResult,
  MarketCalendarPage, MarketCalendarQuery, MarketCalendarRefreshResult, MarketCalendarScope,
  RequestCalendarBackfillInput, RequestCalendarBackfillResult, RequestTodayBackfillResult,
  SetMacroEconomicCalendarManualValueInput, SetMacroEconomicCalendarReleaseTimeInput
} from '@capabilities/event-watch/browser'
import type { CalendarValueRevisionRead, UnmappedMonthView } from '../read/marketCalendarClient'

export type { CalendarValueRevisionEntry, CalendarValueRevisionRead, UnmappedMonthView } from '../read/marketCalendarClient'
export type { CalendarPushUpcomingView } from '../read/calendarPushUpcomingReadback'
export type { MacroEconomicCalendarMonthResult } from '../read/macroEconomicCalendarClient'

/**
 * 日历渲染层需要的 IPC 端口（结构化最小接口）。
 *
 * 真实客户端仍留在产品 `desktop/shared/ipc/`（本轮不动）：挂载处经 `CalendarClientsProvider`
 * 把产品客户端递进来，能力包只认这里需要的方法与出入参，不 import 产品，也不持有产品 id。
 */
export type CalendarBackfillClientPort = Readonly<{
  requestCalendarBackfill: (input: RequestCalendarBackfillInput) => Promise<RequestCalendarBackfillResult>
  readCalendarBackfillState: (input: Readonly<{ identity: CalendarBackfillIdentity }>) => Promise<CalendarBackfillStateResult>
  requestTodayBackfill: () => Promise<RequestTodayBackfillResult>
  readCalendarBackfillDayState: (input: CalendarBackfillDayInput) => Promise<CalendarBackfillDayStateResult>
}>

export type CalendarReleaseTimeClientPort = Readonly<{
  setReleaseTime: (input: SetMacroEconomicCalendarReleaseTimeInput) => Promise<MacroEconomicCalendarReleaseTimeResult>
  clearReleaseTime: (input: ClearMacroEconomicCalendarReleaseTimeInput) => Promise<MacroEconomicCalendarReleaseTimeResult>
}>

export type CalendarManualValueClientPort = Readonly<{
  setManualValue: (input: SetMacroEconomicCalendarManualValueInput) => Promise<MacroEconomicCalendarManualValueResult>
  clearManualValue: (input: ClearMacroEconomicCalendarManualValueInput) => Promise<MacroEconomicCalendarManualValueResult>
}>

export type CalendarInterpretationClientPort = Readonly<{
  readEventInterpretation: (input: MacroCalendarInterpretationInput) => Promise<MacroCalendarInterpretationView>
  requestEventInterpretation: (input: MacroCalendarInterpretationInput) => Promise<MacroCalendarInterpretationView>
}>

export type CalendarMacroClientPort = CalendarBackfillClientPort & CalendarReleaseTimeClientPort
  & CalendarManualValueClientPort & CalendarInterpretationClientPort

export type CalendarMarketClientPort = Readonly<{
  queryMonth: (input: MarketCalendarQuery) => Promise<MarketCalendarPage>
  refresh: (input: MarketCalendarScope) => Promise<MarketCalendarRefreshResult>
  queryEventSourceWrites: (input: Readonly<{ metricKey: string; scheduledDate: string }>) => Promise<EventSourceWritesRead>
  queryValueRevisions: (input: Readonly<{ countryCode: string; metricKey: string
    periodKey: string; firstScheduledDate: string }>) => Promise<CalendarValueRevisionRead>
  queryUnmappedMonth: (input: Readonly<{ month: string; locale: 'zh-CN' | 'en-US' }>) => Promise<UnmappedMonthView>
}>

/** 发送通道就绪度（由挂载处的「发送就绪」hook 提供，能力包只按同一判据决定是否摆按钮）。 */
export type CalendarPushReadiness =
  | Readonly<{ state: 'unknown' }>
  | Readonly<{ state: 'ready' }>
  | Readonly<{ state: 'unavailable' }>

/** 面板视图里这一块只读的两个字段（来源启停投影）。 */
export type CalendarSourcesPanelView = Readonly<{
  providers: readonly Readonly<{
    sources: readonly Readonly<{ sourceId: string; enabled: boolean }>[]
  }>[]
}>

import type {
  CalendarBackfillDayInput, CalendarBackfillDayStateResult, CalendarBackfillIdentity,
  CalendarBackfillStateResult,
  ClearMacroEconomicCalendarManualValueInput, ClearMacroEconomicCalendarReleaseTimeInput,
  EventSourceWritesRead,
  MacroCalendarInterpretationInput, MacroCalendarInterpretationView,
  MacroEconomicCalendarManualValueResult, MacroEconomicCalendarReleaseTimeResult,
  MacroEconomicCalendarEventView,
  MarketCalendarPage, MarketCalendarQuery, MarketCalendarRefreshResult, MarketCalendarScope,
  RequestCalendarBackfillInput, RequestCalendarBackfillResult, RequestTodayBackfillResult,
  SetMacroEconomicCalendarManualValueInput, SetMacroEconomicCalendarReleaseTimeInput,
  UnmappedCalendarObservation
} from '@capabilities/event-watch/browser'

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

export type CalendarValueRevisionEntry = Readonly<{
  field: string
  valueBefore: string | null
  valueAfter: string | null
  decision: string
  providerId: string
  observedAt: string
}>

/**
 * 数值修订审计读口的四态：有记录 / 没有记录 / 读不到 / 端口未通。
 * 与产品客户端边界的四态一致，界面不合并其中任何两态。
 */
export type CalendarValueRevisionRead =
  | Readonly<{ state: 'recorded'; revisions: readonly CalendarValueRevisionEntry[]
    byField: Readonly<Record<string, readonly CalendarValueRevisionEntry[]>>
    updatedAt: string | null; latestWriteProviderId: string | null }>
  | Readonly<{ state: 'not-recorded' }>
  | Readonly<{ state: 'unreadable' }>
  | Readonly<{ state: 'unavailable'; reasonCode: 'query-input-invalid' | 'query-unavailable' }>

export type UnmappedMonthView =
  | Readonly<{ state: 'available'; items: readonly UnmappedCalendarObservation[]; undated: number; superseded: number }>
  | Readonly<{ state: 'unavailable' }>

export type CalendarMarketClientPort = Readonly<{
  queryMonth: (input: MarketCalendarQuery) => Promise<MarketCalendarPage>
  refresh: (input: MarketCalendarScope) => Promise<MarketCalendarRefreshResult>
  queryEventSourceWrites: (input: Readonly<{ metricKey: string; scheduledDate: string }>) => Promise<EventSourceWritesRead>
  queryValueRevisions: (input: Readonly<{ countryCode: string; metricKey: string
    periodKey: string; firstScheduledDate: string }>) => Promise<CalendarValueRevisionRead>
  queryUnmappedMonth: (input: Readonly<{ month: string; locale: 'zh-CN' | 'en-US' }>) => Promise<UnmappedMonthView>
}>

/** 看板日历源行读口的月读结果（产品 IPC 客户端只提供结构部分）。 */
export type MacroEconomicCalendarMonthResult =
  | { state: 'available'; asOf: string; events: readonly MacroEconomicCalendarEventView[] }
  | { state: 'unavailable'; failureCode: string }

/** 「手动触发丑牛播报」的接口形状（真客户端仍留产品）。 */
export type CalendarPushUpcomingView =
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'sent'; channels: readonly string[] }>
  | Readonly<{ state: 'failed'; reasonCode?: string }>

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

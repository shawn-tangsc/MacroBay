import { calendarOfficialFeedsProjectionPort } from '../application/officialCalendarAvailability'
import { createCalendarReadPort, type MacroEconomicCalendarQuery } from './calendarReadPort'
import type { MarketCalendarBinding } from '../macro-calendar/marketCalendarReadSurface'
import type { MacroCalendarRepository } from '../macro-calendar/macroCalendarRepository'
import type { MacroEconomicCalendarQueryService } from '../macro-calendar/macroEconomicCalendarQueryService'
import type { PolicyPathFactStore } from '@capabilities/macro-research'
import type { PolicyPathObservationStore } from '@capabilities/macro-research'
import type { PolicyPathMarketLinkStore } from '@capabilities/macro-research'
import type { MacroReleaseReadResult } from '../contracts/macroReleaseReadContracts'
import type {
  CalendarBroadcastEvidenceInput,
  CalendarInternalEvidence,
  CalendarInternalEvidenceReadPort,
  CalendarInterpretationEvidenceInput
} from '../contracts/calendarInternalEvidenceContracts'
import type { ZodiacHallWriter } from '../macro-calendar/zodiacHallIndex'

/** event-watch 日历后端对 macro-research 暴露的同进程句柄（政策路径存储与分析/查询共用同一个库句柄）。 */
export type EventWatchCalendarBackendHandle = Readonly<{
  repository: MacroCalendarRepository
  policyPathFacts: PolicyPathFactStore
  policyPathObservations: PolicyPathObservationStore
  policyPathMarketLinks: PolicyPathMarketLinkStore
  calendarQueryService: MacroEconomicCalendarQueryService
  zodiacHallWriter: ZodiacHallWriter
  /** 日历库句柄：情绪期权偏斜/到期快照与工作日志正文读取共用同一份连接。 */
  database: import('node:sqlite').DatabaseSync
  writeLayer: import('../macro-calendar/calendarStandardWriteLayer').CalendarStandardWriteLayer
}>

let boundCalendarBackend: EventWatchCalendarBackendHandle | undefined

/** 日历运行时 `start()` 建好后端后绑定；`undefined` 只供用例/热重配清理。 */
export function configureEventWatchCalendarBackend(
  input: EventWatchCalendarBackendHandle | undefined
): void {
  boundCalendarBackend = input
}

/**
 * event-watch 的进程内公开读口（manifest `readPorts` 指向这里）。
 *
 * - `calendarOfficialFeeds`：官方日历 feeds 投影（data-sources 源目录投影需要）；
 * - `queryMarketCalendarMonth`：标准表市场日历的月读口（macro-research / 其它能力经
 *   `ports.readPorts.get('event-watch')` 取）；晚绑定由日历装配根 `wireCalendarReadings` 完成，
 *   未绑定时回 `unavailable`，不把「没接线」说成「本月没有」。
 */
const calendarReadPort = createCalendarReadPort()
let boundRefreshNow: ((input: Readonly<{ timeoutMs: number }>) => Promise<unknown>) | undefined
let boundMacroReleaseRead: ((input: unknown) => Promise<MacroReleaseReadResult>) | undefined
let boundInternalEvidence: CalendarInternalEvidenceReadPort | undefined

/** 源档案/开关变化后由 data-sources 经读口转给日历运行时的三个动作。 */
export type EventWatchSourceWatchPort = Readonly<{
  refreshSourceToggles: () => void
  onSourceEnabledChanged: (sourceId: string) => void
  syncCalendarSchedules: () => Promise<void>
}>

let boundSourceWatch: EventWatchSourceWatchPort | undefined

export function configureEventWatchSourceWatchPort(port: EventWatchSourceWatchPort | undefined): void {
  boundSourceWatch = port
}

/** 装配根绑定标准表市值日历月读口；传 `undefined` 只供用例清理。 */
export function configureEventWatchReadPorts(
  input: Readonly<{
    marketCalendarQuery?: MarketCalendarBinding
    macroEconomicCalendarQuery?: MacroEconomicCalendarQuery
    macroReleaseRead?: (input: unknown) => Promise<MacroReleaseReadResult>
  }> | undefined
): void {
  calendarReadPort.setMarketCalendarQuery(input?.marketCalendarQuery)
  calendarReadPort.setMacroEconomicCalendarQuery(input?.macroEconomicCalendarQuery)
  boundMacroReleaseRead = input?.macroReleaseRead
}

/** 日历补跑命令（briefing 的「立刻采集」）：由日历装配根晚绑定；未绑定时如实回失败码。 */
export function configureEventWatchCalendarCommands(
  input: Readonly<{ refreshNow?: (input: Readonly<{ timeoutMs: number }>) => Promise<unknown> }> | undefined
): void {
  boundRefreshNow = input?.refreshNow
}

/** 内部分析证据读口（§9.45.4）：装配根晚绑定解读信封重建校验与播报快照读口；传 undefined 供用例清理。 */
export function configureEventWatchInternalEvidencePort(port: CalendarInternalEvidenceReadPort | undefined): void {
  boundInternalEvidence = port
}

function internalEvidenceUnavailable(sourceRef: string): CalendarInternalEvidence {
  return Object.freeze({
    sourceRef, status: 'unavailable', reason: 'archive-unavailable', title: null, publishedAt: null,
    fetchedAt: new Date().toISOString(), content: null, data: null
  })
}

async function readInternalEvidence<TInput>(
  sourceRef: string,
  read: ((input: TInput) => CalendarInternalEvidence | Promise<CalendarInternalEvidence>) | undefined,
  input: TInput
): Promise<CalendarInternalEvidence> {
  if (read === undefined) return internalEvidenceUnavailable(sourceRef)
  try {
    return await read(input)
  } catch {
    return internalEvidenceUnavailable(sourceRef)
  }
}

export const eventWatchReadPorts = Object.freeze({
  calendarOfficialFeeds: calendarOfficialFeedsProjectionPort(),
  queryMacroEconomicCalendarMonth: calendarReadPort.queryMacroEconomicCalendarMonth,
  queryMarketCalendarMonth: calendarReadPort.queryMarketCalendarMonth,
  queryMarketCalendarFreshness: calendarReadPort.queryMarketCalendarFreshness,
  readUsEquityTradingDayClosures: calendarReadPort.readUsEquityTradingDayClosures,
  /** 辰龙发布级读口（§2.5 / B4a）：未绑定时回 unavailable，不把未接线说成「没有发布」。 */
  queryMacroReleases: (input: unknown): Promise<MacroReleaseReadResult> =>
    boundMacroReleaseRead === undefined
      ? Promise.resolve({ state: 'unavailable', failureCode: 'query-unavailable' } as const)
      : boundMacroReleaseRead(input),
  /** 内部分析证据读口（we-media 开单/初读只读核证据）：未绑定时回 unavailable/archive-unavailable。 */
  readCalendarInterpretationEvidence: (input: CalendarInterpretationEvidenceInput): Promise<CalendarInternalEvidence> =>
    readInternalEvidence(
      `calendar-interpretation:${input.eventKey}:${input.dataKey}:${input.locale}`,
      boundInternalEvidence?.readCalendarInterpretationEvidence, input),
  readCalendarBroadcastEvidence: (input: CalendarBroadcastEvidenceInput): Promise<CalendarInternalEvidence> =>
    readInternalEvidence(
      `calendar-broadcast:${input.eventKey}:${input.scheduledAt}`,
      boundInternalEvidence?.readCalendarBroadcastEvidence, input),
  calendarCommands: Object.freeze({
    refreshNow: (input: Readonly<{ timeoutMs: number }>) =>
      boundRefreshNow === undefined
        ? Promise.resolve({ state: 'failed', failureCode: 'host-hook-missing' } as const)
        : boundRefreshNow(input)
  }),
  /** 政策路径（macro-research）与事件解读共用日历库，经此句柄取同一份存储。 */
  calendarBackend: () => boundCalendarBackend,
  sourceWatch: Object.freeze({
    refreshSourceToggles: () => boundSourceWatch?.refreshSourceToggles(),
    onSourceEnabledChanged: (sourceId: string) => boundSourceWatch?.onSourceEnabledChanged(sourceId),
    syncCalendarSchedules: () => boundSourceWatch?.syncCalendarSchedules() ?? Promise.resolve()
  })
})

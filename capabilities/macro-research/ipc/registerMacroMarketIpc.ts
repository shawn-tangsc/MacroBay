import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import {
  isMacroMarketSnapshotQuery,
  macroMarketSnapshotPublicPolicy,
  parseMacroMarketSnapshot,
  type MacroMarketSnapshotView
} from '@capabilities/market-watch/browser'
import {
  dashboardFeedStatusPublicPolicy,
  isDashboardFeedStatusQuery,
  parseDashboardFeedStatus
} from '@capabilities/market-watch/browser'
import type { DashboardFeedStatusQuery } from '@capabilities/market-watch/browser'
import type { MacroMarketSnapshot, MacroMarketStore } from '@capabilities/market-watch'
import {
  OX_DIVISION_IPC_METHODS,
  createOxDivisionIpcHandler,
  wireInterpretationBodyReader
} from '@capabilities/event-watch'
import { wireWorkLogBodyReader } from '@platform/agent-hall/read/workLogBodyResolver'
import { analysisBodyOf, type AnalysisBodyReader } from '@platform/ai/analysis-run/store/bodyRead'
import { createMacroSeriesReadingsQuery } from '../macro-rates/macroSeriesReadingsQuery'
import {
  isMacroSeriesReadingsInput,
  macroSeriesReadingsPublicPolicy,
  type MacroSeriesReadingsResultDto
} from '../contracts/macroSeriesReadingsContracts'
import type { OxDivisionMemberStore } from '@capabilities/event-watch'

/**
 * Read-only door for the macro-market snapshot. The stored series come from the snapshot query;
 * `readiness` supplies the one fact the store cannot know — whether the source is enabled and
 * keyed — so the dashboard can tell "waiting for the first collection" from "switched off".
 */
export type MacroMarketSnapshotIpcQuery = Readonly<{
  snapshot: (input?: { dollarSourceId?: string }) => MacroMarketSnapshot
  readiness: () => Promise<Readonly<{ enabled: boolean; hasCredential: boolean }>>
}>

/**
 * The handler validates the empty request, re-parses the service's own snapshot through the
 * product boundary, and collapses every failure to `unavailable`.
 */
export function registerMacroMarketIpc(
  productId: string,
  register: ProductIpcRegistrar,
  /**
   * 宏观市场快照的读口。统一装配下这条通道由 market-watch 能力自注册，产品过渡装配只保留
   * 下面的只读附加口时传 `undefined`，不再重复注册同一通道。
   */
  query: MacroMarketSnapshotIpcQuery | undefined,
  /** 顺带登记同一产品的只读读口（保留了旧入口的形状，装配方决定给哪些）。 */
  readOnly: Readonly<{
    feedStatus?: DashboardFeedStatusQuery
    workLog?: unknown
    oxDivision?: Pick<OxDivisionMemberStore, 'list'>
    /** 解读表所在的库（日历库）：殿行展开正文要跨库读。 */
    interpretationCalendarDatabase?: Parameters<typeof wireInterpretationBodyReader>[1]
    /** 分析库读口（`getSummaryForRun` + `getRun`）。 */
    analysisReader?: AnalysisBodyReader
    /** 日频读数（信用利差 / 逆回购 / 日元）。 */
    macroSeriesStore?: Pick<MacroMarketStore, 'recent'>
  }> = {}
): void {
  if (query !== undefined) {
    register(productId, macroMarketSnapshotPublicPolicy.method, async payload => {
      try {
        if (!isMacroMarketSnapshotQuery(payload)) return unavailable()
        const snapshot = query.snapshot(payload)
        const readiness = await query.readiness()
        return parseMacroMarketSnapshot({
          ...snapshot,
          source: { enabled: readiness?.enabled === true, hasCredential: readiness?.hasCredential === true }
        }) ?? unavailable()
      } catch {
        return unavailable()
      }
    })
  }
  if (readOnly.feedStatus !== undefined) registerDashboardFeedStatusIpc(productId, register, readOnly.feedStatus)
  if (readOnly.workLog !== undefined && readOnly.interpretationCalendarDatabase !== undefined) {
    wireInterpretationBodyReader(
      readOnly.workLog as unknown as Parameters<typeof wireInterpretationBodyReader>[0],
      readOnly.interpretationCalendarDatabase)
  }
  if (readOnly.workLog !== undefined && readOnly.analysisReader !== undefined) {
    const analysisReader = readOnly.analysisReader
    wireWorkLogBodyReader(
      readOnly.workLog as unknown as Parameters<typeof wireWorkLogBodyReader>[0],
      (runId, options) => analysisBodyOf(analysisReader, runId, options))
  }
  if (readOnly.oxDivision !== undefined) {
    register(productId, OX_DIVISION_IPC_METHODS.members, createOxDivisionIpcHandler(readOnly.oxDivision))
  }
  if (readOnly.macroSeriesStore !== undefined) {
    const readings = createMacroSeriesReadingsQuery({ store: readOnly.macroSeriesStore })
    register(productId, macroSeriesReadingsPublicPolicy.method, async payload => {
      try {
        if (!isMacroSeriesReadingsInput(payload)) {
          return { state: 'unavailable', series: '', reasonCode: 'invalid-input' } as const
        }
        return dailyClosesOnly(readings.recent(payload))
      } catch {
        return { state: 'unavailable', series: '', reasonCode: 'read-failed' } as const
      }
    })
  }
}

function unavailable(): MacroMarketSnapshotView {
  return Object.freeze({ state: 'unavailable' as const })
}

export function registerDashboardFeedStatusIpc(
  productId: string,
  register: ProductIpcRegistrar,
  query: Pick<DashboardFeedStatusQuery, 'status'>
): void {
  register(productId, dashboardFeedStatusPublicPolicy.method, async payload => {
    try {
      if (!isDashboardFeedStatusQuery(payload)) return feedStatusUnavailable()
      return parseDashboardFeedStatus({ state: 'available', sources: await query.status() }) ?? feedStatusUnavailable()
    } catch {
      return feedStatusUnavailable()
    }
  })
}

function feedStatusUnavailable() {
  return Object.freeze({ state: 'unavailable' as const, reason: 'notes-unreadable' as const })
}

/**
 * **只认 UTC 0 点那条当日收盘**：按 `recent` 取最近 N 条会把盘中 15 分钟 bar 当成昨日收盘。
 * 日频读数的入口只放行数据日（`atMs` 落在 UTC 0 点）的行；过滤后一条不剩 → `no-readings`。
 */
export function dailyClosesOnly(result: MacroSeriesReadingsResultDto): MacroSeriesReadingsResultDto {
  if (result.state !== 'available') return result
  const closes = (result.readings as readonly (Readonly<{ date: string; value: number }> & { atMs?: number })[])
    .filter((reading) => typeof reading.atMs === 'number' && reading.atMs % 86_400_000 === 0)
    .map((reading) => ({ date: reading.date, value: reading.value }))
  return closes.length === 0
    ? { state: 'unavailable', series: result.series, reasonCode: 'no-readings' }
    : { state: 'available', series: result.series, readings: closes }
}

import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import {
  isMacroMarketSnapshotQuery,
  macroMarketSnapshotPublicPolicy,
  parseMacroMarketSnapshot,
  type MacroMarketSnapshotView
} from '../../../../contracts/macro/macroMarketSnapshotContracts'
import {
  dashboardFeedStatusPublicPolicy,
  isDashboardFeedStatusQuery,
  parseDashboardFeedStatus
} from '../../../../contracts/macro/dashboardFeedStatusContracts'
import type { DashboardFeedStatusQuery } from '../dashboardFeedStatusQuery'
import type { MacroMarketSnapshot } from '../macroMarketSnapshotQuery'
import type { WorkLogStore } from '../../store/workLogStore'
import { wireInterpretationBodyReader } from '../../store/workLogInterpretationBody'
import { wireAnalysisBodyReader } from '../../store/workLogAnalysisBody'
import type { AnalysisBodyReader } from '../../analysis/analysisBodyRead'
import { createMacroSeriesReadingsQuery } from '../../macro-rates/macroSeriesReadingsQuery'
import {
  isMacroSeriesReadingsInput,
  macroSeriesReadingsPublicPolicy,
  type MacroSeriesReadingsResultDto
} from '../../../../contracts/macro/macroSeriesReadingsContracts'
import { registerWorkLogIpc } from '../../ipc/registerWorkLogIpc'
import { registerOxDivisionIpc } from '../../ipc/registerOxDivisionIpc'
import type { OxDivisionMemberStore } from '../../macro-calendar/oxDivisionMemberStore'

const productId = 'market-intelligence'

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
 * product boundary, and collapses every failure to `unavailable` — the dashboard must show 未接入
 * rather than a stale or invented level.
 */
export function registerMacroMarketIpc(
  register: ProductIpcRegistrar,
  query: MacroMarketSnapshotIpcQuery,
  /** 顺带登记同一产品的只读读口（放在这里是为了让 `bootstrap.ts` 不因新增一行越过体积基线）。 */
  readOnly: Readonly<{ feedStatus?: DashboardFeedStatusQuery; workLog?: Pick<WorkLogStore, 'list' | 'detail' | 'statusSummary' | 'completeness'>
    oxDivision?: Pick<OxDivisionMemberStore, 'list'>
    /** 值班条只读读口（平台 ChannelDispatchRunRepository）。 */
    channelDispatchDuty?: import('../../ipc/registerWorkLogIpc').ChannelDispatchDutyPort
    /** 解读表所在的库（日历库）：殿行展开正文要跨库读。 */
    interpretationCalendarDatabase?: Parameters<typeof wireInterpretationBodyReader>[1]
    /** 分析库读口（`getSummaryForRun` + `getRun`）：殿详情展开「这次分析写了什么」。 */
    analysisReader?: AnalysisBodyReader
    /** 日频读数（信用利差 / 逆回购 / 日元）：资金面卡「外部资金条件」那一块读它。 */
    macroSeriesStore?: Pick<import('../../macro-market/macroMarketStore').MacroMarketStore, 'recent'> }> = {}
): void {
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
  if (readOnly.feedStatus !== undefined) registerDashboardFeedStatusIpc(register, readOnly.feedStatus)
  if (readOnly.workLog !== undefined) registerWorkLogIpc(register, readOnly.workLog, readOnly.channelDispatchDuty)
  if (readOnly.workLog !== undefined && readOnly.interpretationCalendarDatabase !== undefined) {
    wireInterpretationBodyReader(
      readOnly.workLog as unknown as Parameters<typeof wireInterpretationBodyReader>[0],
      readOnly.interpretationCalendarDatabase)
  }
  /**
   * 殿详情的「分析」正文与「触发来源」（Chief 2026-12-12）：用户问「你的一大段内容呢」。
   * 有读口没有调用方等于没有——这里就是那个调用方。
   */
  if (readOnly.workLog !== undefined && readOnly.analysisReader !== undefined) {
    wireAnalysisBodyReader(
      readOnly.workLog as unknown as Parameters<typeof wireAnalysisBodyReader>[0],
      readOnly.analysisReader)
  }
  if (readOnly.oxDivision !== undefined) registerOxDivisionIpc(register, readOnly.oxDivision)
  /**
   * 日频读数的只读口（用户 2026-12-13）：资金面卡的「外部资金条件」按序列取最近 N 条。
   * 三态原样返回（available / no-readings / read-failed），不在这里把「没有」写成空数组。
   */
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

/**
 * The door behind the 来源状态 strip's per-feed lines. It answers with the reader's own switches (the
 * profile and the credential store) plus the collection's own verdict, and re-parses its own answer
 * through the public boundary — so a source that is not configured, not enabled, or has just failed
 * reaches the strip as that, and never as a working source.
 */
export function registerDashboardFeedStatusIpc(
  register: ProductIpcRegistrar,
  query: Pick<DashboardFeedStatusQuery, 'status'>
): void {
  register('market-intelligence', dashboardFeedStatusPublicPolicy.method, async payload => {
    try {
      if (!isDashboardFeedStatusQuery(payload)) return feedStatusUnavailable()
      return parseDashboardFeedStatus({ state: 'available', sources: await query.status() }) ?? feedStatusUnavailable()
    } catch {
      return feedStatusUnavailable()
    }
  })
}

function feedStatusUnavailable() {
  // 走到这里的 throw 来自查询内部（目前只剩 notes 读取这条路径），码只给诊断用。
  return Object.freeze({ state: 'unavailable' as const, reason: 'notes-unreadable' as const })
}

/**
 * **只认 UTC 0 点那条当日收盘**（Chief 2026-12-12 指出）：`usd-jpy` 这个键上同时躺着盘中
 * 15 分钟 bar 与 FRED 日线，按 `recent` 取最近 N 条会把 17:17 的盘中价当成「昨日收盘」。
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

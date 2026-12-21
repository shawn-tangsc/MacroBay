import type { CrossAssetRange, CrossAssetSnapshot } from '../contracts/crossAssetObservationContracts'
import { parseCrossAssetSnapshot } from '../contracts/crossAssetObservationContracts'
import {
  isDashboardFeedStatusQuery, parseDashboardFeedStatus, type DashboardFeedStatusView
} from '../contracts/dashboardFeedStatusContracts'
import {
  crossAssetNotWired, crossAssetRejected, crossAssetThrew, readCrossAssetFailure, recordCrossAssetFailure,
  type CrossAssetFailureReason
} from './crossAssetFailureReason'
import type { MarketDivergenceResult } from '../contracts/marketDivergence'
import { divergenceUnavailable } from '../contracts/marketDivergence'
import { queryMarketDivergenceAsync, type DivergenceLegReader } from '../divergence/marketDivergenceQuery'
import type { MacroMarketSnapshot } from '../macro-market/macroMarketSnapshotQuery'
import { configuredMarketWatchReads } from '../analysis/marketStateSnapshot'
import { queryMarketDivergenceFromReadPorts } from './divergenceReadPortQuery'
import { configuredMarketWatchReadPortLookup } from './marketWatchReadRuntime'
import { marketWatchRetentionStores } from './marketWatchRetentionPorts'
import { queryMarketWatchModuleSignals } from '../signals/marketWatchSignalProducers'

/**
 * market-watch 的公开读口（§4.1.19 ①）：跨资产快照、背离、美元/黄金宏观市场快照、看板来源状态。
 *
 * 读口实例不做成可导出的 setter——晚绑定的实例统一由
 * `configureMarketWatchRuntime(ports)` 的 `reads` 一次注入（平台装配只注入一次）。
 * 这里只提供稳定的公开入口：没注入时 fail closed，不把「未接线 / 抛错 / 校验拒 / 读到了」
 * 合并成一个空值；失败原因始终记在 `crossAssetFailureReason.ts` 那一处。
 */
export type QueryCrossAssetSnapshotInput = Readonly<{
  range: CrossAssetRange
  asOf: string
  knowledgeAt: string
}>

export async function queryCrossAssetSnapshot(input: QueryCrossAssetSnapshotInput): Promise<CrossAssetSnapshot | undefined> {
  const reads = configuredMarketWatchReads()
  if (reads === undefined) {
    recordCrossAssetFailure(crossAssetNotWired())
    return undefined
  }
  let raw: CrossAssetSnapshot | undefined
  try {
    raw = await reads.queryCrossAssetSnapshot(input)
  } catch (error) {
    recordCrossAssetFailure(crossAssetThrew(error))
    return undefined
  }
  if (raw === undefined) {
    const recorded = reads.getCrossAssetQueryFailure?.() ?? readCrossAssetFailure()
    if (recorded === null) recordCrossAssetFailure(crossAssetNotWired())
    return undefined
  }
  const rejection: { field?: string } = {}
  const parsed = parseCrossAssetSnapshot(raw, rejection)
  recordCrossAssetFailure(parsed ? null : crossAssetRejected(rejection.field))
  return parsed
}

export function getCrossAssetQueryFailure(): CrossAssetFailureReason | null {
  const reads = configuredMarketWatchReads()
  if (reads?.getCrossAssetQueryFailure !== undefined) return reads.getCrossAssetQueryFailure()
  return readCrossAssetFailure()
}

/** 本能力进程内读口聚合对象（manifest `readPorts` 指向这里，供其他能力 `ports.readPorts.get('market-watch')` 取用）。 */
export const marketWatchReadPorts = Object.freeze({
  queryCrossAssetSnapshot,
  getCrossAssetQueryFailure,
  queryMarketDivergence,
  queryMacroMarketSnapshot,
  dashboardFeedStatus,
  /** 保留期目标（`retain-market-history` 作业晚取）：调用时才读当前已登记的 store 与缺站原因。 */
  retentionStores: marketWatchRetentionStores,
  /** 本能力自建的模块信号 producer 查询（平台/分析扫描经 readPorts 取，不再由产品注入）。 */
  queryModuleSignals: queryMarketWatchModuleSignals
})

/**
 * 背离规则本体：六条腿的读取器由平台查询分发拼好后传入（各腿归各自能力），这里不反向 import 它们。
 */
export async function queryMarketDivergence(input: Readonly<{
  asOf: string
  read?: DivergenceLegReader
}>): Promise<MarketDivergenceResult> {
  if (input.read !== undefined) return queryMarketDivergenceAsync({ asOf: input.asOf, read: input.read })
  const lookup = configuredMarketWatchReadPortLookup()
  if (lookup !== undefined) return queryMarketDivergenceFromReadPorts(lookup, { asOf: input.asOf })
  // 过渡：旧路径此刻只由 `configureMarketWatchAnalysisPorts` 注入了 reads，没有统一 readPorts
  // 查找口；用它自己那份背离读取器兜底，别把明明已接的读口答成 all-legs-missing。
  const legacyRead = configuredMarketWatchReads()?.queryMarketDivergence
  if (legacyRead !== undefined) return legacyRead({ asOf: input.asOf })
  return divergenceUnavailable('all-legs-missing')
}

export function queryMacroMarketSnapshot(): MacroMarketSnapshot | undefined {
  try {
    return configuredMarketWatchReads()?.queryMacroMarketSnapshot()
  } catch {
    return undefined
  }
}

/** 看板来源状态（`intelligence.macro.dashboardFeedStatus.query` 的读口）：只接 `{}`，失败按读不到。 */
export async function dashboardFeedStatus(payload: unknown = {}): Promise<DashboardFeedStatusView> {
  if (!isDashboardFeedStatusQuery(payload)) return feedStatusUnavailable()
  try {
    const query = configuredMarketWatchReads()?.dashboardFeedStatus
    if (query === undefined) return feedStatusUnavailable()
    return parseDashboardFeedStatus({ state: 'available', sources: await query.status() }) ?? feedStatusUnavailable()
  } catch {
    return feedStatusUnavailable()
  }
}

function feedStatusUnavailable(): DashboardFeedStatusView {
  return Object.freeze({ state: 'unavailable' as const, reason: 'notes-unreadable' as const })
}

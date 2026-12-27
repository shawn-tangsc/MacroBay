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
import { readPriceBasisSnapshot, readPriceSeries, readSigma20d } from './priceBasisReads'
import { readMacroMarketSeries } from './macroMarketSeriesReads'
import { readIndexPriceSeries } from './indexPriceSeriesReads'
import { queryCoingeckoGlobalSeries } from './coingeckoGlobalSeriesReads'
import { readMarketWatchBtcDayClose } from './marketWatchRuntimeAccess'
import { queryMarketWatchModuleSignals } from '../signals/marketWatchSignalProducers'
import { getBoundPriceCandlesAccess } from '../tools/priceCandlesTool'
import type { EquityQuoteResult } from '../market-candles/usEquityQuote'
import {
  readCryptoSpotLivePrice,
  readCryptoSpotPriceAt,
  readUsEquityLivePrice,
  readUsEquityPriceAt
} from './instrumentPriceReads'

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

/** 美股个股报价的公开读口：与工具共用同一条已绑定的按需数据链；未接线返回 undefined。 */
export async function queryUsEquityQuote(symbol: string): Promise<EquityQuoteResult | undefined> {
  const access = getBoundPriceCandlesAccess()
  if (access === undefined) return undefined
  return access.quote(symbol)
}

/** 本能力进程内读口聚合对象（manifest `readPorts` 指向这里，供其他能力 `ports.readPorts.get('market-watch')` 取用）。 */
export const marketWatchReadPorts = Object.freeze({
  queryCrossAssetSnapshot,
  getCrossAssetQueryFailure,
  queryMarketDivergence,
  queryUsEquityQuote,
  readUsEquityPriceAt,
  readUsEquityLivePrice,
  readCryptoSpotPriceAt,
  readCryptoSpotLivePrice,
  queryMacroMarketSnapshot,
  dashboardFeedStatus,
  /** 保留期目标（`retain-market-history` 作业晚取）：调用时才读当前已登记的 store 与缺站原因。 */
  retentionStores: marketWatchRetentionStores,
  /** 本能力自建的模块信号 producer 查询（平台/分析扫描经 readPorts 取，不再由产品注入）。 */
  queryModuleSignals: queryMarketWatchModuleSignals,
  /** 某一天（UTC）的 BTC 收盘读口（情绪合并卡用）：读能力自建的跨资产 store。 */
  readBtcDayClose: readMarketWatchBtcDayClose,
  /** 酉鸡新档价格基（现货）：24h/7d 价格序列与高低、21 根 UTC 日收盘→σ、成交量。 */
  readPriceSeries,
  readSigma20d,
  readPriceBasisSnapshot,
  /** 宏观行情序列（美元真值/合成、黄金）：读本能力自建宏库，只读原值。 */
  readMacroMarketSeries,
  /** 纳指（NDX/QQQ）价格级序列：读已采集的跨资产 store，代理/真指数如实标。 */
  readIndexPriceSeries,
  /** CoinGecko 全球读数时间序列（总市值 / BTC 市占率）：读本能力自有 10 分钟序列库。 */
  queryCoingeckoGlobalSeries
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

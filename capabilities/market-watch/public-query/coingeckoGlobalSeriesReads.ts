import {
  COINGECKO_GLOBAL_SOURCE_ID,
  type CoingeckoGlobalSeriesPoint, type CoingeckoGlobalSeriesQuery,
  type CoingeckoGlobalSeriesResult, type CoingeckoGlobalSeriesUnavailableReason
} from '../contracts/coingeckoGlobalSeriesContracts'
import { marketWatchCoingeckoGlobalSeriesStore } from './marketWatchRuntimeAccess'

/**
 * CoinGecko 全球读数时间序列读口（行情带「加密总市值 / BTC 市占率」冻结来源）。
 *
 * 只读本能力自建的 `coingecko-global-series.sqlite`；闭区间 `[from, to]`，按 `at` 升序。
 * 三态分开：`available`（窗内有行）/ `empty`（已接线、窗内确实没有行）/ `unavailable`（未接线、
 * 查询不合法或存储读不了，带原因）。缺值字段为 null，不补 0、不插值。
 */
function boundMs(value: string | number): number | undefined {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : undefined
  if (typeof value !== 'string' || value.trim() === '') return undefined
  const ms = Date.parse(value)
  return Number.isFinite(ms) && ms >= 0 ? ms : undefined
}

function unavailable(reason: CoingeckoGlobalSeriesUnavailableReason): CoingeckoGlobalSeriesResult {
  return Object.freeze({ state: 'unavailable' as const, sourceId: COINGECKO_GLOBAL_SOURCE_ID, reason })
}

export function queryCoingeckoGlobalSeries(input: CoingeckoGlobalSeriesQuery): CoingeckoGlobalSeriesResult {
  if (input === null || typeof input !== 'object') return unavailable('invalid-query')
  const fromMs = boundMs(input.from)
  const toMs = boundMs(input.to)
  if (fromMs === undefined || toMs === undefined || fromMs > toMs) return unavailable('invalid-query')
  const store = marketWatchCoingeckoGlobalSeriesStore()
  if (store === undefined) return unavailable('not-wired')
  try {
    const rows = store.readSeries({ fromMs, toMs })
    if (rows.length === 0) {
      return Object.freeze({ state: 'empty' as const, sourceId: COINGECKO_GLOBAL_SOURCE_ID, points: Object.freeze([]) })
    }
    const points: CoingeckoGlobalSeriesPoint[] = rows.map(row => Object.freeze({
      at: new Date(row.observedAtMs).toISOString(),
      totalMarketCapUsd: row.totalMarketCapUsd,
      btcDominancePct: row.btcDominancePct,
      marketCapChange24hPct: row.marketCapChange24hPct
    }))
    return Object.freeze({
      state: 'available' as const,
      sourceId: COINGECKO_GLOBAL_SOURCE_ID,
      points: Object.freeze(points)
    })
  } catch {
    return unavailable('storage-unavailable')
  }
}

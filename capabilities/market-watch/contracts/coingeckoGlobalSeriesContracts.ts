/**
 * CoinGecko 全球读数时间序列读口契约（行情带「加密总市值 / BTC 市占率」两格的冻结数据来源）。
 *
 * 源：已有 `coingecko-market`（`/api/v3/global`，每 10 分钟一轮），不新增源、不新增外呼。
 * 序列落 `coingecko-global-series.sqlite`（market-watch 自建，7 天保留）：一行 = 一次采集，
 * `at` 是源 `updated_at` 归一化的 UTC 时刻。**不进酉鸡 08:00 判断输入**（只作行情带背景）。
 */
export const COINGECKO_GLOBAL_SOURCE_ID = 'coingecko-market' as const

export type CoingeckoGlobalSeriesPoint = Readonly<{
  /** 源 `updated_at` 归一化后的 UTC ISO 时刻。 */
  at: string
  /** 总市值（USD）；这次采集没给就是 null（不写 0）。 */
  totalMarketCapUsd: number | null
  /** BTC 市占率（百分数，0–100）；没给就是 null。 */
  btcDominancePct: number | null
  /** 源自己的 24h 总市值变化百分数（可选；口径只作参考，冻结算变化用序列首尾差）。 */
  marketCapChange24hPct: number | null
}>

export type CoingeckoGlobalSeriesQuery = Readonly<{
  /** ISO 时刻字符串或 UTC 毫秒；闭区间。 */
  from: string | number
  to: string | number
}>

export type CoingeckoGlobalSeriesUnavailableReason = 'not-wired' | 'invalid-query' | 'storage-unavailable'

export type CoingeckoGlobalSeriesResult =
  | Readonly<{
    state: 'available'
    sourceId: typeof COINGECKO_GLOBAL_SOURCE_ID
    points: readonly CoingeckoGlobalSeriesPoint[]
  }>
  | Readonly<{
    state: 'empty'
    sourceId: typeof COINGECKO_GLOBAL_SOURCE_ID
    points: readonly CoingeckoGlobalSeriesPoint[]
  }>
  | Readonly<{
    state: 'unavailable'
    sourceId: typeof COINGECKO_GLOBAL_SOURCE_ID
    reason: CoingeckoGlobalSeriesUnavailableReason
  }>

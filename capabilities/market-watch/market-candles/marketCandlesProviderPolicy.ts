import type { MarketCandlesStore } from './marketCandlesStore'
import { usEquitySymbols } from './usEquityUniverse'

/**
 * 行情 provider 的登记表——**纯数据**，三家差异只准落在这里，不许在客户端里各写一套判断。
 *
 * 2026-12-23 起，`twelve-data-market` 扩到美股个股（产品给的 10 只闭集）：报价与 `5m`/`1d`
 * 都按需拉取。实时标志保持 `false`：Twelve Data 官网说明美股实时价来自约占 5% 成交量的
 * 免授权场所，但本轮没有在开市时段实测过 `last_quote_at` 是否逐分钟更新，所以不标 `live`。
 * 延时分钟数填 `0`（官网未声明固定延时），不凭空造一个 15 分钟。
 */
export type MarketCandlesProvider = Readonly<{
  providerId: string
  baseUrl: string
  credentialRef: string
  markets: readonly string[]
  intervals: readonly string[]
  /** 单次请求最多回溯多少个自然日；超出不许静默截断，回 `before-retention`。 */
  lookbackDays: Readonly<Record<string, number>>
  /** 单次请求最多取多少根；与回溯上限一起在发 HTTP 之前校验。 */
  maxOutputSize: Readonly<Record<string, number>>
  realtime: boolean
  /** 源声明的报价延时（分钟）：0 表示实时；报价 freshness 的判据在 `usEquityQuote` 一处。 */
  delayMinutes: number
  limits: Readonly<{ perMinute: number; perDay: number }>
  /** 条款是否允许把数据落库；false 时只展示、不写表。 */
  storagePermitted: boolean
  /** 条款是否允许在读者面前展示；false 时连展示都不行。 */
  displayPermitted: boolean
  /** 展示时的来源署名（两语）。 */
  attribution: Readonly<{ 'zh-CN': string; 'en-US': string }>
}>

export const marketCandlesProviders: Readonly<Record<string, MarketCandlesProvider>> = Object.freeze({
  'twelve-data-market': Object.freeze({
    providerId: 'twelve-data-market',
    baseUrl: 'https://api.twelvedata.com',
    credentialRef: 'twelve-data-market',
    markets: ['us-equity'],
    intervals: ['1d', '5m'],
    lookbackDays: { '1d': 400, '5m': 7 },
    maxOutputSize: { '1d': 400, '5m': 500 },
    realtime: false,
    delayMinutes: 0,
    limits: { perMinute: 8, perDay: 800 },
    storagePermitted: true,
    displayPermitted: true,
    attribution: Object.freeze({ 'zh-CN': '数据来源：Twelve Data', 'en-US': 'Source: Twelve Data' }),
  }),
})

/** 允许的品种闭集来自产品登记表；池外一律 `symbol-not-in-pool`，不去打第三方。 */
export const marketCandlesSymbols: readonly string[] = usEquitySymbols

/**
 * 失败语义：一个原因一个码，不许折成一句「没有数据」。
 * `provider-delayed` 单独一档——延时不是「读不到」，也不是「死值」。
 */
export type MarketCandlesFailureCode =
  | 'provider-rate-limited'
  | 'provider-unavailable'
  | 'provider-delayed'
  | 'credential-invalid'
  | 'instrument-unsupported'
  | 'symbol-not-in-pool'
  | 'interval-unsupported'
  | 'storage-not-permitted'
  | 'source-disabled'
  | 'before-retention'
  | 'no-bars-in-range'

export function providerOf(providerId: string): MarketCandlesProvider | undefined {
  return marketCandlesProviders[providerId]
}

/** 请求进来先在本层校验；不合格的**不发 HTTP**——省下的是免费额度。 */
export function validateCandlesRequest(input: Readonly<{
  providerId: string; symbol: string; interval: string
}>): MarketCandlesFailureCode | undefined {
  const provider = providerOf(input.providerId)
  if (provider === undefined) return 'provider-unavailable'
  if (!marketCandlesSymbols.includes(input.symbol)) return 'symbol-not-in-pool'
  if (!provider.intervals.includes(input.interval)) return 'interval-unsupported'
  return undefined
}

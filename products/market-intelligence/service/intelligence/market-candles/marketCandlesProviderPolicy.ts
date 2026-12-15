import type { MarketCandlesStore } from './marketCandlesStore'

/**
 * 行情 provider 的登记表——**纯数据**，三家差异只准落在这里，不许在客户端里各写一套判断。
 *
 * 本批只开 `twelve-data-market` 的 `1d`：不预先声明用不上的能力，否则校验会放过一个
 * 注定把免费额度打空的请求（`08-market-data-providers.md` §3）。
 */
export type MarketCandlesProvider = Readonly<{
  providerId: string
  baseUrl: string
  credentialRef: string
  markets: readonly string[]
  intervals: readonly string[]
  /** 单次请求最多回溯多少个自然日；超出不许静默截断，回 `before-retention`。 */
  lookbackDays: Readonly<Record<string, number>>
  realtime: boolean
  limits: Readonly<{ perMinute: number; perDay: number }>
  /** 条款是否允许把数据落库；false 时只展示、不写表。 */
  storagePermitted: boolean
}>

export const marketCandlesProviders: Readonly<Record<string, MarketCandlesProvider>> = Object.freeze({
  'twelve-data-market': Object.freeze({
    providerId: 'twelve-data-market',
    baseUrl: 'https://api.twelvedata.com',
    credentialRef: 'twelve-data-market',
    markets: ['us-equity'],
    intervals: ['1d'],
    lookbackDays: { '1d': 400 },
    realtime: false,
    limits: { perMinute: 8, perDay: 800 },
    storagePermitted: true,
  }),
})

/** 本批允许的品种闭集。不在里面的一律 `instrument-unsupported`，不去打第三方。 */
export const marketCandlesSymbols = Object.freeze(['QQQ'] as const)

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
  if (!marketCandlesSymbols.includes(input.symbol as (typeof marketCandlesSymbols)[number])) return 'instrument-unsupported'
  if (!provider.intervals.includes(input.interval)) return 'interval-unsupported'
  return undefined
}

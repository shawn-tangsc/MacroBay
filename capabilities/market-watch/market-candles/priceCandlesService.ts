import type { MarketCandle, MarketCandlesStore } from './marketCandlesStore'
import type { MarketCandlesRateLimiter } from './marketCandlesRateLimiter'
import type { TwelveDataCandlesClient } from './twelveDataCandlesClient'
import {
  marketCandlesProviders, providerOf, validateCandlesRequest, type MarketCandlesFailureCode,
} from './marketCandlesProviderPolicy'

/**
 * 「按需取一段 K 线」的唯一实现：**拉取式缓存（cache-aside）**。
 *
 * 顺序固定：查本地 → 判断要不要补 → （补的话）限流 → 打一次第三方 → 落库 → 再读。
 * 三条在这里被钉死的规矩：
 * 1. **一次提问最多打一次第三方**，同一个区间在 TTL 内再问不打；
 * 2. **今天这根没收盘是正常缺**，不算缺口、不因此外呼；
 * 3. 补失败时**可以给旧段，但必须带失败码与 `fetchedAtMs`**——不许写成 `available`，
 *    也不许返回空数组让人读成「这段本来没有」。
 */
export type PriceCandlesResult = Readonly<{
  state: 'available' | 'partial' | 'unavailable'
  symbol: string
  interval: string
  candles: readonly MarketCandle[]
  sourceIds: readonly string[]
  fetchedAtMs?: number
  failureCode?: MarketCandlesFailureCode
}>

export const priceCandlesPolicy = Object.freeze({
  providerId: 'twelve-data-market',
  /** 同一区间在 TTL 内再问不打第三方（日线与 5m 共用这一档，保护 800/天 的免费额度）。 */
  refreshAfterMs: 6 * 60 * 60 * 1000,
} as const)

export function createPriceCandlesService(input: Readonly<{
  store: MarketCandlesStore
  limiter: MarketCandlesRateLimiter
  client: TwelveDataCandlesClient
  credential: () => string | undefined
  now: () => number
}>) {
  const fetchedKey = (symbol: string, interval: string): string =>
    `fetched:${priceCandlesPolicy.providerId}:${symbol}:${interval}`

  const lastFetchedAt = (symbol: string, interval: string): number | undefined => {
    const raw = input.store.meta(fetchedKey(symbol, interval))
    const value = raw === undefined ? undefined : Number(raw)
    return value !== undefined && Number.isFinite(value) ? value : undefined
  }

  function resultOf(
    symbol: string, interval: string, fromMs: number, toMs: number,
    state: PriceCandlesResult['state'], failureCode?: MarketCandlesFailureCode
  ): PriceCandlesResult {
    const range = input.store.readRange(symbol, interval, fromMs, toMs)
    const fetchedAtMs = lastFetchedAt(symbol, interval)
    return {
      state, symbol, interval, candles: range.candles, sourceIds: range.sourceIds,
      ...(fetchedAtMs === undefined ? {} : { fetchedAtMs }),
      ...(failureCode === undefined ? {} : { failureCode }),
    }
  }

  async function get(input2: Readonly<{
    symbol: string; interval: string; fromMs: number; toMs: number
  }>): Promise<PriceCandlesResult> {
    const invalid = validateCandlesRequest({
      providerId: priceCandlesPolicy.providerId, symbol: input2.symbol, interval: input2.interval,
    })
    if (invalid !== undefined) return resultOf(input2.symbol, input2.interval, input2.fromMs, input2.toMs, 'unavailable', invalid)

    const provider = providerOf(priceCandlesPolicy.providerId)!
    const lookbackDays = provider.lookbackDays[input2.interval] ?? 0
    const earliestAllowed = input.now() - lookbackDays * 86_400_000
    if (input2.fromMs < earliestAllowed) {
      // 超出可回溯范围不许静默截断：回码，让调用方自己决定少要一点。
      return resultOf(input2.symbol, input2.interval, input2.fromMs, input2.toMs, 'unavailable', 'before-retention')
    }

    const localBefore = input.store.readRange(input2.symbol, input2.interval, input2.fromMs, input2.toMs)
    const fetchedAt = lastFetchedAt(input2.symbol, input2.interval)
    const fresh = fetchedAt !== undefined && input.now() - fetchedAt < priceCandlesPolicy.refreshAfterMs
    if (localBefore.candles.length > 0 && fresh) {
      return resultOf(input2.symbol, input2.interval, input2.fromMs, input2.toMs, 'available')
    }

    const credential = input.credential()
    if (credential === undefined || credential.length === 0) {
      return resultOf(input2.symbol, input2.interval, input2.fromMs, input2.toMs,
        localBefore.candles.length > 0 ? 'partial' : 'unavailable', 'credential-invalid')
    }

    const verdict = input.limiter.take(priceCandlesPolicy.providerId)
    if (!verdict.ok) {
      return resultOf(input2.symbol, input2.interval, input2.fromMs, input2.toMs,
        localBefore.candles.length > 0 ? 'partial' : 'unavailable', verdict.code)
    }

    const fetched = await input.client.fetchCandles({
      provider, symbol: input2.symbol, interval: input2.interval,
      outputSize: provider.maxOutputSize[input2.interval] ?? 400, credential,
    })
    if (!fetched.ok) {
      return resultOf(input2.symbol, input2.interval, input2.fromMs, input2.toMs,
        localBefore.candles.length > 0 ? 'partial' : 'unavailable', fetched.code)
    }
    input.store.appendClosed(fetched.candles, input.now())
    // 取到了就记时刻：即使没有新行，TTL 也从此算起——否则「空区间」会被每次重问都打一次。
    input.store.setMeta(fetchedKey(input2.symbol, input2.interval), String(input.now()))
    const after = resultOf(input2.symbol, input2.interval, input2.fromMs, input2.toMs, 'available')
    if (after.candles.length === 0) return { ...after, state: 'unavailable', failureCode: 'no-bars-in-range' }
    return after
  }

  return { get }
}

export type PriceCandlesService = ReturnType<typeof createPriceCandlesService>
export const marketCandlesProviderIds = Object.keys(marketCandlesProviders)

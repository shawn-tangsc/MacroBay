import type { BinanceMarkPriceClient } from './binanceMarkPriceClient'
import {
  isCryptoPerpPriceBasis,
  perpMarkPricePolicy,
  type CryptoPerpPriceBasis,
  type PerpMarkPriceAtReading,
  type PerpMarkPriceLiveReading,
  type PerpMarkPriceReader,
  type PriceFailureReason
} from '../contracts/perpMarkPrice'

/**
 * 币永续标记价读口（辰龙同源价 B1a）：
 * - 现价：`premiumIndex.markPrice`，`observedAt` 用源 `time`；缓存 ≤5s；源时间缺失 / 超过 60s → quote-stale；
 * - 时点价：标记价 5m K 线，取 close ≤ at 的最近一根；默认容差 5m；不看未来 bar、不拿最近一根顶；
 * - 不读合约成交 K 线，也不读持仓表最近收盘价。
 */
export type PerpMarkPriceSourceState = 'enabled' | 'disabled' | 'unwired'

export type PerpMarkPriceReadDeps = Readonly<{
  client: BinanceMarkPriceClient
  now?: () => number
  /** 源开关：enabled 才外呼；disabled → source-disabled；unwired / 读档案失败 → not-wired。 */
  sourceState?: () => Promise<PerpMarkPriceSourceState>
}>

type CacheEntry<T> = Readonly<{ reading: T; expiresAtMs: number }>
type PerpMarkPriceFailure = Readonly<{ ok: false; reason: PriceFailureReason; retryAt?: string }>

export function createPerpMarkPriceReadPort(deps: PerpMarkPriceReadDeps): PerpMarkPriceReader {
  const now = deps.now ?? Date.now
  const liveCache = new Map<string, CacheEntry<PerpMarkPriceLiveReading>>()
  const atCache = new Map<string, CacheEntry<PerpMarkPriceAtReading>>()

  async function sourceFailure(): Promise<PerpMarkPriceFailure | undefined> {
    if (deps.sourceState === undefined) return undefined
    try {
      const state = await deps.sourceState()
      if (state === 'disabled') return fail('source-disabled')
      if (state === 'unwired') return fail('not-wired')
      return undefined
    } catch {
      return fail('not-wired')
    }
  }

  function basisFailure(basis: CryptoPerpPriceBasis): PriceFailureReason | undefined {
    if (isCryptoPerpPriceBasis(basis)) return undefined
    return basis !== null && typeof basis === 'object' && (basis as { market?: unknown }).market === 'crypto-perp'
      ? 'symbol-not-in-pool'
      : 'instrument-unsupported'
  }

  return Object.freeze({
    async readPerpMarkPrice(input) {
      const basis = input.priceBasis
      const invalid = basisFailure(basis)
      if (invalid !== undefined) return fail(invalid)
      const source = await sourceFailure()
      if (source !== undefined) return source

      const nowMs = now()
      const cached = liveCache.get(basis.symbol)
      if (cached !== undefined && cached.expiresAtMs > nowMs) return cached.reading

      const result = await deps.client.requestPremiumIndex({ symbol: basis.symbol })
      if (!result.ok) return result
      const ageMs = nowMs - result.observedAtMs
      if (ageMs > perpMarkPricePolicy.liveFreshnessMs || ageMs < -perpMarkPricePolicy.liveFreshnessMs) {
        return fail('quote-stale')
      }
      const reading: PerpMarkPriceLiveReading = Object.freeze({
        ok: true as const,
        price: result.markPrice,
        observedAt: new Date(result.observedAtMs).toISOString(),
        resolution: 'mark' as const,
        dataState: 'live' as const,
        session: 'continuous' as const,
        sourceId: perpMarkPricePolicy.sourceId,
        symbol: basis.symbol,
        priceBasis: basis
      })
      if (liveCache.size >= 64) liveCache.clear()
      liveCache.set(basis.symbol, { reading, expiresAtMs: nowMs + perpMarkPricePolicy.liveCacheTtlMs })
      return reading
    },

    async readPerpMarkPriceAt(input) {
      const basis = input.priceBasis
      const invalid = basisFailure(basis)
      if (invalid !== undefined) return fail(invalid)
      const atMs = Date.parse(input.at)
      if (!Number.isFinite(atMs)) return fail('no-bar-at-or-before')
      const toleranceMs = input.toleranceMs !== undefined && Number.isFinite(input.toleranceMs) && input.toleranceMs >= 0
        ? input.toleranceMs
        : perpMarkPricePolicy.defaultToleranceMs
      const source = await sourceFailure()
      if (source !== undefined) return source

      const nowMs = now()
      if (atMs < nowMs - perpMarkPricePolicy.atRetentionMs) return fail('before-retention')
      const cacheKey = `${basis.symbol}|${atMs}|${toleranceMs}`
      const cached = atCache.get(cacheKey)
      if (cached !== undefined && cached.expiresAtMs > nowMs) return cached.reading

      const lookbackBars = Math.min(
        perpMarkPricePolicy.maximumKlineLimit - 1,
        Math.ceil(toleranceMs / perpMarkPricePolicy.barMs) + 2
      )
      const result = await deps.client.requestMarkPriceKlines({
        symbol: basis.symbol,
        startTime: atMs - lookbackBars * perpMarkPricePolicy.barMs,
        endTime: atMs,
        limit: Math.min(perpMarkPricePolicy.maximumKlineLimit, lookbackBars + 1)
      })
      if (!result.ok) return result
      // 只认 close ≤ at 的已收盘 bar：endTime 命中的最后一根可能还在形成，绝不拿未来 bar。
      const eligible = result.bars.filter((bar) => bar.closeMs <= atMs)
      const bar = eligible.at(-1)
      if (bar === undefined) return fail('no-bar-at-or-before')
      if (atMs - bar.closeMs > toleranceMs) return fail('bar-too-old')

      const reading: PerpMarkPriceAtReading = Object.freeze({
        ok: true as const,
        price: bar.close,
        observedAt: new Date(bar.closeMs).toISOString(),
        resolution: '5m' as const,
        session: 'continuous' as const,
        sourceId: perpMarkPricePolicy.sourceId,
        symbol: basis.symbol,
        priceBasis: basis
      })
      if (atCache.size >= 64) atCache.clear()
      atCache.set(cacheKey, { reading, expiresAtMs: nowMs + perpMarkPricePolicy.atCacheTtlMs })
      return reading
    }
  })
}

function fail(reason: PriceFailureReason): PerpMarkPriceFailure {
  return Object.freeze({ ok: false as const, reason })
}

/** 未装配读口时的显式 not-wired（不是「没有数据」）。 */
export const notWiredPerpMarkPriceReader: PerpMarkPriceReader = Object.freeze({
  readPerpMarkPriceAt: async () => fail('not-wired'),
  readPerpMarkPrice: async () => fail('not-wired')
})

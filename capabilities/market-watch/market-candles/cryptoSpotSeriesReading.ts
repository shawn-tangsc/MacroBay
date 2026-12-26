import type { CryptoSpotPriceBasis } from '@capabilities/shared-contracts'
import { getPlatformFetch } from '@platform/network/platformFetch'

import type {
  CryptoSpotSeriesBar, CryptoSpotSeriesInterval,
  PriceBasisReadFailureReason
} from '../contracts/priceBasisSeriesContracts'
import { cryptoSpotPricePolicy, cryptoSpotBasisFailure } from './cryptoSpotPriceReading'

/**
 * 币现货的 K 线序列腿（酉鸡新档价格基，2026-12-26）：只打 Binance 现货 `/api/v3/klines`，
 * 与 `readCryptoSpotPriceAt` 同一个源（`binance-spot-market`）、同一把现货开关，**不读 fapi 合约线**。
 *
 * 只做「按区间取已收盘现货 K 线」这一件事；日线 / 窗口高低 / σ 的算法在 `priceBasisSeries.ts`
 * 与 `utcDayCloseSigma.ts`。按需拉取（cache-aside）：一次提问最多打一次外呼，同一区间短缓存内
 * 不重打；源关着不发请求。
 */
export const cryptoSpotSeriesPolicy = Object.freeze({
  intervalMs: Object.freeze({ '5m': 5 * 60_000, '1h': 60 * 60_000, '1d': 86_400_000 } as const),
  maxLimit: 1000,
  /** 同一区间在这个时间内直接用上一次的结果；只护重复问，不替代采集。 */
  cacheTtlMs: 60_000,
  maxBodyBytes: 4 * 1024 * 1024
})

export type CryptoSpotSeriesResult =
  | Readonly<{ ok: true; bars: readonly CryptoSpotSeriesBar[] }>
  | Readonly<{ ok: false; reason: PriceBasisReadFailureReason; retryAt?: string }>

export type CryptoSpotSeriesInput = Readonly<{
  basis: CryptoSpotPriceBasis
  interval: CryptoSpotSeriesInterval
  fromMs: number
  toMs: number
}>

export type CryptoSpotSeriesReader = Readonly<{
  readSeries: (input: CryptoSpotSeriesInput) => Promise<CryptoSpotSeriesResult>
}>

type Profile = Readonly<{ enabled?: boolean }>
type FetchResponse = Readonly<{ ok: boolean; status: number; text: string; retryAfter?: string }>
type RequestOutcome =
  | Readonly<{ ok: true; body: unknown }>
  | Readonly<{ ok: false; reason: PriceBasisReadFailureReason; retryAt?: string }>

const fail = (reason: PriceBasisReadFailureReason, retryAt?: string): CryptoSpotSeriesResult =>
  Object.freeze({ ok: false as const, reason, ...(retryAt === undefined ? {} : { retryAt }) })

const requestFail = (reason: PriceBasisReadFailureReason, retryAt?: string): RequestOutcome =>
  Object.freeze({ ok: false as const, reason, ...(retryAt === undefined ? {} : { retryAt }) })

function parseBars(body: unknown, intervalMs: number): readonly CryptoSpotSeriesBar[] | undefined {
  if (!Array.isArray(body)) return undefined
  const bars: CryptoSpotSeriesBar[] = []
  for (const raw of body) {
    if (!Array.isArray(raw) || raw.length < 6) continue
    const openMs = Number(raw[0])
    const open = Number(raw[1])
    const high = Number(raw[2])
    const low = Number(raw[3])
    const close = Number(raw[4])
    const volume = Number(raw[5])
    if (!Number.isSafeInteger(openMs) || openMs % intervalMs !== 0) continue
    if (![open, high, low, close].every(value => Number.isFinite(value) && value > 0)) continue
    if (high < low || close > high || close < low || open > high || open < low) continue
    if (!Number.isFinite(volume) || volume < 0) continue
    bars.push(Object.freeze({
      openMs, closeMs: openMs + intervalMs, open, high, low, close,
      volume, sourceId: cryptoSpotPricePolicy.sourceId
    }))
  }
  bars.sort((left, right) => left.openMs - right.openMs)
  return Object.freeze(bars)
}

export function createCryptoSpotSeriesReader(input: Readonly<{
  profileStore: Readonly<{ resolveProfile: (sourceId: string) => Promise<Profile> }>
  fetch?: typeof fetch
  now?: () => number
}>): CryptoSpotSeriesReader {
  const now = input.now ?? Date.now
  const fetchImpl = input.fetch ?? getPlatformFetch()
  const cache = new Map<string, Readonly<{ atMs: number; result: CryptoSpotSeriesResult }>>()

  async function request(url: string): Promise<RequestOutcome> {
    let response: FetchResponse
    try {
      const raw = await fetchImpl(url, { signal: AbortSignal.timeout(cryptoSpotPricePolicy.timeoutMs) })
      if (typeof raw.text !== 'function') {
        const body = await raw.json()
        response = { ok: raw.ok, status: raw.status, text: JSON.stringify(body) }
      } else {
        const text = await raw.text()
        if (text.length > cryptoSpotSeriesPolicy.maxBodyBytes) return requestFail('provider-unavailable')
        const retryAfterHeader = raw.headers?.get('retry-after')
        response = {
          ok: raw.ok, status: raw.status, text,
          ...(retryAfterHeader === null || retryAfterHeader === undefined ? {} : { retryAfter: retryAfterHeader })
        }
      }
    } catch {
      return requestFail('provider-unavailable')
    }
    if (response.status === 429 || response.status === 418) {
      const seconds = response.retryAfter === undefined ? Number.NaN : Number(response.retryAfter)
      const retryAt = Number.isFinite(seconds) && seconds > 0
        ? new Date(now() + seconds * 1000).toISOString()
        : undefined
      return requestFail('provider-rate-limited', retryAt)
    }
    if (response.status === 400) return requestFail('instrument-unsupported')
    if (!response.ok) return requestFail('provider-unavailable')
    try {
      return { ok: true, body: JSON.parse(response.text) as unknown }
    } catch {
      return requestFail('provider-unavailable')
    }
  }

  async function enabled(): Promise<boolean> {
    try {
      const profile = await input.profileStore.resolveProfile(cryptoSpotPricePolicy.sourceId)
      return profile.enabled === true
    } catch {
      return false
    }
  }

  async function readSeries(series: CryptoSpotSeriesInput): Promise<CryptoSpotSeriesResult> {
    const intervalMs = cryptoSpotSeriesPolicy.intervalMs[series.interval]
    if (intervalMs === undefined) return fail('instrument-unsupported')
    const basisIssue = cryptoSpotBasisFailure(series.basis)
    if (basisIssue !== undefined) return fail(basisIssue)
    if (!Number.isSafeInteger(series.fromMs) || !Number.isSafeInteger(series.toMs) ||
      series.fromMs < 0 || series.toMs < series.fromMs) return fail('instrument-unsupported')
    if (!(await enabled())) return fail('source-disabled')
    const needed = Math.ceil((series.toMs - series.fromMs) / intervalMs) + 2
    if (needed > cryptoSpotSeriesPolicy.maxLimit) return fail('series-window-too-wide')
    const cacheKey = `${series.basis.symbol}:${series.interval}:${series.fromMs}:${series.toMs}`
    const nowMs = now()
    const cached = cache.get(cacheKey)
    if (cached !== undefined && nowMs - cached.atMs < cryptoSpotSeriesPolicy.cacheTtlMs) return cached.result
    const query = new URLSearchParams({
      symbol: series.basis.symbol,
      interval: series.interval,
      startTime: String(series.fromMs),
      endTime: String(series.toMs),
      limit: String(Math.min(cryptoSpotSeriesPolicy.maxLimit, needed))
    })
    const outcome = await request(`${cryptoSpotPricePolicy.baseUrl}${cryptoSpotPricePolicy.klinesPath}?${query.toString()}`)
    let result: CryptoSpotSeriesResult
    if (!outcome.ok) {
      result = fail(outcome.reason, outcome.retryAt)
    } else {
      const bars = parseBars(outcome.body, intervalMs)
      result = bars === undefined ? fail('provider-unavailable') : Object.freeze({ ok: true as const, bars })
    }
    cache.set(cacheKey, { atMs: nowMs, result })
    return result
  }

  return Object.freeze({ readSeries })
}

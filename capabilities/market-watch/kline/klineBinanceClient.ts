import type { SourceRequestGovernancePolicy } from '@capabilities/data-sources'

import { getPlatformFetch } from '@platform/network/platformFetch'
import type { MarketCandle } from '../market-candles/marketCandlesStore'
import {
  MARKET_KLINE_INTERVAL_MS,
  MARKET_KLINE_SOURCE_ID,
  type KlineForming,
  type MarketKlineInterval,
  type MarketKlineSymbol
} from './klineContracts'

/**
 * Binance fapi 公开行情客户端（BTC/ETH 六档 K 线 + 同源最新价）。
 *
 * 只打 `fapi.binance.com`；请求通过数据源平台的治理队列（以本线源项 `binance-futures-klines`
 * 为配额 scope，`providerId: binance`），与 cross-asset 的 `binance-futures-positioning`
 * 分开窗口，不挤占它的 12 次/分钟额度。
 */
export const marketKlineGovernancePolicy: SourceRequestGovernancePolicy = Object.freeze({
  providerId: 'binance',
  quotaScope: 'source' as const,
  rollingWindow: Object.freeze({ maxRequests: 30, windowMs: 60_000 }),
  queue: Object.freeze({ ordering: 'fifo' as const, maxPending: 8, maxWaitMs: 120_000 }),
  settingVisibility: 'hidden' as const
})

export type KlineFetchFailureCode =
  | 'provider-rate-limited'
  | 'provider-unavailable'
  | 'instrument-unsupported'
  | 'response-invalid'
  | 'source-disabled'

export type ClosedBarsOutcome =
  | Readonly<{ ok: true; bars: readonly MarketCandle[] }>
  | Readonly<{ ok: false; code: KlineFetchFailureCode; retryAt?: string }>

export type KlineQuoteOutcome =
  | Readonly<{ ok: true; price: number; atMs: number }>
  | Readonly<{ ok: false; code: KlineFetchFailureCode; retryAt?: string }>

export type FormingBarOutcome =
  | Readonly<{ ok: true; forming?: KlineForming }>
  | Readonly<{ ok: false; code: KlineFetchFailureCode; retryAt?: string }>

type QueueLike = Readonly<{
  enqueue: <T>(request: Readonly<{
    sourceId: string
    policy: SourceRequestGovernancePolicy
    intent?: 'automatic' | 'user' | 'run-now'
    signal?: AbortSignal
    run: () => Promise<T>
  }>) => Promise<T>
}>

const BASE_URL = 'https://fapi.binance.com'
const KLINES_PATH = '/fapi/v1/klines'
const TICKER_PATH = '/fapi/v1/ticker/price'
const MAX_BODY_BYTES = 4 * 1024 * 1024
const TIMEOUT_MS = 15_000

const fail = (code: KlineFetchFailureCode, retryAt?: string): { ok: false; code: KlineFetchFailureCode; retryAt?: string } =>
  Object.freeze({ ok: false as const, code, ...(retryAt === undefined ? {} : { retryAt }) })

function mapStatus(status: number, retryAfter: string | null): { ok: false; code: KlineFetchFailureCode; retryAt?: string } {
  if (status === 429 || status === 418) {
    const seconds = retryAfter === null ? Number.NaN : Number(retryAfter)
    return fail('provider-rate-limited', Number.isFinite(seconds) && seconds > 0 ? String(seconds) : undefined)
  }
  if (status === 400) return fail('instrument-unsupported')
  return fail('provider-unavailable')
}

export function createFapiKlineClient(input: Readonly<{
  fetch?: typeof fetch
  now?: () => number
  governanceQueue?: QueueLike
}>) {
  const fetchImpl = input.fetch ?? getPlatformFetch()
  const now = input.now ?? Date.now

  async function requestJson(url: string, intent: 'automatic' | 'user'): Promise<
    | Readonly<{ ok: true; body: unknown }>
    | Readonly<{ ok: false; code: KlineFetchFailureCode; retryAt?: string }>
  > {
    const run = async (): Promise<
      | Readonly<{ ok: true; body: unknown }>
      | Readonly<{ ok: false; code: KlineFetchFailureCode; retryAt?: string }>
    > => {
      let response: Response
      try {
        response = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) })
      } catch {
        return fail('provider-unavailable')
      }
      if (!response.ok) return mapStatus(response.status, response.headers.get('retry-after'))
      let text: string
      try {
        text = await response.text()
      } catch {
        return fail('provider-unavailable')
      }
      if (text.length > MAX_BODY_BYTES) return fail('response-invalid')
      try {
        return { ok: true, body: JSON.parse(text) as unknown }
      } catch {
        return fail('response-invalid')
      }
    }
    if (input.governanceQueue === undefined) return run()
    try {
      return await input.governanceQueue.enqueue({
        sourceId: MARKET_KLINE_SOURCE_ID,
        policy: marketKlineGovernancePolicy,
        intent,
        run
      })
    } catch (error) {
      const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
      if (code === 'request-rate-limited') return fail('provider-rate-limited')
      if (code === 'source-disabled') return fail('source-disabled')
      return fail('provider-unavailable')
    }
  }

  async function fetchClosedBars(prepared: Readonly<{
    symbol: MarketKlineSymbol
    interval: MarketKlineInterval
    limit?: number
    endTimeMs?: number
  }>): Promise<ClosedBarsOutcome> {
    const intervalMs = MARKET_KLINE_INTERVAL_MS[prepared.interval]
    const limit = Math.min(1000, Math.max(1, Math.floor(prepared.limit ?? 10)))
    const query = new URLSearchParams({
      symbol: prepared.symbol, interval: prepared.interval, limit: String(limit)
    })
    if (prepared.endTimeMs !== undefined) query.set('endTime', String(Math.floor(prepared.endTimeMs)))
    const outcome = await requestJson(`${BASE_URL}${KLINES_PATH}?${query.toString()}`, 'automatic')
    if (!outcome.ok) return outcome
    if (!Array.isArray(outcome.body) || outcome.body.length > limit) return fail('response-invalid')
    const nowMs = now()
    const bars: MarketCandle[] = []
    for (const raw of outcome.body) {
      if (!Array.isArray(raw) || raw.length < 7) return fail('response-invalid')
      const openMs = Number(raw[0])
      const open = Number(raw[1])
      const high = Number(raw[2])
      const low = Number(raw[3])
      const close = Number(raw[4])
      const volume = Number(raw[5])
      const closeTime = Number(raw[6])
      if (!Number.isSafeInteger(openMs) || openMs < 0 || openMs % intervalMs !== 0 ||
        closeTime !== openMs + intervalMs - 1 ||
        !Number.isFinite(open) || !Number.isFinite(high) || !Number.isFinite(low) ||
        !Number.isFinite(close) || !Number.isFinite(volume) || volume < 0 ||
        low > Math.min(open, close) || high < Math.max(open, close)) {
        return fail('response-invalid')
      }
      // 只收已收盘：closeTime 到点才算一根；当前正在走的那根丢弃。
      if (closeTime >= nowMs) continue
      bars.push({
        symbol: prepared.symbol, interval: prepared.interval, openMs,
        sourceId: MARKET_KLINE_SOURCE_ID,
        open, high, low, close, volume, observedAtMs: nowMs
      })
    }
    bars.sort((left, right) => left.openMs - right.openMs)
    return { ok: true, bars: Object.freeze(bars) }
  }

  async function fetchQuote(symbol: MarketKlineSymbol): Promise<KlineQuoteOutcome> {
    const query = new URLSearchParams({ symbol })
    const outcome = await requestJson(`${BASE_URL}${TICKER_PATH}?${query.toString()}`, 'user')
    if (!outcome.ok) return outcome
    const body = outcome.body as Record<string, unknown> | null
    if (body === null || typeof body !== 'object') return fail('response-invalid')
    const price = Number(body['price'])
    const time = Number(body['time'])
    if (!Number.isFinite(price) || price <= 0) return fail('response-invalid')
    if (!Number.isFinite(time) || time <= 0) return fail('response-invalid')
    return { ok: true, price, atMs: time }
  }

  async function fetchFormingBar(prepared: Readonly<{
    symbol: MarketKlineSymbol
    interval: MarketKlineInterval
  }>): Promise<FormingBarOutcome> {
    const intervalMs = MARKET_KLINE_INTERVAL_MS[prepared.interval]
    const query = new URLSearchParams({ symbol: prepared.symbol, interval: prepared.interval, limit: '1' })
    const outcome = await requestJson(`${BASE_URL}${KLINES_PATH}?${query.toString()}`, 'user')
    if (!outcome.ok) return outcome
    if (!Array.isArray(outcome.body) || outcome.body.length > 1) return fail('response-invalid')
    if (outcome.body.length === 0) return { ok: true }
    const raw = outcome.body[0]
    if (!Array.isArray(raw) || raw.length < 7) return fail('response-invalid')
    const openMs = Number(raw[0])
    const open = Number(raw[1])
    const high = Number(raw[2])
    const low = Number(raw[3])
    const close = Number(raw[4])
    const volume = Number(raw[5])
    const closeTime = Number(raw[6])
    if (!Number.isSafeInteger(openMs) || openMs < 0 || openMs % intervalMs !== 0 ||
      closeTime !== openMs + intervalMs - 1 ||
      !Number.isFinite(open) || !Number.isFinite(high) || !Number.isFinite(low) ||
      !Number.isFinite(close) || !Number.isFinite(volume) || volume < 0 ||
      low > Math.min(open, close) || high < Math.max(open, close)) {
      return fail('response-invalid')
    }
    const nowMs = now()
    // 已收盘的 bar 不冒充 forming；只有 closeTime 还在未来才是当前未收盘那根。
    if (closeTime <= nowMs) return { ok: true }
    return {
      ok: true,
      forming: Object.freeze({
        openMs,
        closeMs: openMs + intervalMs,
        open, high, low, close, volume,
        sourceId: MARKET_KLINE_SOURCE_ID,
        observedAtMs: nowMs
      })
    }
  }

  return Object.freeze({ fetchClosedBars, fetchQuote, fetchFormingBar })
}

export type FapiKlineClient = ReturnType<typeof createFapiKlineClient>

import { perpMarkPricePolicy, type PriceFailureReason } from '../contracts/perpMarkPrice'

/**
 * 币永续标记价的公开读客户端（辰龙同源价 B1a）：
 * - `premiumIndex` 只解析 `markPrice` 与源 `time`（现价 / 止损 tick），不拿 lastFundingRate 当价；
 * - `markPriceKlines` 是标记价 5m K 线（时点执行价），**不是**合约成交 K 线 `/fapi/v1/klines`。
 *
 * 传输由 `platformFetch` 注入（走平台代理）；失败全部翻成 §2.7.6 的闭集原因码，不返回 undefined。
 */
export type MarkPriceBar = Readonly<{ openMs: number; closeMs: number; close: number }>

export type BinanceMarkPriceFailure = Readonly<{ ok: false; reason: PriceFailureReason; retryAt?: string }>

export type BinanceMarkPriceClient = Readonly<{
  requestPremiumIndex: (input: Readonly<{ symbol: string }>) => Promise<
    Readonly<{ ok: true; markPrice: number; observedAtMs: number }> | BinanceMarkPriceFailure
  >
  requestMarkPriceKlines: (input: Readonly<{
    symbol: string
    startTime: number
    endTime: number
    limit: number
  }>) => Promise<Readonly<{ ok: true; bars: readonly MarkPriceBar[] }> | BinanceMarkPriceFailure>
}>

type TransportResult =
  | Readonly<{ ok: true; payload: unknown }>
  | Readonly<{ ok: false; kind: 'http'; status: number; retryAt?: string }>
  | Readonly<{ ok: false; kind: 'network' | 'parse' }>

export function createBinanceMarkPriceClient(deps: Readonly<{
  platformFetch: typeof fetch
  now?: () => number
}>): BinanceMarkPriceClient {
  const now = deps.now ?? Date.now

  async function requestJson(url: string): Promise<TransportResult> {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), perpMarkPricePolicy.requestTimeoutMs)
    try {
      const response = await deps.platformFetch(url, {
        method: 'GET',
        redirect: 'error',
        signal: controller.signal,
        headers: { accept: 'application/json' }
      })
      if (!response.ok) {
        const retryAt = retryAtOf(response, now)
        return { ok: false, kind: 'http', status: response.status, ...(retryAt === undefined ? {} : { retryAt }) }
      }
      if (response.headers?.get('content-type')?.split(';', 1)[0]?.toLowerCase() !== 'application/json') {
        return { ok: false, kind: 'parse' }
      }
      const text = await response.text()
      if (new TextEncoder().encode(text).byteLength > perpMarkPricePolicy.maximumResponseBytes) {
        return { ok: false, kind: 'parse' }
      }
      return { ok: true, payload: JSON.parse(text) as unknown }
    } catch {
      return { ok: false, kind: 'network' }
    } finally {
      clearTimeout(timeout)
    }
  }

  return Object.freeze({
    async requestPremiumIndex({ symbol }) {
      const url = `${perpMarkPricePolicy.endpoints.premiumIndex}?symbol=${encodeURIComponent(symbol)}`
      const result = await requestJson(url)
      if (!result.ok) return failureOf(result, 'provider-unavailable')
      const payload = result.payload
      const entry = Array.isArray(payload) ? payload[0] : payload
      if (Array.isArray(payload) && payload.length === 0) return fail('no-quote-at-source')
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return fail('mark-price-unavailable')
      const row = entry as Record<string, unknown>
      if (row.symbol !== symbol) return fail('mark-price-unavailable')
      const markPrice = Number(row.markPrice)
      if (!Number.isFinite(markPrice) || !(markPrice > 0)) return fail('mark-price-unavailable')
      const observedAtMs = Number(row.time)
      if (!Number.isSafeInteger(observedAtMs) || observedAtMs <= 0) return fail('quote-stale')
      return Object.freeze({ ok: true as const, markPrice, observedAtMs })
    },

    async requestMarkPriceKlines({ symbol, startTime, endTime, limit }) {
      if (!Number.isSafeInteger(limit) || limit <= 0 || limit > perpMarkPricePolicy.maximumKlineLimit) {
        return fail('mark-price-unavailable')
      }
      const query = new URLSearchParams({
        symbol,
        interval: '5m',
        startTime: String(startTime),
        endTime: String(endTime),
        limit: String(limit)
      })
      const url = `${perpMarkPricePolicy.endpoints.markPriceKlines}?${query.toString()}`
      const result = await requestJson(url)
      if (!result.ok) return failureOf(result, 'mark-price-unavailable', 'mark-price-unavailable')
      const payload = result.payload
      if (!Array.isArray(payload)) return fail('mark-price-unavailable')
      if (payload.length > limit) return fail('mark-price-unavailable')
      const bars: MarkPriceBar[] = []
      const seen = new Set<number>()
      for (const value of payload) {
        if (!Array.isArray(value) || value.length < 6) return fail('mark-price-unavailable')
        const openMs = Number(value[0])
        const close = Number(value[4])
        if (!Number.isSafeInteger(openMs) || openMs <= 0 || !Number.isFinite(close) || !(close > 0)) {
          return fail('mark-price-unavailable')
        }
        if (seen.has(openMs)) return fail('mark-price-unavailable')
        seen.add(openMs)
        bars.push(Object.freeze({ openMs, closeMs: openMs + perpMarkPricePolicy.barMs, close }))
      }
      bars.sort((left, right) => left.openMs - right.openMs)
      return Object.freeze({ ok: true as const, bars: Object.freeze(bars) })
    }
  })
}

function fail(reason: PriceFailureReason): BinanceMarkPriceFailure {
  return Object.freeze({ ok: false as const, reason })
}

function retryAtOf(response: Response, now: () => number): string | undefined {
  const raw = response.headers?.get?.('retry-after')
  if (raw === null || raw === undefined) return undefined
  const seconds = Number(raw)
  if (Number.isFinite(seconds) && seconds >= 0) return new Date(now() + seconds * 1_000).toISOString()
  const at = Date.parse(raw)
  return Number.isFinite(at) ? new Date(at).toISOString() : undefined
}

function failureOf(
  result: Exclude<TransportResult, { ok: true }>,
  fallback: PriceFailureReason,
  httpUnavailable: PriceFailureReason = fallback
): BinanceMarkPriceFailure {
  if (result.kind === 'http') {
    if (result.status === 429 || result.status === 418) {
      return { ok: false, reason: 'provider-rate-limited', ...(result.retryAt === undefined ? {} : { retryAt: result.retryAt }) }
    }
    if (result.status >= 400 && result.status < 500) return fail(httpUnavailable)
    return fail('provider-unavailable')
  }
  if (result.kind === 'network') return fail('provider-unavailable')
  return fail(fallback)
}

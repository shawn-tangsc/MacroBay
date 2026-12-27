import type {
  CryptoSpotPriceBasis,
  InstrumentPriceAtInput,
  InstrumentPriceAtReading,
  LiveInstrumentPriceInput,
  LiveInstrumentPriceReading,
  PriceFailureReason
} from '@capabilities/shared-contracts'
import { getPlatformFetch } from '@platform/network/platformFetch'

/**
 * 币现货同源价腿（辰龙 §2.7）：BTC/ETH/SOL 的 Binance 现货 5m 收盘与最新成交价。
 *
 * 只打 `api.binance.com` 的现货接口（`/api/v3/klines`、`/api/v3/ticker/24hr`），
 * **绝不**读 `fapi` 合约 K 线或跨资产那份 fapi 数据；受 `binance-spot-market` 源开关约束。
 */
export const cryptoSpotPricePolicy = Object.freeze({
  sourceId: 'binance-spot-market',
  baseUrl: 'https://api.binance.com',
  klinesPath: '/api/v3/klines',
  tickerPath: '/api/v3/ticker/24hr',
  interval: '5m',
  intervalMs: 5 * 60_000,
  defaultToleranceMs: 5 * 60_000,
  /** 现价缓存 ≤ 5 秒（辰龙 §2.7.5 建议上限）。 */
  liveCacheTtlMs: 5_000,
  /** 源时刻超过这个年龄就不算现价。 */
  liveMaxAgeMs: 60_000,
  timeoutMs: 8_000,
  maxBodyBytes: 2 * 1024 * 1024,
  wideLookbackMs: 24 * 60 * 60 * 1000,
  wideLimit: 500
} as const)

type Profile = Readonly<{ enabled?: boolean }>
type FetchResponse = Readonly<{ ok: boolean; status: number; text: string; retryAfter?: string }>
type RequestOutcome =
  | Readonly<{ ok: true; body: unknown }>
  | Readonly<{ ok: false; reason: PriceFailureReason; retryAt?: string }>

type SpotBar = Readonly<{ openMs: number; close: number }>
type KlinesOutcome =
  | Readonly<{ ok: true; bars: readonly SpotBar[] }>
  | Readonly<{ ok: false; reason: PriceFailureReason; retryAt?: string }>

const fail = (reason: PriceFailureReason, retryAt?: string): { ok: false; reason: PriceFailureReason; retryAt?: string } =>
  Object.freeze({ ok: false as const, reason, ...(retryAt === undefined ? {} : { retryAt }) })

export function cryptoSpotBasisFailure(basis: CryptoSpotPriceBasis): PriceFailureReason | undefined {
  if (basis.market !== 'crypto-spot') return 'instrument-unsupported'
  if (basis.sourceId !== cryptoSpotPricePolicy.sourceId || basis.venue !== 'binance-spot' || basis.quoteCurrency !== 'USDT') {
    return 'instrument-unsupported'
  }
  if (basis.instrument === 'btc' && basis.symbol === 'BTCUSDT') return undefined
  if (basis.instrument === 'eth' && basis.symbol === 'ETHUSDT') return undefined
  if (basis.instrument === 'sol' && basis.symbol === 'SOLUSDT') return undefined
  return 'instrument-unsupported'
}

function toleranceOf(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) return cryptoSpotPricePolicy.defaultToleranceMs
  return value
}

function parseBars(body: unknown): readonly SpotBar[] | undefined {
  if (!Array.isArray(body)) return undefined
  const bars: SpotBar[] = []
  for (const raw of body) {
    if (!Array.isArray(raw) || raw.length < 5) continue
    const openMs = Number(raw[0])
    const close = Number(raw[4])
    if (!Number.isFinite(openMs) || !Number.isFinite(close) || close <= 0) continue
    if (openMs % cryptoSpotPricePolicy.intervalMs !== 0) continue
    bars.push(Object.freeze({ openMs, close }))
  }
  bars.sort((left, right) => left.openMs - right.openMs)
  return Object.freeze(bars)
}

export function createCryptoSpotPriceLeg(input: Readonly<{
  profileStore: Readonly<{ resolveProfile: (sourceId: string) => Promise<Profile> }>
  fetch?: typeof fetch
  now?: () => number
}>) {
  const now = input.now ?? Date.now
  const fetchImpl = input.fetch ?? getPlatformFetch()
  const liveCache = new Map<string, Readonly<{ atMs: number; reading: LiveInstrumentPriceReading }>>()

  async function request(url: string): Promise<RequestOutcome> {
    let response: FetchResponse
    try {
      const raw = await fetchImpl(url, { signal: AbortSignal.timeout(cryptoSpotPricePolicy.timeoutMs) })
      if (typeof raw.text !== 'function') {
        const body = await raw.json()
        response = { ok: raw.ok, status: raw.status, text: JSON.stringify(body) }
      } else {
        const text = await raw.text()
        if (text.length > cryptoSpotPricePolicy.maxBodyBytes) return fail('provider-unavailable')
        response = {
          ok: raw.ok, status: raw.status, text,
          ...(raw.headers?.get('retry-after') === null || raw.headers?.get('retry-after') === undefined
            ? {}
            : { retryAfter: raw.headers.get('retry-after') ?? undefined })
        }
      }
    } catch {
      return fail('provider-unavailable')
    }
    if (response.status === 429 || response.status === 418) {
      const seconds = response.retryAfter === undefined ? Number.NaN : Number(response.retryAfter)
      const retryAt = Number.isFinite(seconds) && seconds > 0
        ? new Date(now() + seconds * 1000).toISOString()
        : undefined
      return fail('provider-rate-limited', retryAt)
    }
    if (response.status === 400) return fail('instrument-unsupported')
    if (!response.ok) return fail('provider-unavailable')
    try {
      return { ok: true, body: JSON.parse(response.text) as unknown }
    } catch {
      return fail('provider-unavailable')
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

  async function klines(symbol: string, startTime: number, endTime: number, limit: number): Promise<KlinesOutcome> {
    const query = new URLSearchParams({
      symbol,
      interval: cryptoSpotPricePolicy.interval,
      startTime: String(Math.max(0, Math.floor(startTime))),
      endTime: String(Math.floor(endTime)),
      limit: String(limit)
    })
    const outcome = await request(`${cryptoSpotPricePolicy.baseUrl}${cryptoSpotPricePolicy.klinesPath}?${query.toString()}`)
    if (!outcome.ok) return outcome
    const bars = parseBars(outcome.body)
    if (bars === undefined) return fail('provider-unavailable')
    return { ok: true, bars }
  }

  async function readAt(input: InstrumentPriceAtInput): Promise<InstrumentPriceAtReading> {
    const basis = input.priceBasis as CryptoSpotPriceBasis
    const basisIssue = cryptoSpotBasisFailure(basis)
    if (basisIssue !== undefined) return fail(basisIssue)
    if (!(await enabled())) return fail('source-disabled')
    const atMs = Date.parse(input.at)
    if (!Number.isFinite(atMs)) return fail('no-bar-at-or-before')
    const tolerance = toleranceOf(input.toleranceMs)
    const nowMs = now()
    const closedFloor = atMs - tolerance
    const usable = (bars: readonly SpotBar[]): SpotBar[] => bars
      .filter(bar => {
        const closeAt = bar.openMs + cryptoSpotPricePolicy.intervalMs
        return closeAt <= atMs && closeAt <= nowMs
      })
      .sort((left, right) => right.openMs - left.openMs)

    const narrow = await klines(
      basis.symbol,
      closedFloor - cryptoSpotPricePolicy.intervalMs,
      atMs,
      10
    )
    if (!narrow.ok) return narrow
    const narrowUsable = usable(narrow.bars)
      .filter(bar => bar.openMs + cryptoSpotPricePolicy.intervalMs >= closedFloor)
    const narrowLatest = narrowUsable[0]
    if (narrowLatest !== undefined) {
      const closeAt = narrowLatest.openMs + cryptoSpotPricePolicy.intervalMs
      return okAt(basis, narrowLatest.close, closeAt)
    }

    const wide = await klines(
      basis.symbol,
      atMs - cryptoSpotPricePolicy.wideLookbackMs,
      atMs,
      cryptoSpotPricePolicy.wideLimit
    )
    if (!wide.ok) return wide
    const wideLatest = usable(wide.bars)[0]
    if (wideLatest === undefined) return fail('no-bar-at-or-before')
    const closeAt = wideLatest.openMs + cryptoSpotPricePolicy.intervalMs
    if (atMs - closeAt > tolerance) return fail('bar-too-old')
    return okAt(basis, wideLatest.close, closeAt)
  }

  function okAt(basis: CryptoSpotPriceBasis, price: number, closeAt: number): InstrumentPriceAtReading {
    return Object.freeze({
      ok: true as const,
      price,
      observedAt: new Date(closeAt).toISOString(),
      resolution: '5m' as const,
      session: 'continuous' as const,
      sourceId: basis.sourceId,
      symbol: basis.symbol,
      priceBasis: basis
    })
  }

  async function readLive(input: LiveInstrumentPriceInput): Promise<LiveInstrumentPriceReading> {
    const basis = input.priceBasis as CryptoSpotPriceBasis
    const basisIssue = cryptoSpotBasisFailure(basis)
    if (basisIssue !== undefined) return fail(basisIssue)
    if (!(await enabled())) return fail('source-disabled')
    const nowMs = now()
    const cached = liveCache.get(basis.symbol)
    if (cached !== undefined && nowMs - cached.atMs < cryptoSpotPricePolicy.liveCacheTtlMs) {
      return cached.reading
    }
    const query = new URLSearchParams({ symbol: basis.symbol })
    const outcome = await request(`${cryptoSpotPricePolicy.baseUrl}${cryptoSpotPricePolicy.tickerPath}?${query.toString()}`)
    let reading: LiveInstrumentPriceReading
    if (!outcome.ok) {
      reading = fail(outcome.reason, outcome.retryAt)
    } else {
      const body = outcome.body as Record<string, unknown> | null
      const price = body === null ? Number.NaN : Number(body['lastPrice'])
      const closeTime = body === null ? Number.NaN : Number(body['closeTime'])
      if (!Number.isFinite(price) || price <= 0) {
        reading = fail('provider-unavailable')
      } else if (!Number.isFinite(closeTime) || closeTime <= 0 || nowMs - closeTime > cryptoSpotPricePolicy.liveMaxAgeMs) {
        reading = fail('quote-stale')
      } else {
        reading = Object.freeze({
          ok: true as const,
          price,
          observedAt: new Date(closeTime).toISOString(),
          resolution: 'last' as const,
          dataState: 'live' as const,
          session: 'continuous' as const,
          sourceId: basis.sourceId,
          symbol: basis.symbol,
          priceBasis: basis
        })
      }
    }
    liveCache.set(basis.symbol, { atMs: nowMs, reading })
    return reading
  }

  return Object.freeze({ readAt, readLive })
}

export type CryptoSpotPriceLeg = ReturnType<typeof createCryptoSpotPriceLeg>

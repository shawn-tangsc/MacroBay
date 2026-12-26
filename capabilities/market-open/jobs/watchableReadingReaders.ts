/**
 * 可监听读数的当前已确认读数读取器（`contracts/watchableReadings.ts` 的 reader 实现）。
 *
 * 只读各能力公开读口（dependsOn 已声明）；未接线 / 读不到 / 没有该期确认值一律回 undefined，
 * 由监听器记 `undetermined(reading-missing)`，不当失效、不拿瞬时值顶。
 */
import { watchableReadingEntryOfRef } from '../contracts/watchableReadings'

type AnyReadPort = Readonly<Record<string, unknown>>
type Lookup = Readonly<{ get: <T = unknown>(capabilityId: string) => T | undefined }>
type Fn<T> = T | undefined

export type ConfirmedReading = Readonly<{ value: number; observedAt: string; sourceId: string }>
export type WatchableReadingRef = Readonly<{ capability: string; metric: string; subject: string }>

function fnOf<T>(value: unknown): Fn<T> {
  return typeof value === 'function' ? value as T : undefined
}

function portOf<T>(lookup: Lookup, capabilityId: string): T | undefined {
  try {
    return lookup.get<T>(capabilityId)
  } catch {
    return undefined
  }
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function canonicalInstant(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return undefined
  return new Date(ms).toISOString()
}

function latestByObservedAt<T>(points: readonly T[] | undefined, observedAtOf: (row: T) => string | undefined): T | undefined {
  if (!Array.isArray(points)) return undefined
  let latest: T | undefined
  let latestMs = Number.NEGATIVE_INFINITY
  for (const point of points) {
    const at = observedAtOf(point)
    const ms = at === undefined ? Number.NaN : Date.parse(at)
    if (!Number.isFinite(ms)) continue
    if (ms > latestMs) {
      latest = point
      latestMs = ms
    }
  }
  return latest
}

const MACRO_SERIES_BY_METRIC: Readonly<Record<string, string>> = Object.freeze({
  'us-10y-yield': 'DGS10',
  'us-10y-real-yield': 'DFII10',
  'us-2y-yield': 'DGS2',
  'us-10y-breakeven-inflation': 'T10YIE'
})

/** 读一条已确认读数；未注册 / 未接线 / 读不到 / 形状不对都返回 undefined。 */
export async function readConfirmedWatchableReading(
  lookup: Lookup,
  reading: WatchableReadingRef,
  asOf: string
): Promise<ConfirmedReading | undefined> {
  const entry = watchableReadingEntryOfRef(reading)
  if (entry === undefined) return undefined
  try {
    if (entry.reader === 'derivatives.funding-rate-percent') {
      const derivatives = portOf<AnyReadPort>(lookup, 'derivatives')
      const funding = derivatives?.funding as AnyReadPort | undefined
      const query = fnOf<(input: { asOf: string }) => Promise<unknown>>(funding?.queryFundingRateHistory)
      if (query === undefined) return undefined
      const result = await query({ asOf }) as { state?: string; btc?: unknown; eth?: unknown }
      if (result?.state !== 'available') return undefined
      const asset = entry.subject === 'BTC' ? result.btc : entry.subject === 'ETH' ? result.eth : undefined
      const latest = latestByObservedAt(asset as readonly { observedAt?: string; ratePercent?: number }[] | undefined, (row) => canonicalInstant(row.observedAt))
      if (latest === undefined) return undefined
      const value = finite(latest.ratePercent)
      const observedAt = canonicalInstant(latest.observedAt)
      return value === undefined || observedAt === undefined
        ? undefined
        : { value, observedAt, sourceId: 'binance-futures-positioning' }
    }
    if (entry.reader === 'derivatives.open-interest-notional-usd') {
      const derivatives = portOf<AnyReadPort>(lookup, 'derivatives')
      const funding = derivatives?.funding as AnyReadPort | undefined
      const query = fnOf<(input: { asOf: string; window: '7d' }) => Promise<unknown>>(funding?.queryOpenInterestHistory)
      if (query === undefined) return undefined
      const result = await query({ asOf, window: '7d' }) as { state?: string; btc?: unknown; eth?: unknown }
      if (result?.state !== 'available') return undefined
      const asset = entry.subject === 'BTC' ? result.btc : entry.subject === 'ETH' ? result.eth : undefined
      const latest = latestByObservedAt(asset as readonly { observedAt?: string; notionalUsd?: number }[] | undefined, (row) => canonicalInstant(row.observedAt))
      if (latest === undefined) return undefined
      const value = finite(latest.notionalUsd)
      const observedAt = canonicalInstant(latest.observedAt)
      return value === undefined || observedAt === undefined
        ? undefined
        : { value, observedAt, sourceId: 'binance-futures-positioning' }
    }
    if (entry.reader === 'funds-ledger.etf-net-flow-usd' || entry.reader === 'funds-ledger.current-usd') {
      const fundsLedger = portOf<AnyReadPort>(lookup, 'funds-ledger')
      const query = fnOf<(input: { asOf: string }) => Promise<unknown>>(fundsLedger?.queryCapitalConditionsSnapshot)
      if (query === undefined) return undefined
      const result = await query({ asOf }) as {
        state?: string
        etf?: { state?: string; sourceId?: string; btc?: { rows?: readonly { tradingDate?: string; netFlowUsd?: number; observedAt?: string }[] }; eth?: { rows?: readonly { tradingDate?: string; netFlowUsd?: number; observedAt?: string }[] } }
        coreStablecoins?: { observedAt?: string; currentUsd?: number }
      }
      if (entry.reader === 'funds-ledger.current-usd') {
        const core = result.coreStablecoins
        const value = finite(core?.currentUsd)
        const observedAt = canonicalInstant(core?.observedAt)
        return value === undefined || observedAt === undefined
          ? undefined
          : { value, observedAt, sourceId: 'defillama-stablecoins' }
      }
      if (result?.state !== 'available' || result.etf?.state !== 'available') return undefined
      const rows = entry.subject === 'BTC' ? result.etf.btc?.rows : entry.subject === 'ETH' ? result.etf.eth?.rows : undefined
      if (!Array.isArray(rows)) return undefined
      const sorted = [...rows].filter((row) => typeof row.tradingDate === 'string' && finite(row.netFlowUsd) !== undefined)
        .sort((left, right) => String(left.tradingDate).localeCompare(String(right.tradingDate)))
      const latest = sorted[sorted.length - 1]
      if (latest === undefined) return undefined
      const value = finite(latest.netFlowUsd)
      const observedAt = canonicalInstant(latest.observedAt) ?? canonicalInstant(`${latest.tradingDate}T00:00:00.000Z`)
      return value === undefined || observedAt === undefined
        ? undefined
        : { value, observedAt, sourceId: result.etf.sourceId ?? 'cryptoetf-etf-flows' }
    }
    if (entry.reader === 'sentiment.fear-greed-index') {
      const sentiment = portOf<AnyReadPort>(lookup, 'sentiment')
      const query = fnOf<(input: { asOf: string }) => Promise<unknown>>(sentiment?.queryFearGreedSnapshot)
      if (query === undefined) return undefined
      const result = await query({ asOf }) as { state?: string; score?: number; observedAt?: string }
      if (result?.state !== 'available') return undefined
      const value = finite(result.score)
      const observedAt = canonicalInstant(result.observedAt)
      return value === undefined || observedAt === undefined
        ? undefined
        : { value, observedAt, sourceId: 'alternative-fear-greed' }
    }
    if (entry.reader === 'sentiment.option-skew-risk-reversal-points') {
      const sentiment = portOf<AnyReadPort>(lookup, 'sentiment')
      const query = fnOf<(input: { asOf: string; timeZone: string; windowDays: 30 }) => Promise<unknown>>(sentiment?.querySentimentOptionsCard)
      if (query === undefined) return undefined
      const result = await query({ asOf, timeZone: 'UTC', windowDays: 30 }) as {
        optionSkew?: { state?: string; latest?: { riskReversal?: number; observedAt?: string } }
      }
      if (result?.optionSkew?.state !== 'available') return undefined
      const value = finite(result.optionSkew.latest?.riskReversal)
      const observedAt = canonicalInstant(result.optionSkew.latest?.observedAt)
      return value === undefined || observedAt === undefined
        ? undefined
        : { value, observedAt, sourceId: 'deribit-options' }
    }
    if (entry.reader === 'macro-research.rates') {
      const macroResearch = portOf<AnyReadPort>(lookup, 'macro-research')
      const query = fnOf<() => unknown>(macroResearch?.queryMacroRatesSnapshot)
      if (query === undefined) return undefined
      const result = query() as {
        state?: string
        readings?: readonly { seriesId?: string; actual?: number; period?: string }[]
        spreads?: readonly { key?: string; actual?: number; period?: string }[]
      }
      if (result?.state !== 'available') return undefined
      const spreadKey = entry.metric === 'us-10y-2y-term-spread' ? 'us10y-minus-us2y' : undefined
      const seriesId = MACRO_SERIES_BY_METRIC[entry.metric]
      const item = spreadKey !== undefined
        ? result.spreads?.find((spread) => spread.key === spreadKey)
        : seriesId !== undefined ? result.readings?.find((row) => row.seriesId === seriesId) : undefined
      const value = finite(item?.actual)
      const observedAt = typeof item?.period === 'string'
        ? canonicalInstant(`${item.period}T00:00:00.000Z`)
        : undefined
      return value === undefined || observedAt === undefined
        ? undefined
        : { value, observedAt, sourceId: 'fred-rates-liquidity' }
    }
    return undefined
  } catch {
    return undefined
  }
}

/** 酉鸡冻结图表序列的读口返回形状与通用小工具（从 dailyStrategyChartSeries 抽出，行为不变）。 */

export type AnyRecord = Readonly<Record<string, unknown>>
export type AnyReadPort = Readonly<Record<string, unknown>>
export type Lookup = Readonly<{ get: <T = unknown>(capabilityId: string) => T | undefined }>

export const fnOf = <T>(value: unknown): T | undefined => (typeof value === 'function' ? value as T : undefined)

export type PriceSeriesReadingLike = Readonly<{
  ok: boolean
  points?: readonly Readonly<{ at: string; close: number }>[]
  priceBasis?: Readonly<{ sourceId?: string; symbol?: string; kind?: 'spot' | 'perp' }>
  range?: string
  reason?: string
}>

export type MacroSeriesReadingLike =
  | Readonly<{ ok: true; seriesId: string; synthetic: boolean; points: readonly Readonly<{ at: string; value: number }>[] }>
  | Readonly<{ ok: false; seriesId: string; reason: string }>

export type DxyHistoryLike =
  | Readonly<{ state: 'available'; seriesId: string; synthetic: boolean; points: readonly Readonly<{ at: string; value: number }>[]; to?: string }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable'; reason: string }>

export type IndexPriceSeriesReadingLike =
  | Readonly<{ ok: true; points?: readonly Readonly<{ at: string; close: number }>[]; sourceId?: string; proxy?: boolean }>
  | Readonly<{ ok: false; reason?: string }>

export type FundingHistoryLike =
  | Readonly<{ state: 'available'; btc?: readonly Readonly<{ observedAt: string; ratePercent: number }>[]; eth?: readonly Readonly<{ observedAt: string; ratePercent: number }>[] }>
  | Readonly<{ state: 'empty' | 'unavailable' }>

export type OpenInterestHistoryLike =
  | Readonly<{ state: 'available'; btc?: readonly Readonly<{ observedAt: string; notionalUsd: number }>[]; eth?: readonly Readonly<{ observedAt: string; notionalUsd: number }>[] }>
  | Readonly<{ state: 'empty' | 'unavailable' }>

export type LiquidationBarsLike =
  | Readonly<{ state: 'available'; stale?: boolean; value?: readonly Readonly<{ bucketAt: string; longUsd: number; shortUsd: number }>[] }>
  | Readonly<{ state: 'empty' | 'unavailable' }>

export type CapitalConditionsLike = Readonly<{
  state: string
  etf?: Readonly<{ state?: string; sourceId?: string; btc?: Readonly<{ rows?: readonly Readonly<{ tradingDate: string; netFlowUsd: number; observedAt?: string }>[] }>; eth?: Readonly<{ rows?: readonly Readonly<{ tradingDate: string; netFlowUsd: number; observedAt?: string }>[] }> }>
  coreStablecoins?: Readonly<{ observedAt?: string; dailyFlows?: readonly Readonly<{ tradingDate: string; netFlowUsd: number; totalUsd: number }>[] }>
}>

export type OptionsCardLike = Readonly<{
  fearGreed?: Readonly<{ state?: string; points?: readonly Readonly<{ day?: string; observedAt?: string; score: number }>[] }>
  optionSkew?: Readonly<{ state?: string; points?: readonly Readonly<{ day?: string; observedAt?: string; riskReversal: number }>[] }>
}>

export type DvolSeriesLike =
  | Readonly<{ state: 'available'; points?: readonly Readonly<{ day?: string; observedAt: string; value: number }>[] }>
  | Readonly<{ state: 'empty' | 'not-connected' | 'unavailable' }>

export type MacroRatesLike =
  | Readonly<{
    state: 'available' | 'empty'
    readings?: readonly Readonly<{ seriesId?: string; metricKey?: string; window?: readonly Readonly<{ period: string; value: number }>[] }>[]
    spreads?: readonly Readonly<{ key?: string; window?: readonly Readonly<{ period: string; value: number }>[] }>[]
  }>
  | Readonly<{ state: 'unavailable' }>

export const DAY_MS = 24 * 60 * 60 * 1_000
export const FIVE_MINUTES = 5 * 60 * 1_000
export const FIFTEEN_MINUTES = 15 * 60 * 1_000
export const ONE_HOUR = 60 * 60 * 1_000

/** 从实际点间距推真实粒度（原主给的原始点不统一；不按「日频」冒充）。点不足时用调用方给的默认。 */
export function resolutionOfPoints(points: readonly Readonly<{ at: string }>[], fallback: string): string {
  const times = [...new Set(points.map((point) => Date.parse(point.at)).filter(Number.isFinite))].sort((left, right) => left - right)
  if (times.length < 2) return fallback
  let smallest = Number.POSITIVE_INFINITY
  for (let index = 1; index < times.length; index += 1) {
    const gap = times[index]! - times[index - 1]!
    if (gap > 0 && gap < smallest) smallest = gap
  }
  if (!Number.isFinite(smallest)) return fallback
  if (smallest <= FIVE_MINUTES) return '5m'
  if (smallest <= FIFTEEN_MINUTES) return '15m'
  if (smallest <= ONE_HOUR) return '1h'
  if (smallest <= 8 * ONE_HOUR) return '8h'
  if (smallest <= DAY_MS) return '1d'
  return fallback
}

export function canonicalTimeOf(observedAt: unknown, day: unknown): string | undefined {
  if (typeof observedAt === 'string' && Number.isFinite(Date.parse(observedAt))) return observedAt
  if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(day)) return `${day}T00:00:00.000Z`
  return undefined
}

export function timeSeriesPoints<T>(
  rows: readonly T[] | undefined,
  timeOf: (row: T) => string | undefined,
  valueOf: (row: T) => number,
  filter?: (atMs: number) => boolean
): readonly Readonly<{ at: string; value: number }>[] {
  if (!Array.isArray(rows)) return []
  const points: Array<Readonly<{ at: string; value: number }>> = []
  for (const row of rows) {
    const at = timeOf(row)
    const value = valueOf(row)
    if (at === undefined || !Number.isFinite(value)) continue
    if (filter !== undefined && !filter(Date.parse(at))) continue
    points.push({ at, value })
  }
  return points.sort((left, right) => Date.parse(left.at) - Date.parse(right.at))
}

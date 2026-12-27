/**
 * 行情带「加密总市值 / BTC 市占率」的冻结序列（酉鸡 2026-12-27）：发布时从 market-watch 的
 * CoinGecko 10 分钟序列读口取数；只进图表块供行情带展示，不进判断输入。
 *
 * 两个窗口分开：
 * - 走势 `points` 只含最近 24h（`[asOf−24h, asOf]`）的真实点，不补点、不插值；
 * - 查询窗向前多留 1 小时（6 个采样间隔）只为找「最新点 − 24h」之前最近的真实基线点，放进
 *   `changeBaseline` 供读模型算 24h 变化（源 `updated_at` 与 `asOf` 不对齐时，窗内跨度常略小于
 *   24h，不留余量会永远算不出变化）。基线点不算走势点。
 *
 * 缺读口 / 空 / 读失败 / 走势点不足（<2 点）都显式 missing + reason。
 */
import type { ChartSeriesBlock } from '../contracts/verdictRecord'
import type { AnyRecord } from './dailyStrategyChartTypes'

type SeriesEntry = ChartSeriesBlock['series'][number]

type GlobalPointLike = Readonly<{
  at: string
  totalMarketCapUsd: number | null
  btcDominancePct: number | null
}>

export type CoingeckoGlobalSeriesLike = Readonly<{
  state: 'available' | 'empty' | 'unavailable'
  reason?: string
  points?: readonly GlobalPointLike[]
}>

const DAY_MS = 24 * 60 * 60 * 1000
/** 查询窗比走势窗多留的余量：6 个 10 分钟采样间隔，容源 `updated_at` 与 asOf 不对齐/抖动。 */
const BASELINE_LOOKBACK_MS = 60 * 60 * 1000

type MappedPoint = Readonly<{ at: string; value: number; ms: number }>

export function coingeckoGlobalChartSeriesOf(input: Readonly<{
  asOf: string
  asOfMs: number
  queryGlobalSeries: ((request: AnyRecord) => CoingeckoGlobalSeriesLike) | undefined
}>): readonly SeriesEntry[] {
  const missing = (reasonCode: string): readonly SeriesEntry[] => [
    { key: 'total-24h', owner: 'market-watch', state: 'missing', reasonCode, points: [] },
    { key: 'dom-24h', owner: 'market-watch', state: 'missing', reasonCode, points: [] }
  ]
  if (input.queryGlobalSeries === undefined) return missing('not-wired')
  let result: CoingeckoGlobalSeriesLike
  try {
    result = input.queryGlobalSeries({
      from: new Date(input.asOfMs - DAY_MS - BASELINE_LOOKBACK_MS).toISOString(),
      to: input.asOf
    })
  } catch {
    return missing('reader-threw')
  }
  if (result === null || typeof result !== 'object') return missing('reader-threw')
  if (result.state === 'empty') return missing('series-empty')
  if (result.state !== 'available') {
    return missing(typeof result.reason === 'string' && result.reason !== '' ? result.reason : 'storage-unavailable')
  }
  const points = Array.isArray(result.points) ? result.points : []
  const validPoint = (point: GlobalPointLike): boolean =>
    typeof point === 'object' && point !== null && typeof point.at === 'string' && point.at !== ''
    && Number.isFinite(Date.parse(point.at))
  const mappedOf = (valueOf: (point: GlobalPointLike) => number | null): readonly MappedPoint[] => points
    .filter((point) => validPoint(point) && typeof valueOf(point) === 'number' && Number.isFinite(valueOf(point)))
    .map((point) => {
      const at = point.at
      return { at, value: valueOf(point) as number, ms: Date.parse(at) }
    })
    .sort((left, right) => left.ms - right.ms)
  const entryOf = (key: string, all: readonly MappedPoint[]): SeriesEntry => {
    const recent = all.filter((point) => point.ms >= input.asOfMs - DAY_MS && point.ms <= input.asOfMs)
    if (recent.length < 2) {
      return { key, owner: 'market-watch', state: 'missing', reasonCode: 'series-empty', points: [] }
    }
    const last = recent[recent.length - 1]!
    const cutoff = last.ms - DAY_MS
    const baseline = [...all].reverse().find((point) => point.ms <= cutoff)
    return {
      key,
      owner: 'market-watch',
      state: 'available',
      points: recent.map((point) => ({ at: point.at, value: point.value })),
      sourceId: 'coingecko-market',
      observedAt: input.asOf,
      resolution: '10m',
      ...(baseline === undefined ? {} : { changeBaseline: { at: baseline.at, value: baseline.value } })
    }
  }
  return [
    entryOf('total-24h', mappedOf((point) => point.totalMarketCapUsd)),
    entryOf('dom-24h', mappedOf((point) => point.btcDominancePct))
  ]
}

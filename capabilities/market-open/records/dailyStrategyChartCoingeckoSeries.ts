/**
 * 行情带「加密总市值 / BTC 市占率」的冻结序列（酉鸡 2026-12-27）：发布时从 market-watch 的
 * CoinGecko 10 分钟序列读口取 asOf 前 24h；只进图表块供行情带展示，不进判断输入。
 * 缺读口 / 空 / 读失败 / 点不足（<2 点）都显式 missing + reason，不补点、不插值。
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
      from: new Date(input.asOfMs - DAY_MS).toISOString(),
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
  const entryOf = (key: string, mapped: readonly Readonly<{ at: string; value: number }>[]): SeriesEntry => mapped.length >= 2
    ? {
      key, owner: 'market-watch', state: 'available', points: mapped,
      sourceId: 'coingecko-market', observedAt: input.asOf, resolution: '10m'
    }
    : { key, owner: 'market-watch', state: 'missing', reasonCode: 'series-empty', points: [] }
  const totalPoints = points
    .filter((point) => validPoint(point) && typeof point.totalMarketCapUsd === 'number' && Number.isFinite(point.totalMarketCapUsd))
    .map((point) => ({ at: point.at, value: point.totalMarketCapUsd as number }))
  const domPoints = points
    .filter((point) => validPoint(point) && typeof point.btcDominancePct === 'number' && Number.isFinite(point.btcDominancePct))
    .map((point) => ({ at: point.at, value: point.btcDominancePct as number }))
  return [entryOf('total-24h', totalPoints), entryOf('dom-24h', domPoints)]
}

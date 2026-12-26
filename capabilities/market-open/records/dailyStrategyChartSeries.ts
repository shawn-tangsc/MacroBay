/**
 * 发布时冻结的图表序列块（技术契约 §1.2 / 实现计划 §3.1）：从原主读口抓一次真实序列，随
 * `{recordId, version}` 存；读不到/没接的序列显式标 `missing` + 原因，不画假线、不补点。
 *
 * 已接：BTC/ETH 24h·7d 现货价格序列（market-watch.readPriceSeries）、10Y 美债（macro-research
 * queryMacroRatesSnapshot 日频窗）、DXY 7d（event-trade queryDxyHistory，真值/合成标志）、黄金 7d
 * （market-watch.readMacroMarketSeries xau-usd）、纳指 7d 价格级序列（market-watch.readIndexPriceSeries，
 * 代理 QQQUSDT / 真指数 USTEC，带 proxy 标志）。读口缺失/无 bar 显式标缺，不拿归一收益曲线冒充。
 */
import type { ChartSeriesBlock } from '../contracts/verdictRecord'
import { marketOpenRuntimePorts } from '../analysis/sessionOpenSnapshot'

type AnyRecord = Readonly<Record<string, unknown>>
type AnyReadPort = Readonly<Record<string, unknown>>
type Lookup = Readonly<{ get: <T = unknown>(capabilityId: string) => T | undefined }>

const fnOf = <T>(value: unknown): T | undefined => (typeof value === 'function' ? value as T : undefined)

type PriceSeriesReadingLike = Readonly<{
  ok: boolean
  points?: readonly Readonly<{ at: string; close: number }>[]
  priceBasis?: Readonly<{ sourceId?: string }>
  range?: string
  reason?: string
}>

type MacroSeriesReadingLike =
  | Readonly<{ ok: true; seriesId: string; synthetic: boolean; points: readonly Readonly<{ at: string; value: number }>[] }>
  | Readonly<{ ok: false; seriesId: string; reason: string }>

type DxyHistoryLike =
  | Readonly<{ state: 'available'; seriesId: string; synthetic: boolean; points: readonly Readonly<{ at: string; value: number }>[]; to?: string }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'unavailable'; reason: string }>

type IndexPriceSeriesReadingLike =
  | Readonly<{ ok: true; points?: readonly Readonly<{ at: string; close: number }>[]; sourceId?: string; proxy?: boolean }>
  | Readonly<{ ok: false; reason?: string }>

type MacroRatesLike =
  | Readonly<{ state: 'available' | 'empty'; readings?: readonly Readonly<{ seriesId?: string; metricKey?: string; window?: readonly Readonly<{ period: string; value: number }>[] }>[] }>
  | Readonly<{ state: 'unavailable' }>

const DAY_MS = 24 * 60 * 60 * 1_000
const FIVE_MINUTES = 5 * 60 * 1_000
const FIFTEEN_MINUTES = 15 * 60 * 1_000
const ONE_HOUR = 60 * 60 * 1_000

/** 从实际点间距推真实粒度（原主给的原始点不统一；不按「日频」冒充）。点不足时用调用方给的默认。 */
function resolutionOfPoints(points: readonly Readonly<{ at: string }>[], fallback: string): string {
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
  if (smallest <= DAY_MS) return '1d'
  return fallback
}

export async function buildFrozenChartSeries(input: Readonly<{
  asOf: string
  instruments: readonly ('btc' | 'eth')[]
  readPorts?: Lookup | undefined
}>): Promise<ChartSeriesBlock> {
  const lookup = input.readPorts ?? marketOpenRuntimePorts()?.readPorts
  const marketWatch = lookup?.get<AnyReadPort>('market-watch')
  const macroResearch = lookup?.get<AnyReadPort>('macro-research')
  const eventTrade = lookup?.get<AnyReadPort>('event-trade')
  const asOf = input.asOf
  const asOfMs = Date.parse(asOf)
  const series: Array<ChartSeriesBlock['series'][number]> = []

  const readPriceSeries = fnOf<(request: AnyRecord) => Promise<PriceSeriesReadingLike>>(marketWatch?.readPriceSeries)
  for (const instrument of input.instruments) {
    for (const range of ['24h', '7d'] as const) {
      const key = `${instrument}-${range}`
      if (readPriceSeries === undefined) {
        series.push({ key, state: 'missing', reasonCode: 'not-wired', points: [] })
        continue
      }
      try {
        const reading = await readPriceSeries({ instrument, range, asOf })
        if (reading.ok && Array.isArray(reading.points) && reading.points.length > 0) {
          series.push({
            key,
            state: 'available',
            points: reading.points.map((point) => ({ at: point.at, value: point.close })),
            ...(reading.priceBasis?.sourceId === undefined ? {} : { sourceId: reading.priceBasis.sourceId }),
            observedAt: asOf,
            resolution: range === '24h' ? '5m' : '1h'
          })
        } else {
          series.push({ key, state: 'missing', reasonCode: reading.reason ?? 'series-empty', points: [] })
        }
      } catch {
        series.push({ key, state: 'missing', reasonCode: 'reader-threw', points: [] })
      }
    }
  }

  // 10Y 美债（辰龙 macro-research 日频窗；近 30 个交易日；非交易日无点、不当缺）
  const queryMacroRatesSnapshot = fnOf<() => MacroRatesLike>(macroResearch?.queryMacroRatesSnapshot)
  if (queryMacroRatesSnapshot === undefined) {
    series.push({ key: 'ust10-30d', state: 'missing', reasonCode: 'not-wired', points: [] })
  } else {
    try {
      const snapshot = queryMacroRatesSnapshot()
      if (snapshot.state === 'available') {
        const reading = (snapshot.readings ?? []).find((entry) => entry.seriesId === 'DGS10' || entry.metricKey === 'US_10Y_YIELD')
        const points = (reading?.window ?? []).slice(-30)
          .filter((point) => typeof point.period === 'string' && Number.isFinite(point.value))
          .map((point) => ({ at: `${point.period}T00:00:00.000Z`, value: point.value }))
        if (points.length > 0) {
          series.push({
            key: 'ust10-30d', state: 'available', points, sourceId: 'fred-rates-liquidity',
            observedAt: points[points.length - 1]!.at, resolution: '1d'
          })
        } else {
          series.push({ key: 'ust10-30d', state: 'missing', reasonCode: 'rates-empty', points: [] })
        }
      } else {
        series.push({
          key: 'ust10-30d', state: 'missing',
          reasonCode: snapshot.state === 'empty' ? 'rates-empty' : 'rates-unavailable', points: []
        })
      }
    } catch {
      series.push({ key: 'ust10-30d', state: 'missing', reasonCode: 'reader-threw', points: [] })
    }
  }

  // DXY 7d（辰龙 event-trade queryDxyHistory：真值优先，否则合成并标 synthetic）
  const queryDxyHistory = fnOf<(request: { asOf: string; days: number }) => DxyHistoryLike>(eventTrade?.queryDxyHistory)
  if (queryDxyHistory === undefined) {
    series.push({ key: 'dxy-7d', state: 'missing', reasonCode: 'not-wired', points: [] })
  } else {
    try {
      const history = queryDxyHistory({ asOf, days: 7 })
      if (history.state === 'available' && history.points.length > 0) {
        series.push({
          key: 'dxy-7d', state: 'available',
          points: history.points.map((point) => ({ at: point.at, value: point.value })),
          sourceId: history.seriesId, observedAt: history.to ?? asOf,
          resolution: resolutionOfPoints(history.points, '15m'),
          flags: { synthetic: history.synthetic === true }
        })
      } else {
        series.push({
          key: 'dxy-7d', state: 'missing',
          reasonCode: history.state === 'unavailable' ? history.reason : 'dxy-empty', points: []
        })
      }
    } catch {
      series.push({ key: 'dxy-7d', state: 'missing', reasonCode: 'reader-threw', points: [] })
    }
  }

  // 黄金 7d（market-watch 宏行情序列 xau-usd）
  const readMacroMarketSeries = fnOf<(request: { seriesId: string; fromMs: number; toMs: number }) => MacroSeriesReadingLike>(marketWatch?.readMacroMarketSeries)
  const fromMs = Number.isFinite(asOfMs) ? asOfMs - 7 * DAY_MS : 0
  if (readMacroMarketSeries === undefined || !Number.isFinite(asOfMs)) {
    series.push({ key: 'gold-7d', state: 'missing', reasonCode: 'not-wired', points: [] })
  } else {
    try {
      const reading = readMacroMarketSeries({ seriesId: 'xau-usd', fromMs, toMs: asOfMs })
      if (reading.ok && reading.points.length > 0) {
        series.push({
          key: 'gold-7d', state: 'available',
          points: reading.points.map((point) => ({ at: point.at, value: point.value })),
          sourceId: reading.seriesId, observedAt: asOf,
          resolution: resolutionOfPoints(reading.points, '15m')
        })
      } else {
        series.push({
          key: 'gold-7d', state: 'missing',
          reasonCode: reading.ok ? 'gold-empty' : reading.reason, points: []
        })
      }
    } catch {
      series.push({ key: 'gold-7d', state: 'missing', reasonCode: 'reader-threw', points: [] })
    }
  }

  // 纳指 7d：market-watch.readIndexPriceSeries（跨资产 store 已落库的 QQQUSDT 代理 / USTEC 真指数，只读）。
  const readIndexPriceSeries = fnOf<(request: { range: '7d'; asOf: string }) => IndexPriceSeriesReadingLike>(marketWatch?.readIndexPriceSeries)
  if (readIndexPriceSeries === undefined) {
    series.push({ key: 'ndx-7d', state: 'missing', reasonCode: 'not-wired', points: [] })
  } else {
    try {
      const reading = readIndexPriceSeries({ range: '7d', asOf })
      if (reading.ok && Array.isArray(reading.points) && reading.points.length > 0) {
        series.push({
          key: 'ndx-7d', state: 'available',
          points: reading.points.map((point) => ({ at: point.at, value: point.close })),
          ...(reading.sourceId === undefined ? {} : { sourceId: reading.sourceId }),
          observedAt: asOf,
          resolution: '1h',
          flags: { proxy: reading.proxy === true }
        })
      } else {
        series.push({
          key: 'ndx-7d', state: 'missing',
          reasonCode: reading.ok ? 'series-empty' : (reading.reason ?? 'index-level-series-unavailable'), points: []
        })
      }
    } catch {
      series.push({ key: 'ndx-7d', state: 'missing', reasonCode: 'reader-threw', points: [] })
    }
  }

  return { schemaVersion: 1, asOf, series }
}

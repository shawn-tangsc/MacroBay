/**
 * 发布时冻结的图表序列块（技术契约 §1.2 / 实现计划 §3.1）：从原主读口抓一次真实序列，随
 * `{recordId, version}` 存；读不到/没接的序列显式标 `missing` + 原因，不画假线、不补点。
 *
 * 已接：BTC/ETH 24h·7d 现货价格序列（market-watch.readPriceSeries）、10Y 美债（macro-research
 * queryMacroRatesSnapshot 日频窗）、DXY 7d（event-trade queryDxyHistory，真值/合成标志）、黄金 7d
 * （market-watch.readMacroMarketSeries xau-usd）、纳指 7d 价格级序列（market-watch.readIndexPriceSeries，
 * 代理 QQQUSDT / 真指数 USTEC，带 proxy 标志）、资金费率 7d / OI 7d / 实际爆仓 24h（derivatives）、
 * ETF 20 个交易日净流 / 稳定币总供给 30d（funds-ledger）、恐贪 30d / 偏斜 7d / DVOL 7d（sentiment）。
 * 读口缺失/无数据/形状不合显式标缺并写清哪个能力，不画假线、不补点。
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

type FundingHistoryLike =
  | Readonly<{ state: 'available'; btc?: readonly Readonly<{ observedAt: string; ratePercent: number }>[]; eth?: readonly Readonly<{ observedAt: string; ratePercent: number }>[] }>
  | Readonly<{ state: 'empty' | 'unavailable' }>

type OpenInterestHistoryLike =
  | Readonly<{ state: 'available'; btc?: readonly Readonly<{ observedAt: string; notionalUsd: number }>[]; eth?: readonly Readonly<{ observedAt: string; notionalUsd: number }>[] }>
  | Readonly<{ state: 'empty' | 'unavailable' }>

type LiquidationBarsLike =
  | Readonly<{ state: 'available'; stale?: boolean; value?: readonly Readonly<{ bucketAt: string; longUsd: number; shortUsd: number }>[] }>
  | Readonly<{ state: 'empty' | 'unavailable' }>

type CapitalConditionsLike = Readonly<{
  state: string
  etf?: Readonly<{ state?: string; sourceId?: string; btc?: Readonly<{ rows?: readonly Readonly<{ tradingDate: string; netFlowUsd: number; observedAt?: string }>[] }>; eth?: Readonly<{ rows?: readonly Readonly<{ tradingDate: string; netFlowUsd: number; observedAt?: string }>[] }> }>
  coreStablecoins?: Readonly<{ observedAt?: string; dailyFlows?: readonly Readonly<{ tradingDate: string; netFlowUsd: number; totalUsd: number }>[] }>
}>

type OptionsCardLike = Readonly<{
  fearGreed?: Readonly<{ state?: string; points?: readonly Readonly<{ day?: string; observedAt?: string; score: number }>[] }>
  optionSkew?: Readonly<{ state?: string; points?: readonly Readonly<{ day?: string; observedAt?: string; riskReversal: number }>[] }>
}>

type DvolSeriesLike =
  | Readonly<{ state: 'available'; points?: readonly Readonly<{ day?: string; observedAt: string; value: number }>[] }>
  | Readonly<{ state: 'empty' | 'not-connected' | 'unavailable' }>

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
  if (smallest <= 8 * ONE_HOUR) return '8h'
  if (smallest <= DAY_MS) return '1d'
  return fallback
}

function canonicalTimeOf(observedAt: unknown, day: unknown): string | undefined {
  if (typeof observedAt === 'string' && Number.isFinite(Date.parse(observedAt))) return observedAt
  if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(day)) return `${day}T00:00:00.000Z`
  return undefined
}

function timeSeriesPoints<T>(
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


  // 资金费率 7d / OI 7d / 实际爆仓 24h（戌狗 derivatives 读口；形状不合或读不到显式标缺）
  const derivatives = lookup?.get<AnyReadPort>('derivatives')
  const funding = derivatives?.funding as Readonly<Record<string, unknown>> | undefined
  const queryFundingHistory = fnOf<(request: { asOf: string }) => Promise<FundingHistoryLike>>(funding?.queryFundingRateHistory)
  if (queryFundingHistory === undefined) {
    series.push({ key: 'funding-btc-7d', state: 'missing', reasonCode: 'derivatives-funding-not-wired', points: [] })
    series.push({ key: 'funding-eth-7d', state: 'missing', reasonCode: 'derivatives-funding-not-wired', points: [] })
  } else {
    try {
      const result = await queryFundingHistory({ asOf })
      if (result.state === 'available') {
        for (const asset of ['btc', 'eth'] as const) {
          const points = timeSeriesPoints(result[asset], (row) => canonicalTimeOf(row.observedAt, undefined), (row) => row.ratePercent,
            (atMs) => atMs >= asOfMs - 7 * DAY_MS && atMs <= asOfMs)
          if (points.length === 0) {
            series.push({ key: `funding-${asset}-7d`, state: 'missing', reasonCode: 'derivatives-funding-empty', points: [] })
          } else {
            series.push({
              key: `funding-${asset}-7d`, state: 'available', points,
              sourceId: 'binance-futures-positioning', observedAt: points[points.length - 1]!.at,
              resolution: resolutionOfPoints(points, '8h')
            })
          }
        }
      } else {
        const reasonCode = result.state === 'empty' ? 'derivatives-funding-empty' : 'derivatives-funding-unavailable'
        series.push({ key: 'funding-btc-7d', state: 'missing', reasonCode, points: [] })
        series.push({ key: 'funding-eth-7d', state: 'missing', reasonCode, points: [] })
      }
    } catch {
      series.push({ key: 'funding-btc-7d', state: 'missing', reasonCode: 'derivatives-funding-reader-threw', points: [] })
      series.push({ key: 'funding-eth-7d', state: 'missing', reasonCode: 'derivatives-funding-reader-threw', points: [] })
    }
  }

  const queryOpenInterestHistory = fnOf<(request: { asOf: string; window: '7d' }) => Promise<OpenInterestHistoryLike>>(funding?.queryOpenInterestHistory)
  if (queryOpenInterestHistory === undefined) {
    series.push({ key: 'oi-btc-7d', state: 'missing', reasonCode: 'derivatives-oi-not-wired', points: [] })
    series.push({ key: 'oi-eth-7d', state: 'missing', reasonCode: 'derivatives-oi-not-wired', points: [] })
  } else {
    try {
      const result = await queryOpenInterestHistory({ asOf, window: '7d' })
      if (result.state === 'available') {
        for (const asset of ['btc', 'eth'] as const) {
          const points = timeSeriesPoints(result[asset], (row) => canonicalTimeOf(row.observedAt, undefined), (row) => row.notionalUsd,
            (atMs) => atMs >= asOfMs - 7 * DAY_MS && atMs <= asOfMs)
          if (points.length === 0) {
            series.push({ key: `oi-${asset}-7d`, state: 'missing', reasonCode: 'derivatives-oi-empty', points: [] })
          } else {
            series.push({
              key: `oi-${asset}-7d`, state: 'available', points,
              sourceId: 'binance-futures-positioning', observedAt: points[points.length - 1]!.at,
              resolution: resolutionOfPoints(points, '1h')
            })
          }
        }
      } else {
        const reasonCode = result.state === 'empty' ? 'derivatives-oi-empty' : 'derivatives-oi-unavailable'
        series.push({ key: 'oi-btc-7d', state: 'missing', reasonCode, points: [] })
        series.push({ key: 'oi-eth-7d', state: 'missing', reasonCode, points: [] })
      }
    } catch {
      series.push({ key: 'oi-btc-7d', state: 'missing', reasonCode: 'derivatives-oi-reader-threw', points: [] })
      series.push({ key: 'oi-eth-7d', state: 'missing', reasonCode: 'derivatives-oi-reader-threw', points: [] })
    }
  }

  const readLiquidationBars = fnOf<(request: { asset: 'btc' | 'eth'; asOf: string }) => Promise<LiquidationBarsLike>>(derivatives?.readLiquidationBars)
  if (readLiquidationBars === undefined) {
    series.push({ key: 'liquidation-btc-24h', state: 'missing', reasonCode: 'derivatives-liquidation-not-wired', points: [] })
    series.push({ key: 'liquidation-eth-24h', state: 'missing', reasonCode: 'derivatives-liquidation-not-wired', points: [] })
  } else {
    for (const asset of ['btc', 'eth'] as const) {
      try {
        const result = await readLiquidationBars({ asset, asOf })
        if (result.state === 'available' && result.stale !== true) {
          const points = timeSeriesPoints(result.value,
            (row) => canonicalTimeOf(row.bucketAt, undefined),
            (row) => row.longUsd + row.shortUsd,
            (atMs) => atMs >= asOfMs - DAY_MS && atMs <= asOfMs)
          if (points.length === 0) {
            series.push({ key: `liquidation-${asset}-24h`, state: 'missing', reasonCode: 'derivatives-liquidation-empty', points: [] })
          } else {
            series.push({
              key: `liquidation-${asset}-24h`, state: 'available', points,
              sourceId: 'derivatives-liquidation-bars', observedAt: points[points.length - 1]!.at,
              resolution: resolutionOfPoints(points, '1h')
            })
          }
        } else {
          const reasonCode = result.state === 'available' && result.stale === true
            ? 'derivatives-liquidation-stale'
            : result.state === 'empty' ? 'derivatives-liquidation-empty' : 'derivatives-liquidation-unavailable'
          series.push({ key: `liquidation-${asset}-24h`, state: 'missing', reasonCode, points: [] })
        }
      } catch {
        series.push({ key: `liquidation-${asset}-24h`, state: 'missing', reasonCode: 'derivatives-liquidation-reader-threw', points: [] })
      }
    }
  }

  // ETF 净流 20 交易日 + 稳定币总供给 30d（未羊 funds-ledger 读口）
  const fundsLedger = lookup?.get<AnyReadPort>('funds-ledger')
  const queryCapitalConditions = fnOf<(request: { asOf: string }) => Promise<CapitalConditionsLike>>(fundsLedger?.queryCapitalConditionsSnapshot)
  if (queryCapitalConditions === undefined) {
    for (const key of ['etf-btc-20d', 'etf-eth-20d', 'stablecoin-30d']) {
      series.push({ key, state: 'missing', reasonCode: 'funds-ledger-capital-conditions-not-wired', points: [] })
    }
  } else {
    try {
      const result = await queryCapitalConditions({ asOf })
      const etf = result.etf
      if (etf?.state === 'available') {
        for (const asset of ['btc', 'eth'] as const) {
          const rows = (etf[asset] as Readonly<{ rows?: readonly Readonly<{ tradingDate: string; netFlowUsd: number; observedAt?: string }>[] }> | undefined)?.rows
          const points = timeSeriesPoints(rows, (row) => canonicalTimeOf(row.observedAt, row.tradingDate), (row) => row.netFlowUsd)
            .slice(-20)
          if (points.length === 0) {
            series.push({ key: `etf-${asset}-20d`, state: 'missing', reasonCode: 'funds-ledger-etf-empty', points: [] })
          } else {
            series.push({
              key: `etf-${asset}-20d`, state: 'available', points,
              sourceId: etf.sourceId ?? 'cryptoetf-etf-flows', observedAt: points[points.length - 1]!.at, resolution: '1d'
            })
          }
        }
      } else {
        const reasonCode = result.state === 'empty' ? 'funds-ledger-etf-empty' : 'funds-ledger-etf-unavailable'
        series.push({ key: 'etf-btc-20d', state: 'missing', reasonCode, points: [] })
        series.push({ key: 'etf-eth-20d', state: 'missing', reasonCode, points: [] })
      }
      const stablecoins = result.coreStablecoins
      const flows = stablecoins?.dailyFlows
      const points = timeSeriesPoints(flows, (row) => canonicalTimeOf(undefined, row.tradingDate), (row) => row.totalUsd).slice(-30)
      if (points.length === 0) {
        const reasonCode = result.state === 'empty'
          ? 'funds-ledger-capital-conditions-empty'
          : result.state === 'available' ? 'funds-ledger-stablecoin-series-unavailable' : 'funds-ledger-capital-conditions-unavailable'
        series.push({ key: 'stablecoin-30d', state: 'missing', reasonCode, points: [] })
      } else {
        series.push({
          key: 'stablecoin-30d', state: 'available', points,
          sourceId: 'defillama-stablecoins', observedAt: points[points.length - 1]!.at, resolution: '1d'
        })
      }
    } catch {
      for (const key of ['etf-btc-20d', 'etf-eth-20d', 'stablecoin-30d']) {
        series.push({ key, state: 'missing', reasonCode: 'funds-ledger-capital-conditions-reader-threw', points: [] })
      }
    }
  }

  // 恐贪 30d / 25Δ 偏斜 7d / DVOL 7d（寅虎 sentiment 读口）
  const sentiment = lookup?.get<AnyReadPort>('sentiment')
  const queryOptionsCard = fnOf<(request: { asOf: string; timeZone: string; windowDays: 30 }) => Promise<OptionsCardLike>>(sentiment?.querySentimentOptionsCard)
  if (queryOptionsCard === undefined) {
    series.push({ key: 'feargreed-30d', state: 'missing', reasonCode: 'sentiment-options-not-wired', points: [] })
    series.push({ key: 'skew-7d', state: 'missing', reasonCode: 'sentiment-options-not-wired', points: [] })
  } else {
    try {
      const card = await queryOptionsCard({ asOf, timeZone: 'UTC', windowDays: 30 })
      const fear = card.fearGreed
      if (fear?.state === 'available') {
        const points = timeSeriesPoints(fear.points, (row) => canonicalTimeOf(row.observedAt, row.day), (row) => row.score)
          .slice(-30)
        if (points.length === 0) {
          series.push({ key: 'feargreed-30d', state: 'missing', reasonCode: 'sentiment-fear-greed-empty', points: [] })
        } else {
          series.push({
            key: 'feargreed-30d', state: 'available', points,
            sourceId: 'alternative-fear-greed', observedAt: points[points.length - 1]!.at, resolution: '1d'
          })
        }
      } else {
        series.push({
          key: 'feargreed-30d', state: 'missing',
          reasonCode: fear?.state === 'empty' ? 'sentiment-fear-greed-empty' : 'sentiment-fear-greed-unavailable', points: []
        })
      }
      const skew = card.optionSkew
      if (skew?.state === 'available') {
        const points = timeSeriesPoints(skew.points, (row) => canonicalTimeOf(row.observedAt, row.day), (row) => row.riskReversal,
          (atMs) => atMs >= asOfMs - 7 * DAY_MS && atMs <= asOfMs)
        if (points.length === 0) {
          series.push({ key: 'skew-7d', state: 'missing', reasonCode: 'sentiment-skew-empty', points: [] })
        } else {
          series.push({
            key: 'skew-7d', state: 'available', points,
            sourceId: 'deribit-options', observedAt: points[points.length - 1]!.at, resolution: '1d'
          })
        }
      } else {
        const reasonCode = skew?.state === 'empty' ? 'sentiment-skew-empty'
          : skew?.state === 'not-connected' ? 'sentiment-skew-not-connected' : 'sentiment-skew-unavailable'
        series.push({ key: 'skew-7d', state: 'missing', reasonCode, points: [] })
      }
    } catch {
      series.push({ key: 'feargreed-30d', state: 'missing', reasonCode: 'sentiment-options-reader-threw', points: [] })
      series.push({ key: 'skew-7d', state: 'missing', reasonCode: 'sentiment-options-reader-threw', points: [] })
    }
  }

  const readDvolSeries = fnOf<(request: { index: 'BTC' | 'ETH'; days: number; asOf: string }) => Promise<DvolSeriesLike>>(sentiment?.readDvolSeries)
  if (readDvolSeries === undefined) {
    series.push({ key: 'dvol-btc-7d', state: 'missing', reasonCode: 'sentiment-dvol-not-wired', points: [] })
    series.push({ key: 'dvol-eth-7d', state: 'missing', reasonCode: 'sentiment-dvol-not-wired', points: [] })
  } else {
    for (const [asset, index] of [['btc', 'BTC'], ['eth', 'ETH']] as const) {
      try {
        const result = await readDvolSeries({ index, days: 7, asOf })
        if (result.state === 'available') {
          const points = timeSeriesPoints(result.points, (row) => canonicalTimeOf(row.observedAt, row.day), (row) => row.value)
          if (points.length === 0) {
            series.push({ key: `dvol-${asset}-7d`, state: 'missing', reasonCode: 'sentiment-dvol-empty', points: [] })
          } else {
            series.push({
              key: `dvol-${asset}-7d`, state: 'available', points,
              sourceId: 'deribit-options', observedAt: points[points.length - 1]!.at, resolution: '1d'
            })
          }
        } else {
          const reasonCode = result.state === 'empty' ? 'sentiment-dvol-empty'
            : result.state === 'not-connected' ? 'sentiment-dvol-not-connected' : 'sentiment-dvol-unavailable'
          series.push({ key: `dvol-${asset}-7d`, state: 'missing', reasonCode, points: [] })
        }
      } catch {
        series.push({ key: `dvol-${asset}-7d`, state: 'missing', reasonCode: 'sentiment-dvol-reader-threw', points: [] })
      }
    }
  }

  return { schemaVersion: 1, asOf, series }
}

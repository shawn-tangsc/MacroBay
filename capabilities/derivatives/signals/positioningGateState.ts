/**
 * 戌狗信号状态的读取（X5/X6，2026-12-24）：从**这一次运行自己的快照事实** + 三个补充读口
 * 拼出 `PositioningGateState`，供 `positioningTriggerEvaluation` 求值。
 *
 * 纪律：
 * - 数值全部照抄给到的原样（不凑整成 0）；缺的字段保持 `undefined`，由求值器写具名缺口；
 * - 价格 4h / 持仓 15 分钟变化 / 多空比上一小时不在分析事实里，单独从读口补；
 * - 不读账户、不调模型。
 */
import type {
  PositioningGateAsset,
  PositioningGateAssetState,
  PositioningGateState
} from '../analysis/positioningTriggerEvaluation'

type FactLike = Readonly<{
  metric?: unknown
  subject?: unknown
  value?: unknown
  observedAt?: unknown
  asOf?: unknown
}>

export type PositioningSignalReads = Readonly<{
  /** 这一次的冻结快照事实（含 X4 的预估费率 / 强平带 / 三组分位）。 */
  buildFacts: (asOf: string) => Promise<readonly unknown[]>
  /** 4 小时价格收益（百分数）；读不到返回空对象。 */
  readPrice4hPct: (asOf: string) => Promise<Partial<Record<'BTC' | 'ETH', number>>>
  /** 最近一个 15 分钟桶的持仓环比（百分数）。 */
  readOpenInterestChange15mPct: (asOf: string) => Promise<Partial<Record<'BTC' | 'ETH', number>>>
  /** 多空比当前 / 上一个小时桶（topPositions 与 allAccounts）。 */
  readRatios: (asOf: string) => Promise<Partial<Record<'BTC' | 'ETH', Readonly<{
    topPositions: number
    previousTopPositions?: number
    allAccounts: number
    previousAllAccounts?: number
  }>>>>
}>

function finiteOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function assetOfSubject(subject: unknown): PositioningGateAsset | undefined {
  return subject === 'BTC' ? 'BTC' : subject === 'ETH' ? 'ETH' : undefined
}

function factsOf(raw: readonly unknown[]): readonly FactLike[] {
  return raw.filter((entry): entry is FactLike => entry !== null && typeof entry === 'object' && !Array.isArray(entry))
}

/** 同一 (metric, asset) 可能有多个结算点：按 observedAt 升序返回。 */
function seriesOf(facts: readonly FactLike[], metric: string, asset: PositioningGateAsset): readonly FactLike[] {
  return facts
    .filter(fact => fact.metric === metric && assetOfSubject(fact.subject) === asset)
    .sort((left, right) => String(left.observedAt ?? '') < String(right.observedAt ?? '') ? -1 : 1)
}

function latestNumber(facts: readonly FactLike[], metric: string, asset: PositioningGateAsset): number | undefined {
  const series = seriesOf(facts, metric, asset)
  return finiteOf(series.at(-1)?.value)
}

function latestString(facts: readonly FactLike[], metric: string, asset: PositioningGateAsset): string | undefined {
  return stringOf(seriesOf(facts, metric, asset).at(-1)?.value)
}

function assetStateOf(
  facts: readonly FactLike[],
  asset: PositioningGateAsset,
  supplements: Readonly<{
    price4h?: number
    oi15m?: number
    ratios?: Readonly<{ topPositions: number; previousTopPositions?: number; allAccounts: number; previousAllAccounts?: number }>
  }>
): PositioningGateAssetState {
  const fundingSeries = seriesOf(facts, 'funding-rate-percent', asset)
  const ratio = supplements.ratios
  return Object.freeze({
    ...(latestNumber(facts, 'open-interest-change-24h-pct', asset) === undefined ? {} : { openInterestChange24hPct: latestNumber(facts, 'open-interest-change-24h-pct', asset) }),
    ...(supplements.oi15m === undefined ? {} : { openInterestChange15mPct: supplements.oi15m }),
    ...(latestNumber(facts, 'open-interest-change-4h-pct', asset) === undefined ? {} : { openInterestChange4hPct: latestNumber(facts, 'open-interest-change-4h-pct', asset) }),
    ...(latestNumber(facts, 'open-interest-change-4h-percentile', asset) === undefined ? {} : { openInterestChange4hPercentile: latestNumber(facts, 'open-interest-change-4h-percentile', asset) }),
    ...(latestNumber(facts, 'open-interest-change-24h-percentile', asset) === undefined ? {} : { openInterestChange24hPercentile: latestNumber(facts, 'open-interest-change-24h-percentile', asset) }),
    ...(latestNumber(facts, 'price-return-24h', asset) === undefined ? {} : { priceReturn24hPct: latestNumber(facts, 'price-return-24h', asset) }),
    ...(supplements.price4h === undefined ? {} : { priceReturn4hPct: supplements.price4h }),
    ...(latestNumber(facts, 'price-return-15m', asset) === undefined ? {} : { priceReturn15mPct: latestNumber(facts, 'price-return-15m', asset) }),
    ...(finiteOf(fundingSeries.at(-1)?.value) === undefined ? {} : { fundingRatePct: finiteOf(fundingSeries.at(-1)?.value) }),
    ...(finiteOf(fundingSeries.at(-2)?.value) === undefined ? {} : { fundingPreviousRatePct: finiteOf(fundingSeries.at(-2)?.value) }),
    ...(latestNumber(facts, 'funding-rate-percentile', asset) === undefined ? {} : { fundingRatePercentile: latestNumber(facts, 'funding-rate-percentile', asset) }),
    ...(latestNumber(facts, 'funding-estimated-rate-percent', asset) === undefined ? {} : { fundingEstimatedRatePct: latestNumber(facts, 'funding-estimated-rate-percent', asset) }),
    ...(latestString(facts, 'funding-next-settlement-at', asset) === undefined ? {} : { fundingNextSettlementAt: latestString(facts, 'funding-next-settlement-at', asset) }),
    ...(ratio === undefined ? {} : {
      ratioTopPositions: ratio.topPositions,
      ratioAllAccounts: ratio.allAccounts,
      ...(ratio.previousTopPositions === undefined ? {} : { ratioTopPositionsPrevious: ratio.previousTopPositions }),
      ...(ratio.previousAllAccounts === undefined ? {} : { ratioAllAccountsPrevious: ratio.previousAllAccounts })
    }),
    ...(latestNumber(facts, 'long-short-ratio-top-position-percentile', asset) === undefined ? {} : { ratioTopPositionsPercentile: latestNumber(facts, 'long-short-ratio-top-position-percentile', asset) }),
    ...(latestNumber(facts, 'liquidation-band-below-distance-pct', asset) === undefined ? {} : { liquidationBandBelowDistancePct: latestNumber(facts, 'liquidation-band-below-distance-pct', asset) }),
    ...(latestNumber(facts, 'liquidation-band-below-notional-usd', asset) === undefined ? {} : { liquidationBandBelowNotionalUsd: latestNumber(facts, 'liquidation-band-below-notional-usd', asset) }),
    ...(latestNumber(facts, 'liquidation-band-above-distance-pct', asset) === undefined ? {} : { liquidationBandAboveDistancePct: latestNumber(facts, 'liquidation-band-above-distance-pct', asset) }),
    ...(latestNumber(facts, 'liquidation-band-above-notional-usd', asset) === undefined ? {} : { liquidationBandAboveNotionalUsd: latestNumber(facts, 'liquidation-band-above-notional-usd', asset) }),
    ...(latestNumber(facts, 'liquidation-map-total-notional-usd', asset) === undefined ? {} : { liquidationTotalNotionalUsd: latestNumber(facts, 'liquidation-map-total-notional-usd', asset) })
  })
}

/** 读一次当前状态。任何补充读口失败都按「这一块没有」处理，不编 0。 */
export async function readPositioningGateState(
  reads: PositioningSignalReads,
  asOf: string
): Promise<Readonly<{ state: PositioningGateState; facts: readonly unknown[] }>> {
  const [factsRaw, price4h, oi15m, ratios] = await Promise.all([
    reads.buildFacts(asOf).catch(() => [] as readonly unknown[]),
    reads.readPrice4hPct(asOf).catch(() => ({} as Partial<Record<'BTC' | 'ETH', number>>)),
    reads.readOpenInterestChange15mPct(asOf).catch(() => ({} as Partial<Record<'BTC' | 'ETH', number>>)),
    reads.readRatios(asOf).catch(() => ({} as Partial<Record<'BTC' | 'ETH', Readonly<{
      topPositions: number
      previousTopPositions?: number
      allAccounts: number
      previousAllAccounts?: number
    }>>>))
  ])
  const facts = factsOf(factsRaw)
  const state: PositioningGateState = Object.freeze({
    asOf,
    assets: Object.freeze({
      BTC: assetStateOf(facts, 'BTC', {
        ...(price4h.BTC === undefined ? {} : { price4h: price4h.BTC }),
        ...(oi15m.BTC === undefined ? {} : { oi15m: oi15m.BTC }),
        ...(ratios.BTC === undefined ? {} : { ratios: ratios.BTC })
      }),
      ETH: assetStateOf(facts, 'ETH', {
        ...(price4h.ETH === undefined ? {} : { price4h: price4h.ETH }),
        ...(oi15m.ETH === undefined ? {} : { oi15m: oi15m.ETH }),
        ...(ratios.ETH === undefined ? {} : { ratios: ratios.ETH })
      })
    })
  })
  return Object.freeze({ state, facts: factsRaw })
}

/**
 * 戌狗一份判断的结构化底稿（2026-12-24 X3/X7）：**规则代码生成，不让模型自由写**。
 *
 * 进能力工作日志 `payload.judgement`，供复盘与后续读口使用。分工：
 * - 仓位状态五档（新多 / 空头回补 / 新空 / 多头被清 / 判不出）只由
 *   `open-interest-change-24h-pct` × `price-return-24h` 的符号查表得到；缺哪条腿就写哪条，
 *   不落 `undecided`、不拿另一条腿顶、不补 0；
 * - `watch[]` 的三条固定读数、读数引用与阈值方向只从这次运行自己的快照事实里取；
 * - X4 尚未进快照的读数（强平带距离 / 带厚、结算前预估、分位）在这份判断里按四态
 *   **具名写缺**，不填数字、不补 0；等 X4 接线后再变成 available。
 *
 * 这里不读库、不调模型、不做词表/正则拦截。
 */
import { DERIVATIVES_ANALYSIS_FACT_METRICS } from '../contracts/derivativesAnalysisExtras'
import type { PositioningGateTriggerId } from './positioningGates'
import { positioningGateTriggerIds } from './positioningGates'

const POSITIONING_ASSETS = Object.freeze(['BTC', 'ETH'] as const)
export type PositioningAsset = (typeof POSITIONING_ASSETS)[number]

export type PositioningPositionState =
  | 'new-long'
  | 'short-covering'
  | 'new-short'
  | 'long-flushed'
  | 'unclear'

export const positioningPositionStateIds: readonly PositioningPositionState[] = Object.freeze([
  'new-long', 'short-covering', 'new-short', 'long-flushed', 'unclear'
])

export type PositioningPositionStateReading = Readonly<{
  state: PositioningPositionState
  /** 判不出时缺的是哪条腿（用事实的 metric 键）；不缺腿时为空数组。 */
  missing: readonly string[]
  /** 判不出的原因里另一类：两条腿都读到但有一边恰好为 0，无法落象限。 */
  reason?: 'zero-change'
  /** 用来判定的两个输入；缺的腿不写。 */
  inputs: Readonly<{
    openInterestChange24hPct?: number
    priceReturn24hPct?: number
  }>
}>

/** 读数的四态（与读者面同一套说法）：读得到 / 读不到 / 确实没有 / 未启用 / 数据过期。 */
export type PositioningReadingState =
  | Readonly<{ state: 'available'; value: number; observedAt: string }>
  | Readonly<{ state: 'unavailable'; reason: string }>
  | Readonly<{ state: 'missing'; reason: string }>
  | Readonly<{ state: 'disabled'; reason: string }>
  | Readonly<{ state: 'stale'; reason: string }>

export type PositioningWatchItem = Readonly<{
  readingKey: string
  unit: 'percent' | null
  assets: Readonly<Record<PositioningAsset, PositioningReadingState>>
  /** 只有带「什么时候」的读数才有：如预估费率旁边挂下一次结算时刻（UTC ISO）。 */
  at?: Readonly<Partial<Record<PositioningAsset, string>>>
}>

export type PositioningFlipCondition = Readonly<{
  asset: PositioningAsset
  readingKey: 'open-interest-change-24h-pct' | 'price-return-24h'
  /** 越过阈值的比较方向：gte / lte。 */
  op: 'gte' | 'lte'
  threshold: number
  /** 用于复盘时认这段条件说的是「离开当前象限」。 */
  intent: 'state-exit'
}>

export type PositioningReadingRef = Readonly<{
  metric: string
  subject: string
  value: number | string
  unit: string | null
  observedAt: string
  sourceId: string
}>

export type PositioningJudgement = Readonly<{
  schemaVersion: 1
  triggerType: PositioningGateTriggerId
  /** 信号强度：运行上下文今天没带这项（等信号线接线后填），没有就写 null，不猜。 */
  triggerStrength: 'medium' | 'high' | null
  positionState: Readonly<Record<PositioningAsset, PositioningPositionStateReading>>
  watch: readonly PositioningWatchItem[]
  flipConditions: readonly PositioningFlipCondition[]
  readingRefs: readonly PositioningReadingRef[]
  asOf: string
  scope: Readonly<{ venue: 'binance-usdm-futures'; assets: readonly PositioningAsset[]; window: '24h' }>
}>

/** 进 `readingRefs` 与「谁在加 / 筹码在哪」的固定读数（X4 未到的 kline/带厚类不在此列）。 */
export const POSITIONING_JUDGEMENT_METRICS: readonly string[] = Object.freeze([
  'open-interest-notional-usd',
  'open-interest-change-24h-pct',
  'price-return-24h',
  'funding-rate-percent',
  'long-short-ratio-top-position',
  'long-short-ratio-top-account',
  'long-short-ratio-all-account',
  'footprint-densest-low-usd',
  'footprint-densest-high-usd',
  'footprint-densest-share-percent',
  'footprint-densest-distance-pct',
  // X4（2026-12-24 已进分析快照）：预估费率 / 下次结算 / 基差、强平带估算、三组分位。
  ...Object.values(DERIVATIVES_ANALYSIS_FACT_METRICS)
])

type RawFact = Readonly<{
  metric?: unknown
  subject?: unknown
  value?: unknown
  unit?: unknown
  observedAt?: unknown
  asOf?: unknown
  sourceId?: unknown
}>

function asFact(entry: unknown): RawFact | undefined {
  return entry !== null && typeof entry === 'object' && !Array.isArray(entry)
    ? entry as RawFact
    : undefined
}

function finiteOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function assetOf(subject: unknown): PositioningAsset | undefined {
  const text = stringOf(subject)
  return text === 'BTC' || text === 'ETH' ? text : undefined
}

function latestIndex(facts: readonly RawFact[]): Map<string, RawFact> {
  const latest = new Map<string, RawFact>()
  for (const fact of facts) {
    const metric = stringOf(fact.metric)
    const asset = assetOf(fact.subject)
    const observedAt = stringOf(fact.observedAt)
    if (metric === undefined || asset === undefined || observedAt === undefined) continue
    const key = `${metric}|${asset}`
    const previous = latest.get(key)
    if (previous === undefined || String(previous.observedAt) <= observedAt) latest.set(key, fact)
  }
  return latest
}

function numberReading(latest: Map<string, RawFact>, metric: string, asset: PositioningAsset): PositioningReadingState {
  const fact = latest.get(`${metric}|${asset}`)
  const value = fact === undefined ? undefined : finiteOf(fact.value)
  const observedAt = fact === undefined ? undefined : stringOf(fact.observedAt)
  if (value === undefined || observedAt === undefined) {
    return Object.freeze({ state: 'unavailable' as const, reason: 'not-in-snapshot' })
  }
  return Object.freeze({ state: 'available' as const, value, observedAt })
}

function sameInstantOf(latest: Map<string, RawFact>, metric: string, asset: PositioningAsset): string | undefined {
  return stringOf(latest.get(`${metric}|${asset}`)?.value)
}

export function resolvePositionState(input: Readonly<{
  openInterestChange24hPct?: number
  priceReturn24hPct?: number
}>): PositioningPositionStateReading {
  const change = finiteOf(input.openInterestChange24hPct)
  const price = finiteOf(input.priceReturn24hPct)
  const missing: string[] = []
  if (change === undefined) missing.push('open-interest-change-24h-pct')
  if (price === undefined) missing.push('price-return-24h')
  const inputs = Object.freeze({
    ...(change === undefined ? {} : { openInterestChange24hPct: change }),
    ...(price === undefined ? {} : { priceReturn24hPct: price })
  })
  if (change === undefined || price === undefined) {
    return Object.freeze({ state: 'unclear' as const, missing: Object.freeze(missing), inputs })
  }
  if (change === 0 || price === 0) {
    return Object.freeze({ state: 'unclear' as const, missing: Object.freeze([]), reason: 'zero-change' as const, inputs })
  }
  const state: PositioningPositionState =
    price > 0
      ? (change > 0 ? 'new-long' : 'short-covering')
      : (change > 0 ? 'new-short' : 'long-flushed')
  return Object.freeze({ state, missing: Object.freeze([]), inputs })
}

/** 从触发键认触发类型：新键名直接匹配；旧两条信号按原规则键映射；其余算日常读数。 */
export function triggerTypeOf(triggerKey: string | null | undefined): PositioningGateTriggerId {
  const key = typeof triggerKey === 'string' ? triggerKey : ''
  for (const id of positioningGateTriggerIds) {
    if (key === id || key.endsWith(`.${id}`) || key.includes(id)) return id
  }
  if (key.includes('liquidation-proxy')) return 'oi-flush'
  return 'daily'
}

/**
 * 从这次运行自己的快照事实生成判断底稿。没有任何本线读数时返回 undefined
 * （调用方继续用既有的 `completeness: 'no-reading'` 形状，不把空判断混进记录）。
 */
export function positioningJudgementFromFacts(input: Readonly<{
  facts: readonly unknown[]
  triggerKey?: string | null
  /** 事实里没有 asOf 时的兜底时刻（按调用方给的来）。 */
  asOf?: string
}>): PositioningJudgement | undefined {
  const facts = input.facts.map(asFact).filter((fact): fact is RawFact => fact !== undefined)
  if (facts.length === 0) return undefined
  const latest = latestIndex(facts)
  const hasOwnReading = POSITIONING_JUDGEMENT_METRICS.some(metric =>
    POSITIONING_ASSETS.some(asset => latest.has(`${metric}|${asset}`)))
  if (!hasOwnReading) return undefined

  const positionState = Object.freeze(Object.fromEntries(
    POSITIONING_ASSETS.map(asset => {
      const change = latest.get(`open-interest-change-24h-pct|${asset}`)
      const price = latest.get(`price-return-24h|${asset}`)
      return [asset, resolvePositionState({
        ...(change === undefined ? {} : { openInterestChange24hPct: finiteOf(change.value) }),
        ...(price === undefined ? {} : { priceReturn24hPct: finiteOf(price.value) })
      })]
    })
  ) as Readonly<Record<PositioningAsset, PositioningPositionStateReading>>)

  const assetStatesOf = (metric: string): Readonly<Record<PositioningAsset, PositioningReadingState>> =>
    Object.freeze(Object.fromEntries(POSITIONING_ASSETS.map(asset => [
      asset, numberReading(latest, metric, asset)
    ])) as Readonly<Record<PositioningAsset, PositioningReadingState>>)
  const settlementAt = Object.freeze(Object.fromEntries(
    POSITIONING_ASSETS.flatMap(asset => {
      const at = sameInstantOf(latest, DERIVATIVES_ANALYSIS_FACT_METRICS.fundingNextSettlementAt, asset)
      return at === undefined ? [] : [[asset, at]]
    })
  ) as Readonly<Partial<Record<PositioningAsset, string>>>)
  // 要盯的三件事：下一次结算的预估费率、OI 是否转增/转减、最近强平带的距离。缺的按四态具名写缺。
  const watch: readonly PositioningWatchItem[] = Object.freeze([
    Object.freeze({
      readingKey: DERIVATIVES_ANALYSIS_FACT_METRICS.fundingEstimatedRatePercent,
      unit: 'percent' as const,
      assets: assetStatesOf(DERIVATIVES_ANALYSIS_FACT_METRICS.fundingEstimatedRatePercent),
      ...(Object.keys(settlementAt).length === 0 ? {} : { at: settlementAt })
    }),
    Object.freeze({
      readingKey: 'open-interest-change-24h-pct',
      unit: 'percent' as const,
      assets: assetStatesOf('open-interest-change-24h-pct')
    }),
    Object.freeze({
      readingKey: DERIVATIVES_ANALYSIS_FACT_METRICS.liquidationBandBelowDistancePct,
      unit: 'percent' as const,
      assets: assetStatesOf(DERIVATIVES_ANALYSIS_FACT_METRICS.liquidationBandBelowDistancePct)
    })
  ])

  const flipConditions: PositioningFlipCondition[] = []
  for (const asset of POSITIONING_ASSETS) {
    const reading = positionState[asset]
    if (reading.state === 'unclear') continue
    const change = reading.inputs.openInterestChange24hPct!
    const price = reading.inputs.priceReturn24hPct!
    flipConditions.push(
      Object.freeze({
        asset,
        readingKey: 'open-interest-change-24h-pct' as const,
        op: change > 0 ? 'lte' as const : 'gte' as const,
        threshold: 0,
        intent: 'state-exit' as const
      }),
      Object.freeze({
        asset,
        readingKey: 'price-return-24h' as const,
        op: price > 0 ? 'lte' as const : 'gte' as const,
        threshold: 0,
        intent: 'state-exit' as const
      })
    )
  }

  const readingRefs: PositioningReadingRef[] = []
  for (const metric of POSITIONING_JUDGEMENT_METRICS) {
    for (const asset of POSITIONING_ASSETS) {
      const fact = latest.get(`${metric}|${asset}`)
      if (fact === undefined) continue
      const numeric = finiteOf(fact.value)
      const text = stringOf(fact.value)
      const value = numeric ?? text
      const observedAt = stringOf(fact.observedAt)
      const sourceId = stringOf(fact.sourceId)
      if (value === undefined || observedAt === undefined || sourceId === undefined) continue
      readingRefs.push(Object.freeze({
        metric,
        subject: asset,
        value,
        unit: stringOf(fact.unit) ?? null,
        observedAt,
        sourceId
      }))
    }
  }

  const asOf = facts
    .map(fact => stringOf(fact.asOf))
    .filter((value): value is string => value !== undefined)
    .sort()
    .at(-1) ?? input.asOf ?? ''

  return Object.freeze({
    schemaVersion: 1 as const,
    triggerType: triggerTypeOf(input.triggerKey),
    // 运行上下文今天没有信号强度；不猜，写 null。
    triggerStrength: null,
    positionState,
    watch,
    flipConditions: Object.freeze(flipConditions),
    readingRefs: Object.freeze(readingRefs),
    asOf,
    scope: Object.freeze({
      venue: 'binance-usdm-futures' as const,
      assets: POSITIONING_ASSETS,
      window: '24h' as const
    })
  })
}

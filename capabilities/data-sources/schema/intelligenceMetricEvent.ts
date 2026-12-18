export type MetricEventKind =
  | 'rate'
  | 'inflation'
  | 'employment'
  | 'growth'
  | 'liquidity'
  | 'treasury-yield'
  | 'dollar'
  | 'defi-tvl'
  | 'market-cap'
  | 'fear-greed'
  | 'spot-market'
  | 'funding-rate'
  | 'open-interest'
  | 'long-short-ratio'
  /** 信用利差与波动率（用户 2026-12-13 批的领先读数）：与利率/美元不是同一种读数，各占一个值。 */
  | 'credit-spread'
  | 'volatility'

export type MetricComparisonBasis =
  | 'actual-vs-forecast'
  | 'actual-vs-previous'
  | 'period-change'
  | 'threshold'
  | 'level'

export type MetricSurpriseDirection = 'above' | 'below' | 'inline' | 'up' | 'down' | 'unknown'

/**
 * 采集侧只产出草稿；完整事件（带 `metricEventId` / `itemId` / `metricVersion`）
 * 是判读形状，唯一一份在 `capabilities/intelligence/schema/intelligenceMetricEvent.ts`。
 *
 * 这里写成显式字段表而不是 `Omit<…>`：data-sources 不许 import 能力包（G11），
 * 所以不能引用那边的类型做派生。两处字段必须一致——改一处就改另一处。
 */
export type MetricIntelligenceEventDraft = {
  sourceId: string
  metricKey: string
  metricName: string
  metricKind: MetricEventKind
  actual: number
  forecast?: number
  previous?: number
  unit?: string
  period?: string
  releaseTime: string
  comparisonBasis: MetricComparisonBasis
  surpriseDirection: MetricSurpriseDirection
  surpriseMagnitude?: number
  rawValueJson?: string
}

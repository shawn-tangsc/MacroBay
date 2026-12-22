import type {
  MetricComparisonBasis,
  MetricEventKind,
  MetricSurpriseDirection
} from '@capabilities/data-sources'

/**
 * 判读侧的宏观/市场指标事件形状（intelligence 能力包）。
 *
 * G11-5（2026-12-19）按符号切：采集侧只产出 `MetricIntelligenceEventDraft`
 * （`capabilities/data-sources/schema/intelligenceMetricEvent.ts`），落库后的完整事件
 * （带 `metricEventId` / `itemId` / `metricVersion`）属判读，随本包走。
 * 两种口径的枚举 `MetricEventKind` / `MetricComparisonBasis` 仍由 data-sources 持有。
 */
export type MetricIntelligenceEvent = {
  metricEventId: string
  itemId: string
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
  metricVersion: string
}

/**
 * 指标类 REST 源的**解析器注册表**（G11-1 阶段 1）。
 *
 * 框架不再 import 任何具体域的 parser；能力/产品装配时按 source id 注册。
 * 未注册的 source 必须抛具名错误 `no-parser-for-source:<id>`，不静默跳过。
 */
import type { IntelligenceSourceConfig } from '../schema/intelligenceSource'
import type { MetricIntelligenceEventDraft } from '../schema/intelligenceMetricEvent'

export type MetricSourceParserPayloadMeta = Readonly<{
  metricKey?: string
  seriesId?: string
}>

export type MetricSourceParser = (
  payload: unknown,
  config: IntelligenceSourceConfig,
  payloadMeta?: MetricSourceParserPayloadMeta
) => MetricIntelligenceEventDraft[]

const parsers = new Map<string, MetricSourceParser>()

export function registerMetricSourceParser(sourceId: string, parser: MetricSourceParser): void {
  const id = sourceId.trim()
  if (id === '') throw new Error('metric-source-parser-empty-source-id')
  parsers.set(id, parser)
}

export function registeredMetricSourceParserOf(sourceId: string): MetricSourceParser | undefined {
  return parsers.get(sourceId)
}

/** 用例清理：注册表是进程级单例。 */
export function resetMetricSourceParserRegistryForTests(): void {
  parsers.clear()
}

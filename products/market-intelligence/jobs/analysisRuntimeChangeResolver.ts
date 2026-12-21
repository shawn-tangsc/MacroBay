/**
 * 产品薄装配：「载荷条目 → AnalysisChange」解析机制已迁入
 * `@platform/ai/analysis-run/run/analysisRuntimeChangeResolver`；这里只注入本产品的域规则、
 * 事件组类型映射与 intelligence 的严重度判定端口。
 */
import type { AnalysisDomain, EventGroupType } from '@capabilities/briefing/browser'
import { resolveItemDomain } from '@capabilities/shared-contracts'
import {
  decideItemTriggerSeverity,
  isNewsSeveritySource,
  readLatestNewsSentiment,
  type NewsSentimentRecord,
  type PersistedNewsItemReader
} from '@capabilities/intelligence'
import {
  createAnalysisChangeResolver as createPlatformResolver,
  type ChangeIntent as PlatformChangeIntent,
  type ChangeResolution as PlatformChangeResolution
} from '@platform/ai/analysis-run/run/analysisRuntimeChangeResolver'

import type { IntelligencePipeline } from '../application/intelligencePipeline'
import type { AnalysisChange as PlatformAnalysisChange } from '@platform/ai/analysis-run/run/eventGroupService'

export type AnalysisChange = PlatformAnalysisChange<AnalysisDomain, EventGroupType>
export type ChangeIntent = PlatformChangeIntent
export type ChangeResolution = PlatformChangeResolution<AnalysisChange>

/** 域 → 事件组类型：本产品的领域映射，机制不认识具体值。 */
function groupTypeOf(domain: AnalysisDomain): EventGroupType {
  return domain === 'macro'
    ? 'macro'
    : domain === 'capital'
      ? 'capital'
      : domain === 'funding'
        ? 'funding'
        : domain === 'cross-asset'
          ? 'cross-asset'
          : 'sentiment'
}

export function createAnalysisChangeResolver(deps: Readonly<{
  pipeline: Pick<IntelligencePipeline, 'listItems' | 'listRevisions'>
  /**
   * 按 itemId 读持久化完整条目的读口：给了就**只认它**；没给（headless 与用例）才回落到
   * `pipeline.listItems()`，那是装配缺省，不是第二种判断。
   */
  readItem?: PersistedNewsItemReader
  latestNewsSentiment?: Parameters<typeof readLatestNewsSentiment>[0]
  now: () => string
  /** 拒绝要留痕：日志是这一层唯一能落的地方。 */
  log?: (entry: Readonly<{ level: 'warn'; message: string; metadata?: Readonly<Record<string, unknown>> }>) => void
}>): (payload: unknown, intent?: ChangeIntent) => Promise<ChangeResolution> {
  return createPlatformResolver<NewsSentimentRecord, AnalysisDomain, EventGroupType>({
    pipeline: deps.pipeline,
    ...(deps.readItem === undefined ? {} : { readItem: deps.readItem }),
    ...(deps.latestNewsSentiment === undefined ? {} : { latestVerdict: deps.latestNewsSentiment }),
    now: deps.now,
    ...(deps.log === undefined ? {} : { log: deps.log }),
    resolveItemDomain,
    newsItemDomain: 'sentiment',
    groupTypeOf,
    severity: { isNewsSeveritySource, decideItemTriggerSeverity, readLatestVerdict: readLatestNewsSentiment }
  })
}

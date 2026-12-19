import type {
  AnalysisRun, AnalysisSummary, Prediction, TimelineEntry
} from '@capabilities/briefing/browser'
import {
  buildAnalysisSummary as platformBuildAnalysisSummary,
  buildPredictionRecords as platformBuildPredictionRecords,
  buildPublishedTimeline as platformBuildPublishedTimeline,
  makeAnalysisRecordId,
  type AnalysisRecordBuilderPolicy
} from '@platform/ai/analysis-run/run/recordBuilders'
import type { ValidatedAnalysisModelOutput } from './analysisOutputValidator'

/**
 * 一次运行的「记录」怎么从模型输出拼出来。
 *
 * 通用拼装骨架在平台 `run/recordBuilders`；这里只保留产品侧的 id 前缀、时间轴标题与
 * 情景 horizon 的时长口径。
 */
const marketRecordPolicy: AnalysisRecordBuilderPolicy = {
  summaryIdPrefix: 'mi-as-',
  predictionIdPrefix: 'mi-pr-',
  timelineIdPrefix: 'mi-tl-',
  summarySchemaVersion: 3,
  predictionSchemaVersion: 1,
  timelineSchemaVersion: 1,
  defaultTimelineTitle: '市场分析已生成',
  horizonMs: {
    '0-15m': 15 * 60_000,
    '15m-2h': 2 * 60 * 60_000,
    '2h-24h': 24 * 60 * 60_000,
    '1d-3d': 3 * 24 * 60 * 60_000
  }
}

export { makeAnalysisRecordId }

export function buildAnalysisSummary(
  run: AnalysisRun,
  output: ValidatedAnalysisModelOutput,
  version: number,
  createdAt: string,
  idFactory: () => string,
  proseLanguage?: 'zh-CN' | 'en-US'
): AnalysisSummary {
  return platformBuildAnalysisSummary(run, output, version, createdAt, idFactory, marketRecordPolicy, proseLanguage)
}

/** 预测行只属于市场线：到期核验是市场口径，新闻解读不写。 */
export function buildPredictionRecords(
  summary: AnalysisSummary,
  output: ValidatedAnalysisModelOutput,
  createdAt: string,
  idFactory: () => string
): Prediction[] {
  return platformBuildPredictionRecords(summary, output, createdAt, idFactory, marketRecordPolicy)
}

/** 发布时间轴行只属于市场线：新闻解读进抽屉，不进市场时间轴。 */
export function buildPublishedTimeline(
  run: AnalysisRun,
  summary: AnalysisSummary,
  idFactory: () => string,
  safeTitle = '市场分析已生成'
): TimelineEntry {
  return platformBuildPublishedTimeline(run, summary, idFactory, marketRecordPolicy, safeTitle)
}

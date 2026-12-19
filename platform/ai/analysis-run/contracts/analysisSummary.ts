import type { AnalysisSummary } from './analysisOutput'

/** 摘要的通用信封键（不含能力扩展段）；能力扩展键由能力的输出契约自己声明。 */
export type AnalysisSummaryEnvelope = Pick<
  AnalysisSummary,
  'id' | 'schemaVersion' | 'analysisKind' | 'analysisRunId' | 'proseLanguage' | 'eventGroupId' | 'version' | 'createdAt'
>

export const ANALYSIS_SUMMARY_ENVELOPE_KEYS = Object.freeze([
  'id',
  'schemaVersion',
  'analysisKind',
  'analysisRunId',
  'proseLanguage',
  'eventGroupId',
  'version',
  'createdAt'
] as const) satisfies readonly (keyof AnalysisSummary)[]

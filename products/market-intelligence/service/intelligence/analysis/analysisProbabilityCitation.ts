import type { AnalysisConclusion } from '@capabilities/briefing/browser'
import { MARKET_ANALYSIS_POLICY_PATH_METRICS } from '@capabilities/briefing/browser'
import {
  policyProbabilityDefect as platformPolicyProbabilityDefect,
  untracedProsePercentageDefect as platformUntracedProsePercentageDefect,
  type ProbabilityCitationDefectPolicy,
  type ProbabilityEvidence as PlatformProbabilityEvidence,
  type ProseBearingOutput as PlatformProseBearingOutput
} from '@platform/ai/analysis-run/validation/probabilityCitation'

/**
 * How a conclusion cites policy probabilities: the platform owns the reading, this module
 * injects the market metric and the defect codes recorded in `failure_detail_code`.
 */
export const analysisProbabilityDefects = Object.freeze({
  absent: 'policy-probability-absent',
  /** 2026-12-09 退役：不再判「正文没写时刻」。常量保留给历史运行行读回。 */
  missingInstant: 'policy-probability-missing-instant',
  conclusionPercentage: 'conclusion-percentage-not-in-snapshot',
  proseNumberNotInSnapshot: 'prose-number-not-in-snapshot'
})

export type AnalysisProbabilityDefect = (typeof analysisProbabilityDefects)[keyof typeof analysisProbabilityDefects]

export type ProbabilityEvidence = PlatformProbabilityEvidence
export type ProseBearingOutput = Omit<PlatformProseBearingOutput, 'conclusion'> & Readonly<{ conclusion: AnalysisConclusion }>

const citationPolicy: ProbabilityCitationDefectPolicy<AnalysisProbabilityDefect> = {
  policyProbabilityMetric: MARKET_ANALYSIS_POLICY_PATH_METRICS.impliedProbability,
  defects: {
    absent: analysisProbabilityDefects.absent,
    conclusionPercentage: analysisProbabilityDefects.conclusionPercentage,
    proseNumberNotInSnapshot: analysisProbabilityDefects.proseNumberNotInSnapshot
  }
}

/** 平台 `validation/probabilityCitation` 的引用政策：概率指标与 defect 码由领域注入。 */
export const analysisProbabilityCitationPolicy: ProbabilityCitationDefectPolicy<AnalysisProbabilityDefect> = citationPolicy

export function policyProbabilityDefect(
  conclusion: AnalysisConclusion,
  snapshot: ProbabilityEvidence
): AnalysisProbabilityDefect | undefined {
  return platformPolicyProbabilityDefect(conclusion, snapshot, citationPolicy)
}

export function untracedProsePercentageDefect(
  output: ProseBearingOutput,
  snapshot: ProbabilityEvidence
): AnalysisProbabilityDefect | undefined {
  const extraProse = output.conclusion.newsImpact?.verdict === 'no-transmission'
    ? [output.conclusion.newsImpact.reason]
    : []
  return platformUntracedProsePercentageDefect(output, snapshot, citationPolicy, extraProse)
}

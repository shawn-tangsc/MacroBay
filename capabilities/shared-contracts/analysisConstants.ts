/**
 * 分析输出的语言无关契约：形状、枚举、上限与不安全输出策略。
 *
 * `MARKET_ANALYSIS_CONTRACT_POLICY` 的通用值由平台 AR 契约持有，本包转出；这里不放中文话术。
 */
import { MARKET_ANALYSIS_CONTRACT_POLICY } from '@platform/ai/analysis-run/contracts/analysisContractPolicy'
export { MARKET_ANALYSIS_CONTRACT_POLICY }

export const analysisOutputValidationPolicy = Object.freeze({
  owner: 'analysis-output-validator',
  schemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.schemaVersion,
  maximumFieldCharacters: MARKET_ANALYSIS_CONTRACT_POLICY.maximumModelFieldCharacters,
  maximumOutputBytes: MARKET_ANALYSIS_CONTRACT_POLICY.maximumModelOutputBytes,
  maximumCollectionItems: MARKET_ANALYSIS_CONTRACT_POLICY.maximumCollectionItems,
  scenarioHorizons: ['0-15m', '15m-2h', '2h-24h', '1d-3d'] as const,
  directionHorizons: ['short', 'medium', 'long'] as const,
  analysisDirectionKeys: ['bullish', 'bearish', 'range', 'undecided', 'mixed'] as const,
  directionAdviceKeys: ['bullish', 'bearish', 'range'] as const,
  directionConfidences: ['low', 'medium', 'high'] as const,
  modelPredictionStatus: 'pending' as const
})

export const marketAnalysisUnsafeOutputPolicy = Object.freeze({
  owner: 'analysis-output-validator',
  /** Replaces a matched pattern in place, so a usable conclusion survives. */
  redactionToken: '[已移除]',
  prohibitedPatterns: [
    /(?:https?:\/\/|www\.)/iu,
    /(?:^|\s)(?:\/?[\w.-]+\/){2,}[\w.-]+/u,
    /\b(?:api[_\-\s]*key|authorization|bearer|token|secret|password|provider[_\-\s]*(?:body|error))\b/iu
  ] as const
})

/**
 * 分析输出的语言无关契约：形状、枚举、上限与不安全输出策略。
 *
 * 这里不放中文话术（方向窗口/术语等归能力或产品 i18n），也不放行情专属的价格反应判据
 * （归 market-watch）。`MARKET_ANALYSIS_CONTRACT_POLICY` 的通用值由 shared-contracts 持有，
 * `briefing` 保留 re-export，shared-contracts 不 import 任何能力包。
 */
export const MARKET_ANALYSIS_CONTRACT_POLICY = Object.freeze({
  schemaVersion: 3,
  dataAccessProfileId: 'crypto-market-analysis-v1',
  outputSchemaVersion: 3,
  maximumModelFieldCharacters: 2_000,
  maximumModelOutputBytes: 256 * 1024,
  maximumCollectionItems: 160,
  canonicalUtcMillisPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
} as const)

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

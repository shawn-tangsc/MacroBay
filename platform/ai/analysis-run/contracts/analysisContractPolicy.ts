/** 分析输出契约的版本与规模上限（平台与能力共用一份值）。 */
export const MARKET_ANALYSIS_CONTRACT_POLICY = Object.freeze({
  schemaVersion: 3,
  dataAccessProfileId: 'crypto-market-analysis-v1',
  outputSchemaVersion: 3,
  maximumModelFieldCharacters: 2_000,
  maximumModelOutputBytes: 256 * 1024,
  maximumCollectionItems: 160,
  canonicalUtcMillisPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
} as const)

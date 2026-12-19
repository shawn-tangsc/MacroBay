/** 兼容转出：哈希/规范化机制已下沉 `platform/ai/analysis-run/freeze/hash`，旧函数名保留别名。 */
export {
  buildAnalysisIdempotencyKey,
  buildAnalysisSnapshotHash,
  buildEvidenceFingerprint,
  canonicalizeAnalysisJson as canonicalizeMarketAnalysisJson,
  hashAnalysisJson as hashMarketAnalysisJson,
  snapshotHashInput,
  type AnalysisIdempotencyInput,
  type AnalysisSnapshotHashInput
} from '@platform/ai/analysis-run/freeze/hash'

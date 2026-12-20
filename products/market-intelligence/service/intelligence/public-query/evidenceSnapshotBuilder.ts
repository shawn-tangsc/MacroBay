/**
 * 兼容薄壳：证据组装机制已迁到 `capabilities/shared-contracts/evidenceSnapshotBuilder.ts`。
 *
 * 这里只注入本读口的证据引用契约版本号与规范化 JSON 哈希（依赖 node:crypto，只留在主进程侧），
 * 不含任何逻辑。
 */
import { canonicalJsonHash } from '@platform/ai/product-tools/productAgentToolHash'
import {
  MARKET_INTELLIGENCE_QUERY_SCHEMA_VERSION,
  type AgentSafeEvidenceRef,
  type EvidenceExcerptResult
} from '@capabilities/intelligence/browser'
import {
  buildEvidenceExcerpt as buildSharedEvidenceExcerpt,
  buildEvidenceRef as buildSharedEvidenceRef,
  type EvidenceExcerptInput as SharedEvidenceExcerptInput,
  type EvidenceRefInput as SharedEvidenceRefInput
} from '@capabilities/shared-contracts'

export type EvidenceRefInput = Omit<SharedEvidenceRefInput, 'schemaVersion' | 'hashExcerpt'>
export type EvidenceExcerptInput = Omit<SharedEvidenceExcerptInput, 'schemaVersion' | 'hashExcerpt'>

const excerptHash = (input: { summary: string; detectedAt: string; sourceId: string }): string =>
  canonicalJsonHash(input).sha256

const binding = {
  schemaVersion: MARKET_INTELLIGENCE_QUERY_SCHEMA_VERSION,
  hashExcerpt: excerptHash
}

export function buildEvidenceRef(input: EvidenceRefInput): AgentSafeEvidenceRef | null {
  return buildSharedEvidenceRef({ ...input, ...binding })
}

export function buildEvidenceExcerpt(input: EvidenceExcerptInput): EvidenceExcerptResult | null {
  return buildSharedEvidenceExcerpt({ ...input, ...binding })
}

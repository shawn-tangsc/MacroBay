import type { PostAnalysisEvidence } from '../contracts/postAnalysisEvidence'
import type { PostSourcePackItem } from '../contracts/postSourcePack'

/** 把一次证据读取结果原样折成 sourcePack 的 analysis-evidence 项（content/data 不截断）。 */
export function sourcePackItemOfAnalysisEvidence(
  evidence: PostAnalysisEvidence
): PostSourcePackItem {
  return Object.freeze({
    ref: evidence.sourceRef,
    kind: 'analysis-evidence' as const,
    title: evidence.title,
    url: null,
    publishedAt: evidence.publishedAt,
    fetchedAt: evidence.fetchedAt,
    expiresAt: null,
    status: evidence.status,
    reason: evidence.reason,
    content: evidence.content,
    data: evidence.data
  })
}

/**
 * 新上榜热点「数据证明」契约（#85，2026-12-26）。
 *
 * 证明由代码侧调平台 webSearch/platformFetch 取得；只保存真实返回的来源名/http(s) URL/证据原文，
 * 不编造、不经过模型。下游（推送/候选）只认 proven 且 eligible 的证明。
 */
export type HotTopicProofState = 'pending' | 'filtered' | 'proven' | 'unproven' | 'unavailable' | 'exhausted'
export type HotTopicProofEvidenceKind = 'fetched-article' | 'search-snippet'
export type HotTopicProofErrorCode =
  | 'provider-unwired' | 'provider-not-ready' | 'search-error' | 'search-timeout'
  | 'fetch-error' | 'fetch-timeout' | 'fetch-http-error' | 'none'

/** 下游读口/推送/候选可见的证明投影（不含尝试次数等内部字段）。 */
export type HotTopicProof = Readonly<{
  sourceName: string
  sourceUrl: string
  evidence: string
  evidenceKind: HotTopicProofEvidenceKind
  /** UTC ISO。 */
  fetchedAt: string
  publishedAt?: string
}>

/** 内部证明/尝试记录（`square_hot_topic_proof` 一行）。 */
export type HotTopicProofRecord = Readonly<{
  slug: string
  topicTag: string
  topicUrl: string
  rank: number
  discussingCount?: number
  firstSeenAt: string
  marketInfo?: boolean
  state: HotTopicProofState
  attempts: number
  lastAttemptAt?: string
  nextAttemptAt?: string
  lastErrorCode?: HotTopicProofErrorCode
  sourceUrl?: string
  sourceName?: string
  evidence?: string
  evidenceKind?: HotTopicProofEvidenceKind
  sourcePublishedAt?: string
  proofFetchedAt?: string
  providerId?: string
  query?: string
  eligible?: boolean
  backfillRunId?: string
  /** 并发尝试租约（内部）：同一 slug 同时只允许一个 runner 持 claim。 */
  claimToken?: string
  claimedAt?: string
  claimExpiresAt?: string
  updatedAt: string
}>

/** 旧未采用候选一次性补证口（intelligence → we-media 内部端口，不进读者 UI）。 */
export type EnsureHotTopicProofInput = Readonly<{
  slug: string
  topicTag: string
  topicUrl: string
  rank: number
  discussingCount?: number
  firstSeenAt: string
}>

export type EnsureHotTopicProofResult =
  | Readonly<{ state: 'proven'; proof: HotTopicProof }>
  | Readonly<{ state: 'unproven' | 'exhausted' | 'filtered' }>
  | Readonly<{ state: 'unavailable'; reason: string }>

/** 证明来源 URL 的 hostname（小写、去 `www.`、不含端口/路径）；非 http(s) 返回 undefined。 */
export function hotTopicSourceHostnameOf(url: string | undefined): string | undefined {
  if (typeof url !== 'string' || url.trim() === '') return undefined
  const validated = validateWebFetchUrl(url)
  if (!validated.ok || validated.url.hostname === '') return undefined
  const host = validated.url.hostname.toLowerCase().replace(/^www\./u, '')
  return host.length === 0 ? undefined : host
}

/** 证明来源名：优先存的 sourceName，空则回退 hostname；都没有返回 undefined（不写「未知」）。 */
export function hotTopicProofSourceNameOf(proof: Readonly<{ sourceName?: string; sourceUrl?: string }>): string | undefined {
  if (typeof proof.sourceName === 'string' && proof.sourceName.trim() !== '') return proof.sourceName.trim()
  return hotTopicSourceHostnameOf(proof.sourceUrl)
}

/** 结构校验：URL 为合法 http(s)、sourceName/evidence 非空、形态枚举与 fetchedAt 合法。 */
export function isValidHotTopicProof(value: unknown): value is HotTopicProof {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proof = value as Record<string, unknown>
  if (typeof proof.sourceUrl !== 'string' || hotTopicSourceHostnameOf(proof.sourceUrl) === undefined) return false
  if (typeof proof.sourceName !== 'string' || proof.sourceName.trim() === '') return false
  if (typeof proof.evidence !== 'string' || proof.evidence.trim() === '') return false
  if (proof.evidenceKind !== 'fetched-article' && proof.evidenceKind !== 'search-snippet') return false
  if (typeof proof.fetchedAt !== 'string' || proof.fetchedAt.trim() === '') return false
  if (proof.publishedAt !== undefined && typeof proof.publishedAt !== 'string') return false
  return true
}

/** 证明记录 → 下游证明投影（只有 proven + 字段合法时给；其余状态不给）。 */
export function hotTopicProofOfRecord(
  record: HotTopicProofRecord | undefined,
  options?: Readonly<{ requireEligible?: boolean }>
): HotTopicProof | undefined {
  if (record === undefined || record.state !== 'proven') return undefined
  if (options?.requireEligible === true && record.eligible !== true) return undefined
  const value = {
    sourceName: record.sourceName ?? '',
    sourceUrl: record.sourceUrl ?? '',
    evidence: record.evidence ?? '',
    evidenceKind: record.evidenceKind,
    fetchedAt: record.proofFetchedAt ?? '',
    ...(record.sourcePublishedAt === undefined ? {} : { publishedAt: record.sourcePublishedAt })
  }
  return isValidHotTopicProof(value) ? Object.freeze(value) : undefined
}

/** 候选正文/读口用的来源+证据行（中文固定格式；证据全文原样）。 */
export function hotTopicProofLineOf(proof: Readonly<Pick<HotTopicProof, 'sourceName' | 'sourceUrl' | 'evidence'>>): string {
  const source = hotTopicProofSourceNameOf(proof) ?? ''
  return `来源：${source} · ${proof.evidence}`
}
import { validateWebFetchUrl } from '@platform/ai/web-search/runtime/webSearchUrlSafety'

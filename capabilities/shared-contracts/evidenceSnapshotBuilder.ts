/**
 * 公共只读「证据组装」：把条目/影响/原始记录按「截至 asOf 可见」组装成对外证据引用与摘录。
 *
 * 定义只在这里有一处；可见性判据复用 `./asOfVisibility`。读口契约的版本号与规范化 JSON 哈希
 * 由调用方注入——shared-contracts 不内置能力读口的版本号，也不引 `node:crypto`（本入口会被
 * 能力包 UI 的依赖闭包引入，必须保持渲染层可引）。这里的条目/引用形状只用 type-only 引用。
 */
import type { IntelligenceImpact, IntelligenceItem } from '@capabilities/intelligence'
import type { SafeRawRecordSummary } from '@capabilities/data-sources'
import type { AgentSafeEvidenceRef, EvidenceExcerptResult } from '@capabilities/intelligence/browser'
import { isVisibleAsOf, VISIBLE_AT } from './asOfVisibility'

const DEFAULT_MAX_EXCERPT_CHARS = 500

export type EvidenceRefInput = {
  item?: IntelligenceItem
  impact?: IntelligenceImpact
  rawRecord?: SafeRawRecordSummary
  asOf: string
  /** 证据引用所属读口的契约版本号，由调用方注入。 */
  schemaVersion: number
  /** 摘录哈希：调用方注入自己的规范化 JSON 哈希实现，返回摘要串。 */
  hashExcerpt: (input: { summary: string; detectedAt: string; sourceId: string }) => string
}

export type EvidenceExcerptInput = {
  item?: IntelligenceItem
  rawRecord?: SafeRawRecordSummary
  asOf: string
  schemaVersion: number
  hashExcerpt: (input: { summary: string; detectedAt: string; sourceId: string }) => string
  maxExcerptChars?: number
}

export function buildEvidenceRef(input: EvidenceRefInput): AgentSafeEvidenceRef | null {
  const item = input.item
  const rawRecord = input.rawRecord
  const sourceId = item?.sourceId ?? rawRecord?.sourceId
  if (!sourceId) return null

  const detectedAt = item?.detectedAt ?? rawRecord?.detectedAt
  if (!detectedAt) return null

  const visibleAt = item ? VISIBLE_AT.item(item) : VISIBLE_AT.rawRecord(rawRecord!)
  if (!isVisibleAsOf(visibleAt, input.asOf)) return null

  const summary = sanitizeRendererSafeText(item?.summary ?? item?.title ?? rawRecord?.sourceUrl ?? 'Evidence record')
  const evidenceRefId = item?.itemId ?? rawRecord?.rawRecordId ?? 'unknown-evidence'

  return {
    evidenceRefId,
    sourceId,
    itemId: item?.itemId,
    impactId: input.impact?.impactId,
    clusterId: item?.clusterId ?? input.impact?.clusterId,
    schemaVersion: input.schemaVersion,
    occurredAt: item?.publishedAt,
    publishedAt: item?.publishedAt ?? rawRecord?.publishedAt,
    detectedAt,
    computedAt: input.impact?.createdAt,
    visibleAt,
    rendererSafeSummary: summary,
    excerptHash: input.hashExcerpt({ summary, detectedAt, sourceId }),
    caveats: []
  }
}

export function buildEvidenceExcerpt(input: EvidenceExcerptInput): EvidenceExcerptResult | null {
  const item = input.item
  if (!item) return null

  const evidenceRef = buildEvidenceRef({
    item,
    rawRecord: input.rawRecord,
    asOf: input.asOf,
    schemaVersion: input.schemaVersion,
    hashExcerpt: input.hashExcerpt
  })
  if (!evidenceRef) return null

  const maxChars = normalizeExcerptLimit(input.maxExcerptChars)
  const excerptSource = sanitizeRendererSafeText(item.summary ?? item.title)
  const excerpt = excerptSource.length > maxChars ? `${excerptSource.slice(0, maxChars - 1)}…` : excerptSource

  return {
    evidenceRef,
    title: sanitizeRendererSafeText(item.title),
    excerpt: excerpt || undefined,
    sourceUrl: item.url,
    language: item.language,
    translated: false
  }
}

function normalizeExcerptLimit(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_MAX_EXCERPT_CHARS
  return Math.max(64, Math.min(2_000, Math.floor(value)))
}

function sanitizeRendererSafeText(value: string | undefined): string {
  if (!value?.trim()) return ''
  return value.replace(/api[_-]?key|authorization|secret|token/gi, '[REDACTED]').trim()
}

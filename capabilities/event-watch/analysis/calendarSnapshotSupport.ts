import type { AgentEvidenceRef, AgentFact, SourceHealthFlag } from '@platform/ai/analysis-run/contracts/analysisEvidence'

/**
 * 日历快照上下文的支撑工具：查询证据身份、来源健康信封与事实预算。
 * 事实预算两个函数与 macro-research 公开实现同值（event-watch 与该包存在依赖方向冲突，
 * 这里沿用同一口径；等公共预算函数下沉后改引）。
 */
function hashSafeEvidenceIdentity(value: unknown): string {
  let serialized = ''
  try { serialized = JSON.stringify(value) } catch { serialized = 'unavailable' }
  let hash = 2166136261
  for (let index = 0; index < serialized.length; index += 1) hash = Math.imul(hash ^ serialized.charCodeAt(index), 16777619)
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function attachQueryEvidence(
  facts: AgentFact[],
  evidenceRefs: Map<string, AgentEvidenceRef>,
  asOf: string
): void {
  for (let index = 0; index < facts.length; index += 1) {
    const entry = facts[index]
    if (!entry || entry.evidenceRefId) continue
    const evidenceRefId = `query:${entry.sourceId}:${entry.domain}:${entry.subject}:${entry.metric}:${entry.observedAt ?? asOf}:${index}`
    const excerptHash = `query-${hashSafeEvidenceIdentity({
      sourceId: entry.sourceId, subject: entry.subject, metric: entry.metric,
      observedAt: entry.observedAt, value: entry.value
    })}`
    facts[index] = { ...entry, evidenceRefId }
    if (!evidenceRefs.has(evidenceRefId)) {
      evidenceRefs.set(evidenceRefId, {
        evidenceRefId,
        sourceId: entry.sourceId,
        sourceLabel: entry.sourceLabel,
        itemId: null,
        occurredAt: entry.observedAt,
        publishedAt: entry.observedAt,
        detectedAt: entry.observedAt,
        computedAt: asOf,
        visibleAt: asOf,
        excerptHash,
        ...(entry.sourceUrl ? { sourceUrl: entry.sourceUrl } : {})
      })
    }
  }
}

export function isSourceHealthEnvelope(value: unknown): value is Readonly<{
  data: { sources: readonly Readonly<{ sourceId: string; productionState: string }>[] }
  evidenceRefs: readonly unknown[]
}> {
  try {
    return !!value && typeof value === 'object' && 'data' in value && 'evidenceRefs' in value &&
      Array.isArray((value as { data?: { sources?: unknown } }).data?.sources)
  } catch {
    return false
  }
}

export function toSourceHealthFlag(source: Readonly<{ sourceId: string; productionState: string }>, asOf: string): SourceHealthFlag {
  const status = source.productionState === 'failed' ? 'failed'
    : source.productionState === 'stale' ? 'degraded'
      : source.productionState === 'disabled' || source.productionState === 'fixture-only' || source.productionState === 'planned' ? 'paused'
        : source.productionState === 'fresh' ? 'healthy' : 'degraded'
  return { sourceId: source.sourceId, status, asOf }
}

export function addSafeEvidenceRefs(refs: readonly unknown[] | undefined, evidenceRefs: Map<string, AgentEvidenceRef>): void {
  for (const raw of refs ?? []) {
    if (!raw || typeof raw !== 'object') continue
    const ref = raw as Readonly<{
      evidenceRefId?: unknown
      sourceId?: unknown
      itemId?: string | null
      occurredAt?: string | null
      publishedAt?: string | null
      detectedAt?: string | null
      computedAt?: string | null
      visibleAt?: string
      excerptHash?: string
      sourceUrl?: string
    }>
    if (typeof ref.evidenceRefId !== 'string' || typeof ref.sourceId !== 'string') continue
    if (evidenceRefs.has(ref.evidenceRefId)) continue
    evidenceRefs.set(ref.evidenceRefId, {
      evidenceRefId: ref.evidenceRefId,
      sourceId: ref.sourceId,
      sourceLabel: ref.sourceId,
      itemId: ref.itemId ?? null,
      occurredAt: ref.occurredAt ?? null,
      publishedAt: ref.publishedAt ?? null,
      detectedAt: ref.detectedAt ?? null,
      computedAt: ref.computedAt ?? null,
      visibleAt: ref.visibleAt ?? '',
      excerptHash: ref.excerptHash ?? '',
      ...(ref.sourceUrl ? { sourceUrl: ref.sourceUrl } : {})
    })
  }
}

export function utf8JsonBytes(value: unknown): number {
  try { return new TextEncoder().encode(JSON.stringify(value)).byteLength } catch { return Number.POSITIVE_INFINITY }
}

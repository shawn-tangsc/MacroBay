import type { AgentFact, SourceHealthFlag } from '@platform/ai/analysis-run/contracts/analysisEvidence'

import { MARKET_ANALYSIS_CONTRACT_POLICY } from './analysisConstants'
import { safeQuery } from './safeQuery'
import type { SourceCoverageAsOf } from './sourceCoverageAsOf'

/**
 * 上下文装配用的公共小工具：安全读取、信封守卫、来源健康标记、证据哈希、字节数。
 *
 * 没有一个投影规则，只有「读失败怎么答」「这个形状认不认」「同一份证据怎么取哈希」这类
 * 与业务无关的判断；事实投影与上下文构造共用它们。
 */
export { safeQuery }

export async function safeSourceHealth<T extends Readonly<{
  data: Readonly<{ sources: readonly SourceCoverageAsOf[] }>
  evidenceRefs: readonly unknown[]
}>>(
  service: Readonly<{ getSourceHealth: (input: Readonly<{ asOf: string }>) => Promise<T> }>,
  asOf: string
): Promise<T | undefined> {
  const result = await safeQuery(() => service.getSourceHealth({ asOf }))
  return result !== undefined && isEnvelope(result) && isSourceHealthData(result.data)
    ? result
    : undefined
}

export function hashSafeEvidenceIdentity(value: unknown): string {
  let serialized = ''
  try { serialized = JSON.stringify(value) } catch { serialized = 'unavailable' }
  let hash = 2166136261
  for (let index = 0; index < serialized.length; index += 1) hash = Math.imul(hash ^ serialized.charCodeAt(index), 16777619)
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function compareObservedAt(left: AgentFact, right: AgentFact): number {
  return (right.observedAt ?? '').localeCompare(left.observedAt ?? '')
}

export function isEnvelope(value: unknown): value is Readonly<{ data: unknown; evidenceRefs: readonly unknown[] }> {
  try { return !!value && typeof value === 'object' && 'data' in value && 'evidenceRefs' in value } catch { return false }
}

export function isSourceHealthData(value: unknown): value is Readonly<{ sources: readonly SourceCoverageAsOf[] }> {
  try { return !!value && typeof value === 'object' && Array.isArray((value as { sources?: unknown }).sources) } catch { return false }
}

export function toSourceHealthFlag(source: SourceCoverageAsOf, asOf: string): SourceHealthFlag {
  const status = source.productionState === 'failed' ? 'failed' : source.productionState === 'stale' ? 'degraded' : source.productionState === 'disabled' || source.productionState === 'fixture-only' || source.productionState === 'planned' ? 'paused' : source.productionState === 'fresh' ? 'healthy' : 'degraded'
  return { sourceId: source.sourceId, status, asOf }
}

export function utf8JsonBytes(value: unknown): number {
  try { return new TextEncoder().encode(JSON.stringify(value)).byteLength } catch { return Number.POSITIVE_INFINITY }
}

/**
 * Canonical UTC instant: millisecond precision with a trailing `Z` and a round-trip identical string.
 * Moved here from `capabilities/briefing/contracts/analysis/marketAnalysisContracts.ts`
 * (2026-12-22, public-query 4 件收口前置); briefing keeps a re-export so existing callers do not break.
 */
export function isMarketAnalysisCanonicalUtc(value: unknown): value is string {
  if (typeof value !== 'string' || !MARKET_ANALYSIS_CONTRACT_POLICY.canonicalUtcMillisPattern.test(value)) return false
  try {
    return new Date(value).toISOString() === value
  } catch {
    return false
  }
}

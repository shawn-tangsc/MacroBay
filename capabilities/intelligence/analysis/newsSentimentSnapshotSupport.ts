import type { AgentEvidenceRef, AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import {
  MARKET_ANALYSIS_POLICY_PATH_SOURCE_ID,
  type AnalysisDomain,
  type SourceHealthFlag
} from '@capabilities/briefing/browser'
import { MARKET_ANALYSIS_CONTEXT_FACT_BUDGET } from '@platform/ai/analysis-run/run/contextPolicy'
import type {
  AgentSafeEvidenceRef,
  MarketIntelligenceQueryResult,
  SourceCoverageAsOf,
  SourceHealthData
} from '../browser'

/**
 * 新闻快照上下文的安全工具：事实预算、来源健康信封与证据合并。
 *
 * 预算两函数与 macro-research 公开实现同值：macro-research 已 dependsOn intelligence，
 * 反向 import 会成环（G7），等公共预算函数下沉 shared-contracts 后改引。
 */

/** 宏观额度内受保护的三块固定读数来源：政策路径、日频利率、美元与黄金。 */
const MACRO_BUDGET_PROTECTED_SOURCES: readonly string[] = Object.freeze([
  MARKET_ANALYSIS_POLICY_PATH_SOURCE_ID,
  'fred-rates-liquidity',
  'twelve-data-market'
])

export function applyMacroFactCap(
  sorted: readonly AgentFact<AnalysisDomain>[],
  maximum: number
): Readonly<{ facts: readonly AgentFact<AnalysisDomain>[]; truncated: boolean }> {
  const macro = sorted.filter(entry => entry.domain === 'macro')
  if (macro.length <= maximum) return { facts: [...sorted], truncated: false }
  const protectedFacts = macro.filter(entry => MACRO_BUDGET_PROTECTED_SOURCES.includes(entry.sourceId))
  const others = macro.filter(entry => !MACRO_BUDGET_PROTECTED_SOURCES.includes(entry.sourceId))
  const keptProtected = protectedFacts.slice(0, maximum)
  const kept = new Set(keptProtected.map(entry => entry.factId))
  let remaining = Math.max(0, maximum - keptProtected.length)
  // 按一场事件的整组留，不按单条切：组的划分是证据引用。
  const groups = new Map<string, AgentFact<AnalysisDomain>[]>()
  for (const entry of others) {
    const key = entry.evidenceRefId ?? entry.factId
    const bucket = groups.get(key)
    if (bucket === undefined) groups.set(key, [entry])
    else bucket.push(entry)
  }
  for (const group of groups.values()) {
    if (group.length > remaining) continue
    for (const entry of group) kept.add(entry.factId)
    remaining -= group.length
  }
  return { facts: sorted.filter(entry => entry.domain !== 'macro' || kept.has(entry.factId)), truncated: true }
}

export function applyReservedFacts(
  sorted: readonly AgentFact<AnalysisDomain>[],
  maximum: number,
  domainFloor: Readonly<Record<string, number>> = MARKET_ANALYSIS_CONTEXT_FACT_BUDGET.minimumFactsPerDomain
): readonly AgentFact<AnalysisDomain>[] {
  if (maximum <= 0) return []
  if (sorted.length <= maximum) return sorted.slice(0, maximum)
  const kept: AgentFact<AnalysisDomain>[] = []
  const seen = new Set<AgentFact<AnalysisDomain>>()
  const take = (entry: AgentFact<AnalysisDomain>): void => {
    if (kept.length >= maximum || seen.has(entry)) return
    kept.push(entry)
    seen.add(entry)
  }
  const perDomain = new Map<string, number>()
  const floorFor = (domain: string): number => domainFloor[domain] ?? domainFloor.default ?? 0
  for (const entry of sorted) {
    const used = perDomain.get(entry.domain) ?? 0
    if (used >= floorFor(entry.domain)) continue
    if (seen.has(entry)) continue
    take(entry)
    perDomain.set(entry.domain, used + 1)
  }
  for (const entry of sorted) take(entry)
  return kept
}

export function isEnvelope(value: unknown): value is MarketIntelligenceQueryResult<unknown> {
  try { return !!value && typeof value === 'object' && 'data' in value && 'evidenceRefs' in value } catch { return false }
}

export function isSourceHealthData(value: unknown): value is SourceHealthData {
  try { return !!value && typeof value === 'object' && Array.isArray((value as { sources?: unknown }).sources) } catch { return false }
}

export function toSourceHealthFlag(source: SourceCoverageAsOf, asOf: string): SourceHealthFlag {
  const status = source.productionState === 'failed' ? 'failed'
    : source.productionState === 'stale' ? 'degraded'
      : source.productionState === 'disabled' || source.productionState === 'fixture-only' || source.productionState === 'planned' ? 'paused'
        : source.productionState === 'fresh' ? 'healthy' : 'degraded'
  return { sourceId: source.sourceId, status, asOf }
}

export function addSafeEvidenceRefs(
  refs: readonly AgentSafeEvidenceRef[] | undefined,
  evidenceRefs: Map<string, AgentEvidenceRef>
): void {
  for (const ref of refs ?? []) {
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
      visibleAt: ref.visibleAt,
      excerptHash: ref.excerptHash ?? '',
      ...(ref.sourceUrl ? { sourceUrl: ref.sourceUrl } : {})
    })
  }
}

export function utf8JsonBytes(value: unknown): number {
  try { return new TextEncoder().encode(JSON.stringify(value)).byteLength } catch { return Number.POSITIVE_INFINITY }
}

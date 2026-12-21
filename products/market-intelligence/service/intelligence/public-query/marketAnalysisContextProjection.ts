import { fact } from '@capabilities/shared-contracts'
import type { MarketDivergenceResult } from '@capabilities/market-watch/browser'

import {
  MARKET_ANALYSIS_CONTRACT_POLICY,
  MARKET_ANALYSIS_CROSS_ASSET_INSTRUMENT,
  MARKET_ANALYSIS_CROSS_ASSET_REAL_INSTRUMENT,
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS,
  isMarketAnalysisCanonicalUtc,
  type AgentFact,
  type AnalysisDomain,
  type AnalysisFreshness,
  type MarketAnalysisContextInput,
  type MarketAnalysisCrossAssetInstrument,
  type MarketAnalysisDomainAccess,
  type MarketAnalysisQueryState,
} from '@capabilities/briefing/browser'
import type { AgentSafeEvidenceRef } from '@capabilities/intelligence/browser'
import { projectCalendarContext } from '@capabilities/event-watch'
import { marketCalendarPublicPolicy } from '@capabilities/event-watch/browser'
import { assessMarketCalendarSurprise } from '@capabilities/event-watch/browser'
import { calendarFactMetricNames } from '@capabilities/event-watch/browser'
import { analysisModelVocabulary } from '../../../analysis-runtime/analysisModelVocabulary'
import type { MacroEconomicCalendarMonthResult } from '@capabilities/event-watch'
import type {
  MacroCalendarProviderObservation,
  MacroCalendarProviderObservationSet
} from '@capabilities/event-watch'
import type { AgentEvidenceRef } from '@capabilities/briefing/browser'
import type { CrossAssetRange, CrossAssetSnapshot } from '@capabilities/market-watch/browser'
import { crossAssetAnalysisWindowPolicy } from '@capabilities/market-watch/browser'
import { hashSafeEvidenceIdentity } from './marketAnalysisContextSupport'
import { observation, type MarketAnalysisDomainObservation } from '@capabilities/shared-contracts'
// 公开面照旧从这里出去：跨资产投影搬了家，调用方不必改。
export { projectCrossAsset } from '@capabilities/market-watch'

export { observation }
export type { MarketAnalysisDomainObservation }

export { fact }

export function defaultObservation(domain: AnalysisDomain): MarketAnalysisDomainObservation {
  return Object.freeze({
    queryState: domain === 'cross-asset' ? 'not-comparable' : 'missing',
    freshness: 'missing',
    factCount: 0,
    evidenceCount: 0,
    caveats: ['query-not-run']
  })
}

export function isContextInput(value: unknown): value is MarketAnalysisContextInput {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length > 0) return false
    const keys = Object.keys(value)
    if (!keys.every(key => ['eventGroupId', 'asOf', 'domains', 'maxFacts'].includes(key))) return false
    const candidate = value as Record<string, unknown>
    return typeof candidate.eventGroupId === 'string' && candidate.eventGroupId.length > 0 && candidate.eventGroupId.length <= 200 &&
      isMarketAnalysisCanonicalUtc(candidate.asOf) && Date.parse(candidate.asOf) <= Date.now() &&
      (candidate.domains === undefined || Array.isArray(candidate.domains)) &&
      (candidate.maxFacts === undefined || typeof candidate.maxFacts === 'number')
  } catch {
    return false
  }
}

export function normalizeContextMaxFacts(value: number | undefined): number | undefined {
  if (value === undefined) return MARKET_ANALYSIS_CONTRACT_POLICY.maximumCollectionItems
  return Number.isSafeInteger(value) && value > 0 ? Math.min(value, MARKET_ANALYSIS_CONTRACT_POLICY.maximumCollectionItems) : undefined
}

/**
 * Projects both macro calendar routes into one fact set: the official releases and the
 * normalized 0xRouter observations. A provider-only month is a usable macro route, but the
 * missing official evidence is still named as a caveat instead of being hidden.
 */
export function projectMacroCalendar(
  input: Readonly<{
    official: MacroEconomicCalendarMonthResult | undefined
    provider: MacroCalendarProviderObservationSet | undefined
    /** 标题按读者语言选（缺省中文：产品默认界面语言）。 */
    titleLocale?: 'zh-CN' | 'en-US'
  }>,
  asOf: string,
  facts: AgentFact[],
  evidenceRefs: Map<string, AgentEvidenceRef>,
  caveats: Set<string>,
  observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>
): void {
  projectCalendarContext(input, asOf, facts, evidenceRefs, caveats, observations)
}

const divergenceAnchorSource: Readonly<Record<string, string>> = {
  'liquidity-leverage': 'defillama-stablecoins',
  'flows-price': '0xrouter',
  'narrative-price': 'fear-greed'
}

/**
 * One fact per diverging pair, in the domain of the leg that defines its window.
 *
 * The value is the pair's direction (`bearish` / `bullish` / `unpriced`), not a number: the two
 * readings that produced it are already facts of their own, and the new information is that they
 * point opposite ways. `identityFromEventOnly` keeps a re-run of the same day from reading as a
 * new fact each time.
 */
export function pushDivergenceFacts(domain: AnalysisDomain, divergence: MarketDivergenceResult | undefined, asOf: string, facts: AgentFact[], pairs: readonly string[]): number {
  if (!divergence || divergence.state !== 'available') return 0
  // An unusual reading is handed to the written analysis: the card publishes the rule answer, and
  // the page's AI summary is the only place a model explains it.
  if (divergence.escalated) {
    facts.push(fact(domain, 'divergence', 'divergence-escalation', divergence.rows.length, null, 'market-divergence', divergence.asOf, asOf, 'comparable', 'escalation', { identityFromEventOnly: true }))
  }
  let count = 0
  for (const row of divergence.rows) {
    if (!pairs.includes(row.pairId)) continue
    const oldest = row.legs.reduce<string>((instant, leg) => (leg.observedAt < instant ? leg.observedAt : instant), row.legs[0]!.observedAt)
    facts.push(fact(domain, 'divergence', `divergence-${row.pairId}`, row.direction, null, divergenceAnchorSource[row.pairId] ?? 'market-divergence', oldest, asOf, 'comparable', row.pairId, { identityFromEventOnly: true }))
    count += 1
  }
  return count + (divergence.escalated ? 1 : 0)
}

export { dedupeCalendarEventLanguages as dedupeEventLanguages } from '@capabilities/event-watch'

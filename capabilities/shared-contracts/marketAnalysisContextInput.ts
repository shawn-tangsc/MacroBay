import { MARKET_ANALYSIS_CONTRACT_POLICY } from './analysisConstants'
import type { AnalysisDomain, MarketAnalysisDomainObservation } from './analysisDomainObservation'
import { isMarketAnalysisCanonicalUtc } from './marketAnalysisContextSupport'
import type { MarketAnalysisContextInput } from '@capabilities/briefing/browser'

/**
 * 分析上下文输入与默认观测（2026-12-22 从产品 `public-query/marketAnalysisContextProjection.ts`
 * 搬入 shared-contracts，§4.1.20.4）。
 *
 * 这三个助手只做形状校验、上限归一与缺省观测，不含任何取数或投影规则；`MarketAnalysisContextInput`
 * 仍归 briefing 契约（这里只 type-only 引用），`isMarketAnalysisCanonicalUtc` 已落本包
 * `marketAnalysisContextSupport.ts`。
 */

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

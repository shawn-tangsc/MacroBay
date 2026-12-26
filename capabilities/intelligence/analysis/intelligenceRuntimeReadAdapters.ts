import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import type { EventGroup } from '@capabilities/briefing/browser'
import type { CrossAssetRange, CrossAssetSnapshot, MarketDivergenceResult } from '@capabilities/market-watch/browser'
import type { FundingDomainQueryService } from '@capabilities/derivatives'
import type { CapitalConditionsSnapshotResult } from '@capabilities/funds-ledger'
import type { SentimentLegService } from '@capabilities/sentiment'
import type { IntelligenceNewsReadPorts } from './newsSentimentSnapshotContext'

/**
 * intelligence 运行时从平台 `readPorts` 取跨能力读口时的窄形状与降级实现。
 *
 * 纯适配层：不认识任何能力包内部实现，只按公开读口形状做最小收窄与 `unavailable` 兜底；
 * 抽出来只为让 `intelligenceRuntime.ts` 保持在体积门禁内，行为与导出不变。
 */
export type MarketWatchReadPort = Readonly<{
  queryCrossAssetSnapshot?: (input: Readonly<{
    range: CrossAssetRange
    asOf: string
    knowledgeAt: string
  }>) => Promise<CrossAssetSnapshot | undefined>
  getCrossAssetQueryFailure?: () => string | null
  queryMarketDivergence?: (input: Readonly<{ asOf: string }>) => Promise<MarketDivergenceResult>
}>
export type DerivativesReadPort = Readonly<{ funding?: FundingDomainQueryService }> & Partial<FundingDomainQueryService>
export type FundsLedgerReadPort = Readonly<{ queryCapitalConditionsSnapshot?: (input: Readonly<{ asOf: string }>) => Promise<CapitalConditionsSnapshotResult> }>
export type EventWatchReadPort = Readonly<{
  queryMarketCalendarMonth?: IntelligenceNewsReadPorts['queryMarketCalendarMonth']
  /** 丑牛发布级读口（跨源同题候选）：走 event-watch 公开读口透传，不读内部表、不反向依赖。 */
  queryMacroReleases?: IntelligenceNewsReadPorts['queryMacroReleases']
}>
export type MacroResearchReadPort = Readonly<{ projectMacroDomain?: IntelligenceNewsReadPorts['macroDomain'] }>

export const UNAVAILABLE_FUNDING: FundingDomainQueryService = Object.freeze({
  queryFundingRateHistory: async () => ({ state: 'unavailable' as const, failureCode: 'funding-rate-history-query-unavailable' as const }),
  queryOpenInterestHistory: async () => ({ state: 'unavailable' as const, failureCode: 'open-interest-history-query-unavailable' as const }),
  hasFuturesCrowding: () => false
})
export const UNAVAILABLE_CAPITAL: CapitalConditionsSnapshotResult = Object.freeze({ state: 'unavailable', failureCode: 'capital-conditions-query-unavailable' })
export const UNAVAILABLE_SENTIMENT: SentimentLegService = Object.freeze({
  queryFearGreedSnapshot: async () => ({ state: 'unavailable' as const, failureCode: 'fear-greed-query-unavailable' as const })
})

export function fundingOf(port: DerivativesReadPort | undefined): FundingDomainQueryService {
  if (port?.funding !== undefined) return port.funding
  if (typeof port?.queryFundingRateHistory === 'function' && typeof port?.queryOpenInterestHistory === 'function') {
    return port as FundingDomainQueryService
  }
  return UNAVAILABLE_FUNDING
}

export function sentimentOf(port: Partial<SentimentLegService> | undefined): SentimentLegService {
  if (port?.queryFearGreedSnapshot === undefined) return UNAVAILABLE_SENTIMENT
  return {
    queryFearGreedSnapshot: port.queryFearGreedSnapshot,
    ...(port.querySentimentOptionsCard === undefined ? {} : { querySentimentOptionsCard: port.querySentimentOptionsCard })
  }
}

export function repositoryOf(
  repository: CapabilityRuntimePorts['analysisRepository'] | undefined
): IntelligenceNewsReadPorts['repository'] | undefined {
  if (repository === undefined) return undefined
  return {
    getEventGroup: (eventGroupId) => repository.getEventGroup(eventGroupId) as unknown as EventGroup | undefined,
    listRuns: () => repository.listRuns?.() ?? [],
    listSnapshots: (eventGroupId) => repository.listSnapshots?.(eventGroupId) ?? [],
    triggeredItemIdOf: (run) => (run as Readonly<{ triggeredItemId?: string }>).triggeredItemId,
    // 延迟代理：configure 期属性读取会抛 analysis-repository-unavailable，改成调用时现取。
    get triggerOf() { return repository.triggerOf },
    get latestNewsSentimentByStoryKey() { return repository.latestNewsSentimentByStoryKey }
  }
}

import { configureMarketWatchRuntime } from '@capabilities/market-watch'
import { MARKET_ANALYSIS_CONTRACT_POLICY } from '@capabilities/briefing/browser'

import type { MarketIntelligencePublicQueryService } from '../service/intelligence/public-query/publicQueryService'

/**
 * 市场状态 buildSnapshot 的运行时读口装配（§4.1.14 裁定 C）：产品装配只调用一次。
 * 读口来自产品 publicQueryService；能力包不 import 产品，由这里把实例交给能力公开配置入口。
 */
export function configureMarketWatchAnalysisRuntime(input: Readonly<{
  now: () => string
  idFactory: () => string
  publicQueryService: MarketIntelligencePublicQueryService
}>): void {
  configureMarketWatchRuntime({
    now: input.now,
    idFactory: input.idFactory,
    schemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.schemaVersion,
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
    reads: {
      queryCrossAssetSnapshot: queryInput => input.publicQueryService.queryCrossAssetSnapshot(queryInput),
      getCrossAssetQueryFailure: () => input.publicQueryService.getCrossAssetQueryFailure?.() ?? null,
      queryMacroMarketSnapshot: () => input.publicQueryService.queryMacroMarketSnapshot(),
      queryMarketCalendarMonth: queryInput => input.publicQueryService.queryMarketCalendarMonth(queryInput),
      queryMarketDivergence: queryInput => input.publicQueryService.queryMarketDivergence(queryInput)
    }
  })
}

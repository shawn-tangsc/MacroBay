import type { MarketIntelligencePublicQueryService } from '../public-query/publicQueryService'
import { configureMarketWatchAnalysisRuntime } from './marketWatchRuntimeWiring'

/**
 * 已交 `buildSnapshot` 的能力运行时注入（§4.1.14 裁定 C）。
 *
 * 产品装配只在这里对每个能力调用一次其公开的 `configure<Capability>Runtime`；
 * 读服务来自已装配的 `publicQueryService` / pipeline / repository，能力包不 import 产品。
 */
export function configureAnalysisCapabilityRuntimes(input: Readonly<{
  now: () => string
  idFactory: () => string
  publicQueryService: MarketIntelligencePublicQueryService
}>): void {
  // market-watch 仍走过渡期产品读口注入；sentiment 已切统一端口（platformCapabilities + 平台装配）。
  configureMarketWatchAnalysisRuntime({
    now: input.now,
    idFactory: input.idFactory,
    publicQueryService: input.publicQueryService
  })
}

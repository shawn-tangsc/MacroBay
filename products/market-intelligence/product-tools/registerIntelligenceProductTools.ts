import type { JobRuntime } from '@platform/jobs'

import type { IntelligenceModule } from '../service/intelligence/intelligenceModule'
import { setMarketAnalysisContextToolReader } from '@capabilities/market-watch'
import { buildMarketAnalysisContext } from '../public-query/marketAnalysisContextQuery'
import type { MarketAnalysisContextInput } from '@capabilities/briefing/browser'
import { setPlatformAgentRosterSources } from '@platform/ai/product-tools'
import { allAgentRoles } from '../catalogs/agentRoleCatalog'
import { allIntelligenceAgentCapabilities } from '../agent-capabilities/capabilityToolCatalog'

export function registerIntelligenceProductTools(
  _register: (registration: import('@platform/ai/product-tools/productAgentToolBootstrapContracts').ProductAgentToolHandlerRegistration) => void,
  _jobRuntime: JobRuntime,
  intelligenceModule: IntelligenceModule
): void {
  const publicQueryService = () => intelligenceModule.publicQueryService

  setMarketAnalysisContextToolReader(async (input) =>
    buildMarketAnalysisContext(input as MarketAnalysisContextInput, publicQueryService()))
  setPlatformAgentRosterSources({
    roles: allAgentRoles,
    catalog: allIntelligenceAgentCapabilities
  })
}

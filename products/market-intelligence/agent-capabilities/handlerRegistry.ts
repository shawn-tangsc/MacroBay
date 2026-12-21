import type { JobRuntime } from '@platform/jobs'

import type { IntelligenceModule } from '../service/intelligence/intelligenceModule'
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import type {
  ProductAgentToolHandlerRegistration
} from '@platform/ai/product-tools/productAgentToolBootstrapContracts'

import type {
  IntelligenceAgentCapability
} from '@platform/ai/product-tools/capabilityTypes'
import type { AgentChangeLog } from '@platform/ai/product-tools/agentChangeLog'
import type { MacroCalendarWriteOps as MacroCalendarOps } from '@capabilities/event-watch'
import type { CrossAssetSnapshotToolPort, CrossAssetWriteHandlerDeps } from '@capabilities/market-watch'
type CrossAssetOps = CrossAssetWriteHandlerDeps['crossAssetOps'] & Pick<CrossAssetSnapshotToolPort, 'readLeaseState'>
import { buildMarketAnalysisContext } from '../public-query/marketAnalysisContextQuery'
import type { MarketAnalysisContextInput } from '@capabilities/briefing/browser'
import { setMarketAnalysisContextToolReader } from '@capabilities/market-watch'

/** Everything a write handler may reach; produced once per registration. */
export type WriteHandlerDeps = {
  jobRuntime: JobRuntime
  intelligenceModule: IntelligenceModule
  macroCalendarOps: MacroCalendarOps
  crossAssetOps: CrossAssetOps
  /** Lazily opens the product's audit store; a test may hand back its own instance. */
  openChangeLog: () => AgentChangeLog
}

export type IntelligenceAgentToolHandlerDeps = {
  jobRuntime: JobRuntime
  intelligenceModule: IntelligenceModule
  getAppLanguage?: () => Promise<AppLanguage>
  macroCalendarOps: MacroCalendarOps
  crossAssetOps: CrossAssetOps
  /** 新闻素材读口（现取现用）：store 由装配根给，handler 不自己开库。 */
  newsMaterials?: (itemId: string) => import('@capabilities/intelligence').NewsMaterialReadResult
  /** Test seam; production opens the product-owned audit store lazily on the first write. */
  changeLog?: AgentChangeLog
}

/** A capability without a handler binding cannot be registered at all. */
export function assertCapabilityRegistration(
  capability: Pick<IntelligenceAgentCapability, 'id' | 'handlerId'>
): void {
  if (typeof capability.handlerId !== 'string' || capability.handlerId.trim().length === 0) {
    throw new Error(`Capability "${capability.id}" declares no handlerId.`)
  }
}

export function registerIntelligenceAgentToolHandlers(
  _register: (registration: ProductAgentToolHandlerRegistration) => void,
  deps: IntelligenceAgentToolHandlerDeps
): void {
  setMarketAnalysisContextToolReader(async (input) =>
    buildMarketAnalysisContext(input as MarketAnalysisContextInput, deps.intelligenceModule.publicQueryService))

}

import { join } from 'node:path'

import type { JobRuntime } from '@platform/jobs'

import type { IntelligenceModule } from '../service/intelligence/intelligenceModule'
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import type {
  ProductAgentToolHandlerRegistration
} from '@platform/ai/product-tools/productAgentToolBootstrapContracts'

import type {
  IntelligenceAgentCapability
} from '@platform/ai/product-tools/capabilityTypes'
import { createAgentChangeLog, type AgentChangeLog } from '@platform/ai/product-tools/agentChangeLog'
import { getIntelligenceProductDataDir } from '../service/intelligence/intelligenceModule'
import { buildPlatformCapabilityCatalog, setPlatformAgentRosterSources } from '@platform/ai/product-tools'
import type { MacroCalendarWriteOps as MacroCalendarOps } from '@capabilities/event-watch'
import type { CrossAssetSnapshotToolPort, CrossAssetWriteHandlerDeps } from '@capabilities/market-watch'
type CrossAssetOps = CrossAssetWriteHandlerDeps['crossAssetOps'] & Pick<CrossAssetSnapshotToolPort, 'readLeaseState'>
import { getIntelligenceService } from '../ipc/registerIntelligenceIpc'
import { allAgentRoles } from '../catalogs/agentRoleCatalog'
import { buildMarketAnalysisContext } from '../public-query/marketAnalysisContextQuery'
import type { MarketAnalysisContextInput } from '@capabilities/briefing/browser'
import {
  setConfigureCrossAssetWriteToolDeps,
  setDashboardFeedStatusToolReader,
  setMarketAnalysisContextToolReader
} from '@capabilities/market-watch'
import {
  handleGetDailyPulseWithDeps,
  handleGetIntelligenceTimelineWithDeps,
  handleGetLatestConclusionWithDeps,
  setIntelligenceReadToolsPort,
  setIntelligenceSourceOpsToolsPort
} from '@capabilities/intelligence'
import { allSources } from '@capabilities/data-sources/browser'

const PRODUCT_ID = 'market-intelligence'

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
  setPlatformAgentRosterSources({
    roles: allAgentRoles,
    // 能力目录由平台从生成的 capabilityTools 构建；不再读产品目录表。
    catalog: buildPlatformCapabilityCatalog({ productId: PRODUCT_ID })
  })

  // One audit store per registration, opened on the first write that needs it rather than at boot.
  let openedChangeLog: AgentChangeLog | undefined
  const openChangeLog = (): AgentChangeLog => {
    if (deps.changeLog) return deps.changeLog
    openedChangeLog ??= createAgentChangeLog(
      join(getIntelligenceProductDataDir(), 'agent-change-log.sqlite'),
      { tableName: 'intelligence_agent_change_log' }
    )
    return openedChangeLog
  }
  const writeDeps: WriteHandlerDeps = {
    jobRuntime: deps.jobRuntime,
    intelligenceModule: deps.intelligenceModule,
    macroCalendarOps: deps.macroCalendarOps,
    crossAssetOps: deps.crossAssetOps,
    openChangeLog
  }
  setDashboardFeedStatusToolReader(() => deps.intelligenceModule.dashboardFeedStatus.status())
  // 跨资产两个旧工具已由能力 manifest 声明：读工具的读口与写工具的跨资产动作端口在此绑一次，
  // 未绑定时能力侧 fail-closed（与日历工具同一接法）。
  // 包装壳只在真正调用时摸 crossAssetOps：注册期测试夹具不提供端口（访问即抛 proxy）。
  const crossAssetOps: CrossAssetOps = {
    acquire: () => deps.crossAssetOps.acquire(),
    renew: leaseId => deps.crossAssetOps.renew(leaseId),
    release: leaseId => deps.crossAssetOps.release(leaseId),
    refresh: leaseId => deps.crossAssetOps.refresh(leaseId),
    testInterface: () => deps.crossAssetOps.testInterface(),
    cancelInterfaceTest: () => deps.crossAssetOps.cancelInterfaceTest(),
    readConfiguration: () => deps.crossAssetOps.readConfiguration(),
    readLeaseState: () => deps.crossAssetOps.readLeaseState()
  }
  setConfigureCrossAssetWriteToolDeps({
    crossAssetOps,
    openChangeLog
  })
  setIntelligenceReadToolsPort({
    getIntelligenceTimeline: (input) =>
      handleGetIntelligenceTimelineWithDeps(input, { service: getIntelligenceService(deps.intelligenceModule) }),
    getLatestConclusion: (input) =>
      handleGetLatestConclusionWithDeps(input, {
        repository: deps.intelligenceModule.marketAnalysisRuntime.repository
      }),
    getDailyPulse: (input) =>
      handleGetDailyPulseWithDeps(input, {
        publicQueryService: deps.intelligenceModule.publicQueryService,
        newsSentiment: deps.intelligenceModule.newsSentiment,
        ...(deps.intelligenceModule.sourceProfileStore === undefined
          ? {}
          : { sourceProfileStore: deps.intelligenceModule.sourceProfileStore }),
        sourceDeclarations: () => allSources()
      })
  })
  setIntelligenceSourceOpsToolsPort({
    sourceRead: {
      productId: PRODUCT_ID,
      jobRuntime: deps.jobRuntime,
      sources: {
        getOperationsHealth: () => getIntelligenceService(deps.intelligenceModule).getOperationsHealth(),
        listDefinitions: () => deps.intelligenceModule.sourcesService.listDefinitions(),
        listProfiles: () => deps.intelligenceModule.sourcesService.listProfiles(),
        getDetail: (sourceId) => deps.intelligenceModule.sourcesService.getDetail(sourceId)
      }
    },
    get translationStatus() { return deps.intelligenceModule.translationService }
  })
}

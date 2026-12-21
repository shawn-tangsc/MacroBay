/**
 * 产品装配壳：工作台读模型已迁入
 * `capabilities/intelligence/application/intelligenceWorkspaceQueries.ts`；
 * 这里只注入产品源目录与来源覆盖（含 macro-research 新鲜度窗口）两处端口。
 */
import type { IntelligenceSourcesService, IntelligenceTranslationService } from '@capabilities/data-sources'
import {
  createIntelligenceWorkspaceQueries as createCapabilityWorkspaceQueries,
  type IntelligenceWorkspaceQueries as CapabilityWorkspaceQueries
} from '@capabilities/intelligence'
import type { NormalizedMarketEvent } from '@capabilities/event-watch/browser'
import type { IntelligencePipeline } from './intelligencePipeline'
import { buildSourceCoverage } from './intelligenceSourceCoverage'
import { getIntelligenceSourceDefinition, listIntelligenceSourceDefinitions } from '@capabilities/data-sources/browser'
import '../service/intelligence/application/sourceRegistryConfiguration.ts'

export type {
  IntelligenceDetailView,
  IntelligenceOperationsHealthView,
  IntelligenceOverviewView,
  IntelligenceSentimentAggregateRow,
  IntelligenceTimelineRow,
  IntelligenceWorkspaceAlertRecord,
  IntelligenceWorkspaceFilters,
  IntelligenceWorkspaceState,
  IntelligenceWorkspaceTimeRange,
  IntelligenceWorkspaceView,
  WorkspaceMatchContext
} from '@capabilities/intelligence'

export type IntelligenceWorkspaceQueries = CapabilityWorkspaceQueries

export function createIntelligenceWorkspaceQueries(deps: {
  pipeline: IntelligencePipeline
  sourcesService: IntelligenceSourcesService
  translationService?: IntelligenceTranslationService
  listLegacyEvents?: (limit?: number) => Promise<NormalizedMarketEvent[]>
}): IntelligenceWorkspaceQueries {
  return createCapabilityWorkspaceQueries({
    ...deps,
    sourceCatalog: {
      list: listIntelligenceSourceDefinitions,
      get: getIntelligenceSourceDefinition
    },
    buildSourceCoverage: (input) => buildSourceCoverage({
      profileById: input.profileById,
      pipeline: input.pipeline
    })
  })
}

/**
 * 产品装配壳：情报工作台服务已迁入 `capabilities/intelligence/application/intelligenceService.ts`；
 * 这里只注入产品源目录与来源覆盖两处端口，旧导出形状不变。
 */
import {
  createIntelligenceService as createCapabilityIntelligenceService,
  type IntelligenceService as CapabilityIntelligenceService
} from '@capabilities/intelligence'
import { buildSourceCoverage } from './intelligenceSourceCoverage'
import { getIntelligenceSourceDefinition, listIntelligenceSourceDefinitions } from '@capabilities/data-sources/browser'
import '../service/intelligence/application/sourceRegistryConfiguration.ts'

export { createMarketEventJsonStorage } from '@capabilities/event-watch'
export type { IntelligenceService } from '@capabilities/intelligence'
export type { IntelligenceServiceDependencies } from '@capabilities/intelligence'

export function createIntelligenceService(
  deps: Omit<import('@capabilities/intelligence').IntelligenceServiceDependencies, 'sourceCatalog' | 'buildSourceCoverage'>
): CapabilityIntelligenceService {
  return createCapabilityIntelligenceService({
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

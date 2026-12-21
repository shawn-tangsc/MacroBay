import { join } from 'node:path'

import type { IntelligenceModule } from '../service/intelligence/intelligenceModule'
import { app } from 'electron'

import { createIntelligenceService } from '@capabilities/intelligence'
import { createMarketEventJsonStorage, createMarketEventStore } from '@capabilities/event-watch'
import { getIntelligenceSourceDefinition, listIntelligenceSourceDefinitions } from '@capabilities/data-sources/browser'
import { buildSourceCoverageWithMacroFreshness as buildSourceCoverage } from '@capabilities/macro-research'

const PRODUCT_ID = 'market-intelligence'

let intelligenceService: ReturnType<typeof createIntelligenceService> | null = null

function getProductDataDir(): string {
  return join(app.getPath('userData'), 'products', PRODUCT_ID)
}

/**
 * 情报服务单例：产品侧查询服务与 agent 工具在工具运行时端口迁移完成前共用同一个实例。
 * 这里不再注册任何 IPC；IPC 已由各能力的 `configureRuntime` / 平台 AR、通知注册。
 */
export function getIntelligenceService(intelligenceModule: IntelligenceModule) {
  if (!intelligenceService) {
    const module = intelligenceModule
    intelligenceService = createIntelligenceService({
      marketEventStore: createMarketEventStore(
        createMarketEventJsonStorage(join(getProductDataDir(), 'market-events.json'))
      ),
      pipeline: module.pipeline,
      sourcesService: module.sourcesService,
      translationService: module.translationService,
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
  return intelligenceService
}

export function resetIntelligenceServiceForTests(): void {
  intelligenceService = null
}

import { join } from 'node:path'

import type { IntelligenceModule } from '../service/intelligence/intelligenceModule'
import { MARKET_ANALYSIS_IPC_METHODS } from '../contracts/marketAnalysisIpcContracts'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import { app } from 'electron'

import { createIntelligenceService } from '@capabilities/intelligence'
import { createMarketEventJsonStorage, createMarketEventStore } from '@capabilities/event-watch'
import { getIntelligenceSourceDefinition, listIntelligenceSourceDefinitions } from '@capabilities/data-sources/browser'
import { buildSourceCoverageWithMacroFreshness as buildSourceCoverage } from '@capabilities/macro-research'
import { INTELLIGENCE_IPC_METHODS } from '../contracts/intelligenceIpcMethods'
import type { PushChannelsResolution } from '@platform/notifications/delivery/pushChannelResolution'

const PRODUCT_ID = 'market-intelligence'

let intelligenceService: ReturnType<typeof createIntelligenceService> | null = null

function getProductDataDir(): string {
  return join(app.getPath('userData'), 'products', PRODUCT_ID)
}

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

export function registerIntelligenceIpc(
  register: ProductIpcRegistrar,
  intelligenceModule: IntelligenceModule,
  /**
   * 点击前的通道可用性：平台唯一那一份派生（`resolvePushChannels`），由装配处注射。
   * 这里只**去掉通道名**再交出去——渲染层拿不到名字，就不会拿它去拼「已发到 X」。
   */
  readPushChannel?: () => Promise<PushChannelsResolution>
): void {
  if (readPushChannel !== undefined) {
    register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.getAnalysisConclusionSendChannel, async () => {
      const resolved = await readPushChannel()
      // 多通道是合法状态：`multiple` 只为旧读法留到第 3 笔，恒为 false（不再有「配置冲突」这回事）。
      return resolved.ok
        ? { state: 'ready' as const }
        : { state: 'unavailable' as const, enabledChannelCount: resolved.enabledChannelCount, multiple: false }
    })
  }

  /**
   * 「发送到频道」的载荷校验：**只有运行 id 一个字段**，写在这里而不是复用别人的读取器
   * （推送请求被拿去按删除规矩校验过一次，那条 bug 就是复用造成的）。
   * 结论句、去重键、通道全部由主进程按 id 现取，渲染层传不了内容。
   */
  register(PRODUCT_ID, INTELLIGENCE_IPC_METHODS.sendAnalysisConclusion, async (payload) => {
    const analysisRunId = (payload as { analysisRunId?: unknown } | undefined)?.analysisRunId
    if (typeof analysisRunId !== 'string' || analysisRunId.trim().length === 0 || analysisRunId.length > 200) {
      throw new Error('analysisRunId must be a non-empty string of at most 200 characters.')
    }
    return intelligenceModule.marketAnalysisRuntime.sendConclusion({ analysisRunId })
  })

  // 宏观抽屉右上角两个动作（Chief 2026-12-07）：解读不要求组 id，推送按 runId 走上面那条发送路。
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.startManualMacroRead, async () =>
    intelligenceModule.manualMacroReads.start())
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.getManualMacroState, async () =>
    intelligenceModule.manualMacroReads.state())
  register(PRODUCT_ID, MARKET_ANALYSIS_IPC_METHODS.pushManualMacroConclusion, async () =>
    intelligenceModule.manualMacroReads.push())
}

export function resetIntelligenceServiceForTests(): void {
  intelligenceService = null
}

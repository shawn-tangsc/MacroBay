import { sourceServices } from '@capabilities/data-sources'
const { disableMaintenanceOnlyKeylessSources, migrateKeylessSourceDefaults } = sourceServices
import { sourceCatalogReader as productSourceCatalogReader, sourceItemReader as productSourceItemReader } from '@capabilities/data-sources/browser'
import { join } from 'node:path'

import type { JobRuntime } from '@platform/jobs'

import { intelligenceRawRecordStartupRecoveryPolicy } from './intelligenceModuleContracts'
import type { createIntelligenceSourcesService } from '../../application/intelligenceSourcesService'
import type { MarketAnalysisRuntime } from '../../jobs/registerMarketAnalysisRuntime'
import type { SourceProfileStore } from '@capabilities/data-sources'
import type { IntelligenceModulePlatformHooks } from './intelligenceModuleContracts'

/**
 * `intelligenceModule` 的默认源迁移与启动链（拆分 M6，2026-11-15，**只搬不改**）。
 *
 * 这一段是**顺序契约**，不是普通装配：默认源迁移（一开）→ 维护备用关回去（顺序不能反）→
 * 原始记录补跑 → `sourcesService.initializeRuntime()` →
 * `marketAnalysisRuntime.startRecovery()`。原文件里三段是**并联的 `.finally`**
 * （补跑、运行时恢复互不阻塞），写成 `await` 串行会让补跑超时（30s）挡采集。
 * 所以这里逐字保留 `.then().finally().finally().then()` 链和末尾那个 `void startupReady`。
 *
 * 一处吞错逐字保留：默认源迁移 `.catch(() => undefined)`。
 */
export function createIntelligenceStartup(input: {
  jobRuntime: JobRuntime
  dataDir: string
  profileStore: SourceProfileStore
  sourcesService: ReturnType<typeof createIntelligenceSourcesService>
  marketAnalysisRuntime: MarketAnalysisRuntime
  /** 启动窗口的网络就绪门。可选：headless / 窄测试没有它。 */
  modelNetworkReadiness?: Readonly<{ start: () => void }>
  hooks: IntelligenceModulePlatformHooks
}) {
  const { jobRuntime, dataDir, profileStore, sourcesService, marketAnalysisRuntime, hooks } = input
  // 启动就绪门放在**启动引导阶段**，不是第一次模型调用的入口：网络是进程级的，先把它探通，
  // 启动窗口内排队的运行才有同一个答案。**只覆盖启动窗口**——它跑完一次（成功或 20 秒超时）
  // 就不再阻塞任何运行，不是网络抖动的通用兜底。探针与运行都不在这里 await：启动链的顺序
  // 契约不变，探针在后台退避，运行自己等标记。
  input.modelNetworkReadiness?.start()
  // The dashboard's first screen (sentiment, fear & greed, stablecoin capital) is fed by sources
  // that need no credential; a fresh install should not require toggling them on before the cards
  // can do anything. An existing profile wins, so a reader's "off" is never overridden.
  // 一次性迁移：老安装里「免钥匙 + live」的源曾被旧默认写成关，这里打开一次（标记写在
  // `intelligence-source-migration-markers.json`，之后读者再关就是关）。口径见
  // `isDefaultEnabledDefinition`：免钥匙 + 已就绪即默认启用，维护备用（还没用上）的除外。
  const migrationMarkers = join(dataDir, 'intelligence-source-migration-markers.json')
  const ensureDefaultSources = migrateKeylessSourceDefaults({ markerPath: migrationMarkers, store: profileStore, catalog: productSourceCatalogReader, sourceItems: productSourceItemReader })
    // 第二条：把维护备用那批关回去（第一条先把它们一起打开了，顺序不能反）。
    .then(() => disableMaintenanceOnlyKeylessSources({ markerPath: migrationMarkers, store: profileStore, catalog: productSourceCatalogReader, sourceItems: productSourceItemReader }))
    .catch(() => undefined)
  const startupReady = ensureDefaultSources
    .then(() => intelligenceRawRecordStartupRecoveryPolicy.completeBeforeSourceRuntime(jobRuntime))
    .finally(() => sourcesService.initializeRuntime().catch(() => undefined))
    .finally(() => marketAnalysisRuntime.startRecovery().catch(() => undefined))
    .then(() => undefined, () => undefined)
  void startupReady
  return { startupReady }
}

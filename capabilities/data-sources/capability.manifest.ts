/**
 * data-sources（数据源底座）的声明（§4.1.20.1 A，通用能力，不占十二格）。
 *
 * 这里只有数据：不 import 实现、不读环境、不做判断。
 * - `kind: 'common'`：不进能力注册表/殿/设置模块，只进平台装配/jobs/tools/notifications；
 * - `agents: []`：无 lead，不占角色格；
 * - `sources: []`：站点级表在 `providerSites`/`providerRegistryTypes`，源项归各能力 manifest `sources`；
 * - `settings: []`：站点设置页由 settings-hub 通用区直接挂 `@capabilities/data-sources/ui`，不经 manifest settings；
 * - `jobs`：有静态定义或需进定时任务页的静态作业声明；每源动态 id（collect/translate）运行期拼，不进 manifest；
 * - `runtime.configure`：平台自动装配按统一 `CapabilityRuntimePorts` 调 `configureDataSourcesRuntime(ports)`；
 *   源注册表取生成物，日历官方 feeds 走 `ports.readPorts.get('event-watch')`；
 * - `notifications`：来源健康两条事件（`sourceConsecutiveFailed`/`sourceStale`）。
 */
import type {
  CapabilityAgentDeclaration,
  CapabilityEntrypointDeclaration,
  CapabilityNotificationsDeclaration,
  CapabilitySettingDeclaration
} from '@platform/capability-registry/types'

import type { CapabilitySourceEntry } from './schema/sourceEntry'
import { DATA_SOURCES_IPC_METHODS } from './contracts/ipcMethods'
import { SYNC_RUN_IPC_METHODS } from './contracts/syncRunRecords'
import {
  INTELLIGENCE_ARCHIVE_COMPACTION_JOB,
  INTELLIGENCE_COLLECT_SOURCE_JOB,
  INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB,
  INTELLIGENCE_PARQUET_EXPORT_JOB,
  INTELLIGENCE_PURGE_JOB,
  INTELLIGENCE_RECOVER_PENDING_RAW_RECORDS_JOB,
  INTELLIGENCE_REINDEX_JOB,
  INTELLIGENCE_REPLAY_WINDOW_JOB,
  INTELLIGENCE_TRANSLATE_ITEMS_JOB,
  MARKET_HISTORY_RETENTION_JOB_ID
} from './contracts/jobIds'
import { dataSourcesNotificationEvents } from './notifications/events'

export { dataSourcesNotificationEvents } from './notifications/events'

export type DataSourcesJobDeclaration = Readonly<{ id: string }>

/** 通道声明（§4.1.20.3 新形）：逻辑 id + 产品 serviceRoutes 内的通道名；handler 由 configure 注册。 */
export type DataSourcesIpcDeclaration = Readonly<{
  id: string
  channel: string
}>

const SOURCE_IPC_METHOD_KEYS = [
  'listDefinitions', 'listProfiles', 'getSettingsView', 'revealCredential',
  'setCalendarEnabled', 'getAgentView', 'getPanelView', 'getPageState',
  'saveProfile', 'setEnabled', 'testCredentials', 'runNow', 'replayWindow',
  'getHealth', 'testConnection'
] as const

const TRANSLATION_IPC_METHOD_KEYS = [
  'translationGetSettings', 'translationSaveSettings', 'translationQueueMissing',
  'translationRetryFailed', 'translationGetStatus', 'translationGetModuleStatus'
] as const

const CELL_ENABLED_IPC_METHOD_KEYS = [
  'readCellEnabled', 'setCellEnabled', 'readCellSelection', 'setCellSelection'
] as const

export type DataSourcesCapabilityManifest = Readonly<{
  id: string
  kind: 'common'
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  agents: readonly CapabilityAgentDeclaration[]
  sources: readonly CapabilitySourceEntry[]
  settings: readonly CapabilitySettingDeclaration[]
  jobs: readonly DataSourcesJobDeclaration[]
  entrypoints: readonly CapabilityEntrypointDeclaration[]
  ipc: readonly DataSourcesIpcDeclaration[]
  /** 进程内公开读口对象（manifest `readPorts`，§4.1.20.6）：供 market-watch 等读源档案/凭据/治理队列。 */
  readPorts?: Readonly<{ module: string; export: string }>
  notifications?: CapabilityNotificationsDeclaration
  runtime: Readonly<{
    configure: Readonly<{ module: string; export: string }>
    reads?: readonly string[]
  }>
}>

export const dataSourcesCapabilityManifest: DataSourcesCapabilityManifest = Object.freeze({
  id: 'data-sources',
  kind: 'common',
  version: 3,
  name: Object.freeze({ 'zh-CN': '数据源', 'en-US': 'Data sources' }),
  agents: Object.freeze([]),
  sources: Object.freeze([]),
  settings: Object.freeze([]),
  /**
   * 静态作业声明（§4.1.20.1 A 表）：
   * - collectSource / normalizeRawRecords / translateItems：采集/归一/翻译 handler；每源动态定义 id 运行期由
   *   `sourceCollectJobDefinitionId` / `translationJobDefinitionId` 拼，不进 manifest；
   * - recoverPendingRawRecords：interval 10 min 回捞（定义在 `rawRecordRecoveryJob.ts`）；
   * - retain-market-history：interval 24 h 保留期执行（定义在 `retention/marketHistoryRetentionJob.ts`）。
   * collectSource 按源动态拼定义 id；其余流水线 handler 无静态定义，由 configure 注册 handler，
   * 声明它们的 id 以便生成 capabilityJobs 与完整性校验。
   */
  jobs: Object.freeze([
    Object.freeze({ id: INTELLIGENCE_COLLECT_SOURCE_JOB }),
    Object.freeze({ id: INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB }),
    Object.freeze({ id: INTELLIGENCE_RECOVER_PENDING_RAW_RECORDS_JOB }),
    Object.freeze({ id: INTELLIGENCE_TRANSLATE_ITEMS_JOB }),
    Object.freeze({ id: INTELLIGENCE_ARCHIVE_COMPACTION_JOB }),
    Object.freeze({ id: INTELLIGENCE_PARQUET_EXPORT_JOB }),
    Object.freeze({ id: INTELLIGENCE_PURGE_JOB }),
    Object.freeze({ id: INTELLIGENCE_REPLAY_WINDOW_JOB }),
    Object.freeze({ id: INTELLIGENCE_REINDEX_JOB }),
    Object.freeze({ id: MARKET_HISTORY_RETENTION_JOB_ID })
  ]),
  entrypoints: Object.freeze([
    Object.freeze({
      id: 'configure_intelligence_source',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/sourceToolDeclarations.ts', export: 'configureIntelligenceSourceTool' }),
      handler: Object.freeze({ module: './tools/sourceToolHandlers.ts', export: 'handleConfigureIntelligenceSourceTool' })
    }),
    Object.freeze({
      id: 'operate_intelligence_source',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/sourceToolDeclarations.ts', export: 'operateIntelligenceSourceTool' }),
      handler: Object.freeze({ module: './tools/sourceToolHandlers.ts', export: 'handleOperateIntelligenceSourceTool' })
    }),
    Object.freeze({
      id: 'configure_translation',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/sourceToolDeclarations.ts', export: 'configureTranslationTool' }),
      handler: Object.freeze({ module: './tools/sourceToolHandlers.ts', export: 'handleConfigureTranslationTool' })
    }),
    Object.freeze({
      id: 'request_source_credential',
      access: 'public' as const,
      tool: Object.freeze({ module: './tools/sourceToolDeclarations.ts', export: 'requestSourceCredentialTool' }),
      handler: Object.freeze({ module: './tools/sourceToolHandlers.ts', export: 'handleRequestSourceCredentialTool' })
    })
  ]),
  ipc: Object.freeze([
    Object.freeze({ id: 'syncRuns.list', channel: SYNC_RUN_IPC_METHODS.list }),
    Object.freeze({ id: 'syncRuns.aggregates', channel: SYNC_RUN_IPC_METHODS.aggregates }),
    ...SOURCE_IPC_METHOD_KEYS.map((key) =>
      Object.freeze({ id: `intelligenceSources.${key}`, channel: DATA_SOURCES_IPC_METHODS[key] })),
    ...TRANSLATION_IPC_METHOD_KEYS.map((key) =>
      Object.freeze({ id: `intelligenceTranslation.${key}`, channel: DATA_SOURCES_IPC_METHODS[key] })),
    ...CELL_ENABLED_IPC_METHOD_KEYS.map((key) =>
      Object.freeze({ id: `cellEnabled.${key}`, channel: DATA_SOURCES_IPC_METHODS[key] }))
  ]),
  notifications: Object.freeze({ events: dataSourcesNotificationEvents }),
  readPorts: Object.freeze({
    module: './index.ts',
    export: 'dataSourcesReadPorts'
  }),
  runtime: Object.freeze({
    configure: Object.freeze({ module: './index.ts', export: 'configureDataSourcesRuntime' }),
    reads: Object.freeze([])
  })
})

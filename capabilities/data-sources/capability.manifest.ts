/**
 * data-sources（数据源底座）的声明（§4.1.20.1 A，通用能力，不占十二格）。
 *
 * 这里只有数据：不 import 实现、不读环境、不做判断。
 * - `kind: 'common'`：不进能力注册表/殿/设置模块，只进平台装配/jobs/tools/notifications；
 * - `agents: []`：无 lead，不占角色格；
 * - `sources: []`：站点级表在 `providerSites`/`providerRegistryTypes`，源项归各能力 manifest `sources`；
 * - `settings: []`：站点设置页由 settings-hub 通用区直接挂 `@capabilities/data-sources/ui`，不经 manifest settings；
 * - `jobs`：有静态定义或需进定时任务页的静态作业声明；每源动态 id（collect/translate）运行期拼，不进 manifest；
 * - `runtime.configure`：平台自动装配调用 `configureDataSourcesRuntime(ports)`，产品 id 与源注册表等由端口显式注入；
 * - `notifications`：来源健康两条事件（`sourceConsecutiveFailed`/`sourceStale`）。
 */
import type {
  CapabilityAgentDeclaration,
  CapabilityNotificationsDeclaration,
  CapabilitySettingDeclaration
} from '@platform/capability-registry/types'

import type { CapabilitySourceEntry } from './schema/sourceEntry'
import {
  INTELLIGENCE_COLLECT_SOURCE_JOB,
  INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB,
  INTELLIGENCE_RECOVER_PENDING_RAW_RECORDS_JOB,
  INTELLIGENCE_TRANSLATE_ITEMS_JOB,
  MARKET_HISTORY_RETENTION_JOB_ID
} from './contracts/jobIds'
import { dataSourcesNotificationEvents } from './notifications/events'

export { dataSourcesNotificationEvents } from './notifications/events'

export type DataSourcesJobDeclaration = Readonly<{ id: string }>

export type DataSourcesCapabilityManifest = Readonly<{
  id: string
  kind: 'common'
  version: number
  name: Readonly<{ 'zh-CN': string; 'en-US': string }>
  agents: readonly CapabilityAgentDeclaration[]
  sources: readonly CapabilitySourceEntry[]
  settings: readonly CapabilitySettingDeclaration[]
  jobs: readonly DataSourcesJobDeclaration[]
  notifications?: CapabilityNotificationsDeclaration
  runtime: Readonly<{
    configure: Readonly<{ module: string; export: string }>
    reads?: readonly string[]
  }>
}>

export const dataSourcesCapabilityManifest: DataSourcesCapabilityManifest = Object.freeze({
  id: 'data-sources',
  kind: 'common',
  version: 1,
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
   * 其余 11 个 id（6 个归 intelligence、5 个归 data-sources 但无静态定义）只由 configure 注册 handler，不在此声明。
   */
  jobs: Object.freeze([
    Object.freeze({ id: INTELLIGENCE_COLLECT_SOURCE_JOB }),
    Object.freeze({ id: INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB }),
    Object.freeze({ id: INTELLIGENCE_RECOVER_PENDING_RAW_RECORDS_JOB }),
    Object.freeze({ id: INTELLIGENCE_TRANSLATE_ITEMS_JOB }),
    Object.freeze({ id: MARKET_HISTORY_RETENTION_JOB_ID })
  ]),
  notifications: Object.freeze({ events: dataSourcesNotificationEvents }),
  runtime: Object.freeze({
    configure: Object.freeze({ module: './index.ts', export: 'configureDataSourcesRuntime' }),
    reads: Object.freeze([])
  })
})

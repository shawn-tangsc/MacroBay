import type { IntelligenceCollectionOwner } from '../schema/intelligenceSource'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import type { WriteAuditDeps } from '@platform/ai/product-tools/writeAudit'
import type { IntelligenceSourcesIpcService } from '../ipc/registerIntelligenceSourcesIpc'
import { registerIntelligenceSourcesIpc } from '../ipc/registerIntelligenceSourcesIpc'
import type { IntelligenceTranslationIpcService } from '../ipc/registerIntelligenceTranslationIpc'
import { registerIntelligenceTranslationIpc } from '../ipc/registerIntelligenceTranslationIpc'
import {
  setDataSourcesToolPorts,
  type DataSourcesToolPorts
} from '../tools/sourceToolHandlers'
import { agentRegistry, panelRegistry } from './activationRegistry'
import { createConfiguredProviderRegistry, type ProviderRegistry } from './providerRegistry'
import {
  DEFAULT_SOURCE_JOB_OWNERSHIP,
  configureSourceJobOwnership,
  projectJobRegistration as projectJobRegistrationBase,
  sourceJobIds as sourceJobIdsBase,
  type JobAwareSource,
  type SourceJobOwnership
} from './sourceJobRegistration'
import {
  buildSourceProjectionInput,
  type CalendarOfficialFeedsProjectionPort,
  type SourceProjectionInput
} from './sourceProjectionInput'
import {
  configureSourceRegistry,
  getIntelligenceSourceDefinition,
  listIntelligenceSourceDefinitions,
  type SourceRegistryData
} from './sourceRegistry'
import { createSourceRegistryReaders, type SourceRegistryReaders } from './sourceRegistryPorts'
import { configureSourceServices, sourceServices } from './sourceServices'

/**
 * data-sources 的运行时配置出口（§4.1.17 / §4.1.19，`runtime.configure` 指向本函数）。
 *
 * 平台自动装配在启动时调用一次；这里接住原产品薄装配的七件事：
 * - `sourceRegistryConfiguration`：注入生成的源注册表数据（catalog + provider source items）；
 * - `providerRegistry`：按注入后的源注册表装配站点/源项/agent/panel 查询表；
 * - `sourceRegistryPorts`：从源注册表构造目录读口与来源读口；
 * - `sourceProjectionInput`：装配投影输入（站点级与源项级分开，日历官方 feeds 由端口注入）；
 * - `sourceServices`：把默认读口注册进通用服务；
 * - `dataSourcePortBindings`：各能力的解析器/取数目标/配置解析器绑定由装配层以回调注入
 *   （data-sources 不得反向 import 能力包，G11）；
 * - `sourceJobRegistration`：源 → 作业归属表由装配层注入，本包只做投影。
 *
 * 所有外部输入都来自显式 `ports`：不写死产品 id、不 import 产品、不 import 生成物。
 */
export type DataSourcesPortBinding = Readonly<{
  /** 登记的绑定名（仅用于区分，不参与逻辑）。 */
  id: string
  install: () => void
}>

export type DataSourcesRuntimePorts = Readonly<{
  /** 启用本底座的产品 id（由平台按 `product.manifest.id` 传入，不在能力包写死）。 */
  productId: string
  /** 生成的源注册表投影（原 `sourceRegistryConfiguration` 的输入）。 */
  sourceRegistry?: SourceRegistryData
  /** 日历官方 feeds 投影端口（原 `sourceProjectionInput` 的可选入参，由 event-watch 公开入口提供）。 */
  calendarOfficialFeeds?: CalendarOfficialFeedsProjectionPort
  /** 各能力登记的解析器/配置端口绑定（原 `dataSourcePortBindings`）。 */
  portBindings?: readonly DataSourcesPortBinding[]
  /** 源 → 作业定义 id 归属表（原 `sourceJobRegistration` 注入的 `owned`/`additional`）。 */
  sourceJobOwnership?: SourceJobOwnership
  /** 产品 IPC 注册口：给了服务端口就在这里注册源设置/翻译通道（§4.1.20.3）。 */
  ipc?: Readonly<{ register: ProductIpcRegistrar }>
  /** 源服务：同时满足源 IPC 与源写工具的端口形状（由产品装配注入）。 */
  sourcesService?: IntelligenceSourcesIpcService
  /** 翻译服务：同时满足翻译 IPC 与翻译写工具的端口形状（由产品装配注入）。 */
  translationService?: IntelligenceTranslationIpcService & NonNullable<DataSourcesToolPorts['translationService']>
  /** 单条判读重试，供 operate_intelligence_source 的 retry-assessment 使用。 */
  retryItemAssessment?: NonNullable<DataSourcesToolPorts['retryItemAssessment']>
  /** 写工具的审计端口（openChangeLog 由装配注入）。 */
  audit?: WriteAuditDeps
  /** 源档案写档后的调度对账回调（源开关 → 作业排期）。 */
  onProfilesChanged?: () => void | Promise<void>
}>

export type DataSourcesRuntime = Readonly<{
  productId: string
  providerRegistry: ProviderRegistry
  readers: SourceRegistryReaders
  projectionInput: (calendarOfficialFeeds?: CalendarOfficialFeedsProjectionPort) => SourceProjectionInput
  sourceJobOwnership: SourceJobOwnership
  sourceJobIds: (source: JobAwareSource) => readonly string[]
  projectJobRegistration: (
    sources: readonly JobAwareSource[],
    scheduledDefinitionIds: ReadonlySet<string>
  ) => Readonly<Record<string, boolean>>
  services: typeof sourceServices
}>

let configuredRuntime: DataSourcesRuntime | undefined
let lastSourceRegistry: SourceRegistryData | undefined
let lastCalendarOfficialFeeds: CalendarOfficialFeedsProjectionPort | undefined
let lastSourceJobOwnership: SourceJobOwnership | undefined

/** 平台自动装配在启动时调用一次；传 `undefined` 只供用例清理。 */
export function configureDataSourcesRuntime(ports: DataSourcesRuntimePorts | undefined): void {
  if (ports === undefined) {
    configuredRuntime = undefined
    lastSourceRegistry = undefined
    lastCalendarOfficialFeeds = undefined
    lastSourceJobOwnership = undefined
    setDataSourcesToolPorts(undefined)
    return
  }
  if (ports.sourceRegistry !== undefined) {
    lastSourceRegistry = ports.sourceRegistry
    configureSourceRegistry(ports.sourceRegistry)
  }
  if (lastSourceRegistry === undefined) throw new Error('data-sources: source-registry-required')
  if (ports.calendarOfficialFeeds !== undefined) lastCalendarOfficialFeeds = ports.calendarOfficialFeeds
  if (ports.sourceJobOwnership !== undefined) lastSourceJobOwnership = ports.sourceJobOwnership
  for (const binding of ports.portBindings ?? []) binding.install()
  const providerRegistry = createConfiguredProviderRegistry()
  const catalog = {
    get: getIntelligenceSourceDefinition,
    list: listIntelligenceSourceDefinitions
  }
  const sourceItems = {
    get: providerRegistry.getSource,
    all: providerRegistry.allSources
  }
  const readers = createSourceRegistryReaders({ catalog, sourceItems })
  const collectionOwnerBySourceId: Record<string, IntelligenceCollectionOwner> = {}
  for (const definition of listIntelligenceSourceDefinitions()) {
    collectionOwnerBySourceId[definition.sourceId] = definition.collectionOwner
  }
  const projectionInput = (
    calendarOfficialFeeds: CalendarOfficialFeedsProjectionPort | undefined = lastCalendarOfficialFeeds
  ): SourceProjectionInput => buildSourceProjectionInput({
    providerRegistry: providerRegistry.providerRegistry,
    sources: providerRegistry.allSources(),
    collectionOwnerBySourceId,
    agents: agentRegistry,
    panels: panelRegistry,
    ...(calendarOfficialFeeds === undefined ? {} : { calendarOfficialFeeds })
  })
  const services = configureSourceServices({
    catalog: readers.catalog,
    sourceItems: readers.sourceItems,
    projectionInput: () => projectionInput(),
    providerOf: providerRegistry.getProvider
  })
  const sourceJobOwnership = lastSourceJobOwnership ?? DEFAULT_SOURCE_JOB_OWNERSHIP
  configureSourceJobOwnership(sourceJobOwnership)
  if (ports.ipc !== undefined && ports.sourcesService !== undefined) {
    registerIntelligenceSourcesIpc(ports.productId, ports.ipc.register, ports.sourcesService, {
      ...(ports.onProfilesChanged === undefined ? {} : { onProfilesChanged: ports.onProfilesChanged })
    })
  }
  if (ports.ipc !== undefined && ports.translationService !== undefined) {
    registerIntelligenceTranslationIpc(ports.productId, ports.ipc.register, {
      translationService: ports.translationService
    })
  }
  setDataSourcesToolPorts({
    ...(ports.sourcesService === undefined ? {} : { sourcesService: ports.sourcesService }),
    ...(ports.translationService === undefined ? {} : { translationService: ports.translationService }),
    ...(ports.retryItemAssessment === undefined ? {} : { retryItemAssessment: ports.retryItemAssessment }),
    ...(ports.audit === undefined ? {} : { audit: ports.audit })
  })
  configuredRuntime = Object.freeze({
    productId: ports.productId,
    providerRegistry,
    readers,
    projectionInput,
    sourceJobOwnership,
    sourceJobIds: (source: JobAwareSource) => sourceJobIdsBase(source, sourceJobOwnership),
    projectJobRegistration: (
      sources: readonly JobAwareSource[],
      scheduledDefinitionIds: ReadonlySet<string>
    ) => projectJobRegistrationBase(sources, scheduledDefinitionIds, sourceJobOwnership),
    services
  })
}

export function dataSourcesRuntime(): DataSourcesRuntime {
  if (configuredRuntime === undefined) throw new Error('data-sources: runtime-not-configured')
  return configuredRuntime
}

export function dataSourcesRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined
}

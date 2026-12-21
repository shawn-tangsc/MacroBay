import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import type { WriteAuditDeps } from '@platform/ai/product-tools/writeAudit'

import type { IntelligenceSourcesIpcService } from '../ipc/registerIntelligenceSourcesIpc'
import { registerIntelligenceSourcesIpc } from '../ipc/registerIntelligenceSourcesIpc'
import type { IntelligenceTranslationIpcService } from '../ipc/registerIntelligenceTranslationIpc'
import { registerIntelligenceTranslationIpc } from '../ipc/registerIntelligenceTranslationIpc'
import type { IntelligenceCollectionOwner } from '../schema/intelligenceSource'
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
  currentSourceRegistry,
  getIntelligenceSourceDefinition,
  listIntelligenceSourceDefinitions,
  type SourceRegistryData
} from './sourceRegistry'
import { createSourceRegistryReaders, type SourceRegistryReaders } from './sourceRegistryPorts'
import { configureSourceServices, sourceServices } from './sourceServices'

/**
 * data-sources 的运行时配置出口（§4.1.17 / §4.1.19 / §4.1.20.6，`runtime.configure` 指向本函数）。
 *
 * 平台自动装配按统一 `CapabilityRuntimePorts` 调一次；能力只从统一端口取东西：
 * - `ports.productId`：当前产品 id；
 * - `ports.ipc.register`：源设置/翻译 IPC 注册口；
 * - `ports.readPorts.get('event-watch')`：日历官方 feeds 投影端口（晚绑定，不 import 别的能力包）；
 * - 源注册表由平台经 `ports.readPorts.get('platform.sourceRegistry')` 注入（G11 禁止 data-sources
 *   反向 import 生成的跨能力注册表；也可由装配先 `configureSourceRegistry` 注入同一形状）。
 *
 * 产品侧源/翻译服务、判读重试、写审计与写档对账回调暂不在统一端口内，经
 * `configureDataSourcesServicePorts` 过渡注入；等平台端口补齐或能力内构建后删除。
 */
export type DataSourcesRuntimePorts = Readonly<{
  /** 启用本底座的产品 id（统一 `CapabilityRuntimePorts.productId`）。 */
  productId: CapabilityRuntimePorts['productId']
  /** 产品数据目录（统一 `CapabilityRuntimePorts.dataDir`；写工具审计日志按它懒建）。 */
  dataDir?: CapabilityRuntimePorts['dataDir']
  /** 平台统一 IPC 端口：只取注册口，不另收产品定制 ipc 对象。 */
  ipc?: Pick<CapabilityRuntimePorts['ipc'], 'register'>
  /** 平台统一读口：日历官方 feeds 从 event-watch 读口取。 */
  readPorts?: CapabilityRuntimePorts['readPorts']
}>

/** 产品侧源/翻译服务端口（暂未进入 `CapabilityRuntimePorts` 的过渡注入面）。 */
export type DataSourcesServicePorts = Readonly<{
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
let configuredServicePorts: DataSourcesServicePorts = {}
let lastDataDir: string | undefined
let lastPlatform: Readonly<{
  productId: string
  register: NonNullable<DataSourcesRuntimePorts['ipc']>['register']
}> | undefined
let lastCalendarOfficialFeeds: CalendarOfficialFeedsProjectionPort | undefined

/** 平台注入生成源注册表所用的读口 key（G11：data-sources 不 import 生成的跨能力注册表）。 */
export const SOURCE_REGISTRY_READ_PORT = 'platform.sourceRegistry'

type EventWatchCalendarReadPort = Readonly<{
  calendarOfficialFeeds?: CalendarOfficialFeedsProjectionPort
  calendarOfficialFeedsProjectionPort?: CalendarOfficialFeedsProjectionPort | (() => CalendarOfficialFeedsProjectionPort)
}>

function ensureSourceRegistry(ports: DataSourcesRuntimePorts): void {
  const provided = ports.readPorts?.get<SourceRegistryData>(SOURCE_REGISTRY_READ_PORT)
  if (provided !== undefined) {
    configureSourceRegistry(provided)
    return
  }
  try {
    currentSourceRegistry()
  } catch {
    throw new Error('data-sources: source-registry-required')
  }
}

function calendarOfficialFeedsOf(ports: DataSourcesRuntimePorts): CalendarOfficialFeedsProjectionPort | undefined {
  const eventWatch = ports.readPorts?.get<EventWatchCalendarReadPort>('event-watch')
  const direct = eventWatch?.calendarOfficialFeeds
  if (direct !== undefined && typeof direct === 'object') {
    lastCalendarOfficialFeeds = direct
    return direct
  }
  const candidate = eventWatch?.calendarOfficialFeedsProjectionPort
  const value = typeof candidate === 'function' ? (candidate as () => CalendarOfficialFeedsProjectionPort)() : candidate
  if (value !== undefined) {
    lastCalendarOfficialFeeds = value
    return value
  }
  return lastCalendarOfficialFeeds
}

function registerDataSourcesIpc(): void {
  if (lastPlatform === undefined) return
  if (configuredServicePorts.sourcesService !== undefined) {
    registerIntelligenceSourcesIpc(lastPlatform.productId, lastPlatform.register, configuredServicePorts.sourcesService, {
      ...(configuredServicePorts.onProfilesChanged === undefined
        ? {}
        : { onProfilesChanged: configuredServicePorts.onProfilesChanged })
    })
  }
  if (configuredServicePorts.translationService !== undefined) {
    registerIntelligenceTranslationIpc(lastPlatform.productId, lastPlatform.register, {
      translationService: configuredServicePorts.translationService
    })
  }
}

function syncDataSourcesToolPorts(): void {
  setDataSourcesToolPorts({
    ...(configuredServicePorts.sourcesService === undefined ? {} : { sourcesService: configuredServicePorts.sourcesService }),
    ...(configuredServicePorts.translationService === undefined ? {} : { translationService: configuredServicePorts.translationService }),
    ...(configuredServicePorts.retryItemAssessment === undefined ? {} : { retryItemAssessment: configuredServicePorts.retryItemAssessment }),
    ...(configuredServicePorts.audit === undefined ? {} : { audit: configuredServicePorts.audit }),
    ...(lastDataDir === undefined ? {} : { dataDir: lastDataDir })
  })
}

/** 产品侧过渡绑定：源/翻译服务、判读重试、写审计与写档对账回调。 */
export function configureDataSourcesServicePorts(ports: DataSourcesServicePorts | undefined): void {
  configuredServicePorts = ports ?? {}
  syncDataSourcesToolPorts()
  registerDataSourcesIpc()
}

/** 平台自动装配按统一 `CapabilityRuntimePorts` 调用；传 `undefined` 只供用例清理。 */
export function configureDataSourcesRuntime(ports: CapabilityRuntimePorts | undefined): void
/** 过渡：产品旧装配只传用到的统一端口字段（productId / dataDir / ipc.register / readPorts）。 */
export function configureDataSourcesRuntime(ports: DataSourcesRuntimePorts | undefined): void
export function configureDataSourcesRuntime(ports: DataSourcesRuntimePorts | undefined): void {
  if (ports === undefined) {
    configuredRuntime = undefined
    configuredServicePorts = {}
    lastDataDir = undefined
    lastPlatform = undefined
    lastCalendarOfficialFeeds = undefined
    setDataSourcesToolPorts(undefined)
    return
  }
  if (ports.dataDir !== undefined) lastDataDir = ports.dataDir
  syncDataSourcesToolPorts()
  ensureSourceRegistry(ports)
  const calendarOfficialFeeds = calendarOfficialFeedsOf(ports)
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
    calendarOfficialFeedsOverride: CalendarOfficialFeedsProjectionPort | undefined = calendarOfficialFeeds
  ): SourceProjectionInput => buildSourceProjectionInput({
    providerRegistry: providerRegistry.providerRegistry,
    sources: providerRegistry.allSources(),
    collectionOwnerBySourceId,
    agents: agentRegistry,
    panels: panelRegistry,
    ...(calendarOfficialFeedsOverride === undefined ? {} : { calendarOfficialFeeds: calendarOfficialFeedsOverride })
  })
  const services = configureSourceServices({
    catalog: readers.catalog,
    sourceItems: readers.sourceItems,
    projectionInput: () => projectionInput(),
    providerOf: providerRegistry.getProvider
  })
  const sourceJobOwnership = DEFAULT_SOURCE_JOB_OWNERSHIP
  configureSourceJobOwnership(sourceJobOwnership)
  if (ports.ipc !== undefined) {
    lastPlatform = { productId: ports.productId, register: ports.ipc.register }
    registerDataSourcesIpc()
  }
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

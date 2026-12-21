import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import type { WriteAuditDeps } from '@platform/ai/product-tools/writeAudit'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import { join } from 'node:path'

import type { IntelligenceSourcesIpcService } from '../ipc/registerIntelligenceSourcesIpc'
import { registerIntelligenceSourcesIpc } from '../ipc/registerIntelligenceSourcesIpc'
import { registerCellEnabledIpc } from '../ipc/registerCellEnabledIpc'
import { registerSyncRunIpc } from '../ipc/registerSyncRunIpc'
import type { IntelligenceTranslationIpcService } from '../ipc/registerIntelligenceTranslationIpc'
import { registerIntelligenceTranslationIpc } from '../ipc/registerIntelligenceTranslationIpc'
import { withSyncAudit } from '../audit/syncAuditRecorder'
import { createSyncAuditStoreIfAvailable, syncAuditPolicy, type SyncAuditStore } from '../audit/syncAuditStore'
import type { IntelligenceCollectionOwner } from '../schema/intelligenceSource'
import { createCellEnabledStore, type CellEnabledStore } from './cellEnabledStore'
import { createIntelligenceCredentialJsonStorage, createIntelligenceCredentialStore } from '../store/intelligenceCredentialStore'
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
import { createProfileJsonStorage, createSourceProfileStore, type SourceProfileStore } from './sourceProfileStore'
import { createSourceRequestGovernanceQueue } from './sourceRequestGovernance'
import { configureSourceServices, sourceServices } from './sourceServices'
import { registerIntelligenceDataChangedEvents } from './registerIntelligenceDataChanged'
import { intelligenceDataChangedTarget } from '../jobs/dataChangedJobMap'
import { registerDataSourceSourceJobs } from '../jobs/registerDataSourceJobs'
import {
  createDeferredSourcesService,
  createDeferredTranslationService,
  notifyCalendarEnabledChanged,
  notifyProfilesChanged,
  notifySourceEnabledChanged,
  retryItemAssessmentReader
} from './sourceRuntimeReadPorts'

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
  /** 平台统一作业运行时：同步运行记录 IPC 的只读投影来源。 */
  jobRuntime?: CapabilityRuntimePorts['jobRuntime']
  /** 平台统一读口：日历官方 feeds 从 event-watch 读口取。 */
  readPorts?: CapabilityRuntimePorts['readPorts']
  /** 平台统一分析仓：保留期作业按它取结论/判定/账本与调用记录的清理目标。 */
  analysisRepository?: CapabilityRuntimePorts['analysisRepository']
}>

export type DataSourcesSourceCredentialsPort = Readonly<{
  getByRef: (credentialRef: string) => Promise<Readonly<{ apiKey?: string }> | null | undefined>
}>

/** 进程内读口：跨资产接线从 data-sources 取的源档案/凭据/治理队列（`readPorts.get('data-sources')`）。 */
export type DataSourcesReadPorts = Readonly<{
  crossAssetProfiles: Pick<SourceProfileStore, 'getProfile' | 'resolveProfile'>
  sourceCredentials: DataSourcesSourceCredentialsPort
  requestGovernanceQueue: ReturnType<typeof createSourceRequestGovernanceQueue>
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
  /** 跨资产接线读的源档案（产品装配暂注入；缺省由能力按 dataDir 自建）。 */
  crossAssetProfiles?: DataSourcesReadPorts['crossAssetProfiles']
  /** 凭据读取（返回含 apiKey 的记录；产品装配暂注入；缺省由能力按 dataDir 自建）。 */
  sourceCredentials?: DataSourcesSourceCredentialsPort
  /** 请求治理队列（产品装配暂注入；缺省由能力按 dataDir 自建）。 */
  requestGovernanceQueue?: DataSourcesReadPorts['requestGovernanceQueue']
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

/** 平台装配可调用的生命周期（退出时关闭同步审计库）。 */
export type DataSourcesRuntimeLifecycle = Readonly<{
  start?: () => Promise<void> | void
  dispose?: () => void
}>

let configuredRuntime: DataSourcesRuntime | undefined
let configuredServicePorts: DataSourcesServicePorts = {}
let configuredReadPorts: DataSourcesReadPorts | undefined
let registeredSourcesIpc = false
let registeredTranslationIpc = false
let registeredCellEnabledIpc = false
let registeredSyncRunIpc = false
let registeredSourceJobs = false
let sourceServiceBridge: IntelligenceSourcesIpcService | undefined
let translationServiceBridge: IntelligenceTranslationIpcService | undefined
let retryItemAssessmentBridge: ((input: Readonly<{ itemId: string }>) => Promise<Readonly<Record<string, unknown>>>) | undefined
let cellEnabledStore: CellEnabledStore | undefined
let syncAuditStore: SyncAuditStore | undefined
let syncAuditDataDir: string | undefined
let lastReaders: Readonly<{ catalog: SourceRegistryReaders['catalog']; sourceItems: SourceRegistryReaders['sourceItems'] }> | undefined
let defaultReadPortStores: Readonly<{
  dataDir: string
  crossAssetProfiles: DataSourcesReadPorts['crossAssetProfiles']
  sourceCredentials: DataSourcesSourceCredentialsPort
  requestGovernanceQueue: DataSourcesReadPorts['requestGovernanceQueue']
}> | undefined
let lastDataDir: string | undefined
let lastPlatform: Readonly<{
  productId: string
  register: NonNullable<DataSourcesRuntimePorts['ipc']>['register']
}> | undefined
let lastJobRuntime: CapabilityRuntimePorts['jobRuntime'] | undefined
let lastCalendarOfficialFeeds: CalendarOfficialFeedsProjectionPort | undefined
/** 统一端口的读口与分析仓：保留期作业在运行/启动时经这两个引用晚取目标，configure 时不求值。 */
let lastCapabilityReadPorts: CapabilityRuntimePorts['readPorts'] | undefined
let lastAnalysisRepository: CapabilityRuntimePorts['analysisRepository'] | undefined

/** 保留期装配用：configure 收到的统一读口（晚取；`market-watch` / `intelligence` 读口都在其中）。 */
export function configuredDataSourcesReadPorts(): CapabilityRuntimePorts['readPorts'] | undefined {
  return lastCapabilityReadPorts
}

/** 保留期装配用：configure 收到的平台分析仓（延迟代理，运行时解析到已登记的分析仓）。 */
export function configuredDataSourcesAnalysisRepository(): CapabilityRuntimePorts['analysisRepository'] | undefined {
  return lastAnalysisRepository
}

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

/** 与产品数据目录里的同步审计库同库：只在有数据目录时懒建，坏库不挡启动。 */
function ensureSyncAuditStore(dataDir: string | undefined): SyncAuditStore | undefined {
  if (dataDir === undefined) return syncAuditStore
  if (syncAuditStore !== undefined && syncAuditDataDir === dataDir) return syncAuditStore
  if (syncAuditDataDir !== undefined && syncAuditDataDir !== dataDir) {
    syncAuditStore?.close()
    syncAuditStore = undefined
    syncAuditDataDir = undefined
  }
  if (syncAuditStore !== undefined) return syncAuditStore
  syncAuditStore = createSyncAuditStoreIfAvailable(join(dataDir, syncAuditPolicy.fileName))
  if (syncAuditStore !== undefined) syncAuditDataDir = dataDir
  return syncAuditStore
}

function closeSyncAuditStore(expected?: SyncAuditStore): void {
  if (expected !== undefined && syncAuditStore !== expected) return
  syncAuditStore?.close()
  syncAuditStore = undefined
  syncAuditDataDir = undefined
  registeredSyncRunIpc = false
}

/**
 * 同步审计还包着别处注册的写动作（如宏观日历的手动刷新）：调用方拿到它包好的寄存器再注册。
 * 审计库没建成时原样返回，不改变调用方的注册行为。
 */
export function withDataSourcesSyncAudit(register: ProductIpcRegistrar): ProductIpcRegistrar {
  const dataDir = lastDataDir
  if (dataDir === undefined) return register
  const store = ensureSyncAuditStore(dataDir)
  if (store !== undefined) return withSyncAudit(register, store)
  return withSyncAudit(register, {
    append(entry) {
      ensureSyncAuditStore(dataDir)?.append(entry)
    }
  })
}

function registerDataSourcesIpc(): void {
  if (lastPlatform === undefined) return
  const auditedRegister = withDataSourcesSyncAudit(lastPlatform.register)
  if (!registeredCellEnabledIpc && lastDataDir !== undefined) {
    cellEnabledStore ??= createCellEnabledStore(join(lastDataDir, 'intelligence-cell-enabled.json'))
    registerCellEnabledIpc(lastPlatform.productId, lastPlatform.register, cellEnabledStore)
    registeredCellEnabledIpc = true
  }
  const sourcesService = configuredServicePorts.sourcesService ?? sourceServiceBridge
  if (sourcesService !== undefined && !registeredSourcesIpc) {
    const lookup = () => lastCapabilityReadPorts
    registerIntelligenceSourcesIpc(lastPlatform.productId, auditedRegister, sourcesService, {
      onProfilesChanged: configuredServicePorts.onProfilesChanged ?? (() => notifyProfilesChanged(lookup))
    })
    registeredSourcesIpc = true
  }
  const translationService = configuredServicePorts.translationService ?? translationServiceBridge
  if (translationService !== undefined && !registeredTranslationIpc) {
    registerIntelligenceTranslationIpc(lastPlatform.productId, lastPlatform.register, {
      translationService
    })
    registeredTranslationIpc = true
  }
  if (lastJobRuntime !== undefined && !registeredSyncRunIpc) {
    const repository = lastAnalysisRepository
    const analysis = repository === undefined
      ? undefined
      : { listRuns: () => repository.listRuns?.() ?? [] }
    const audit = {
      list: (input: Parameters<SyncAuditStore['list']>[0]) => {
        const store = ensureSyncAuditStore(lastDataDir)
        return store === undefined ? [] : store.list(input)
      }
    }
    registerSyncRunIpc(lastPlatform.register, lastJobRuntime, undefined, audit, analysis, lastPlatform.productId)
    registeredSyncRunIpc = true
  }
}

function refreshDataSourcesReadPorts(): void {
  if (
    configuredServicePorts.crossAssetProfiles !== undefined
    && configuredServicePorts.sourceCredentials !== undefined
    && configuredServicePorts.requestGovernanceQueue !== undefined
  ) {
    configuredReadPorts = Object.freeze({
      crossAssetProfiles: configuredServicePorts.crossAssetProfiles,
      sourceCredentials: configuredServicePorts.sourceCredentials,
      requestGovernanceQueue: configuredServicePorts.requestGovernanceQueue
    })
    return
  }
  if (lastDataDir !== undefined && lastReaders !== undefined && defaultReadPortStores?.dataDir !== lastDataDir) {
    defaultReadPortStores?.requestGovernanceQueue.close()
    defaultReadPortStores = Object.freeze({
      dataDir: lastDataDir,
      crossAssetProfiles: createSourceProfileStore(
        createProfileJsonStorage(join(lastDataDir, 'intelligence-source-profiles.json')),
        lastReaders.catalog,
        lastReaders.sourceItems
      ),
      sourceCredentials: createIntelligenceCredentialStore(
        createIntelligenceCredentialJsonStorage(join(lastDataDir, 'intelligence-credentials.json'))
      ),
      requestGovernanceQueue: createSourceRequestGovernanceQueue({ now: () => Date.now() })
    })
  }
  const crossAssetProfiles = configuredServicePorts.crossAssetProfiles ?? defaultReadPortStores?.crossAssetProfiles
  const sourceCredentials = configuredServicePorts.sourceCredentials ?? defaultReadPortStores?.sourceCredentials
  const requestGovernanceQueue = configuredServicePorts.requestGovernanceQueue ?? defaultReadPortStores?.requestGovernanceQueue
  configuredReadPorts = crossAssetProfiles === undefined || sourceCredentials === undefined || requestGovernanceQueue === undefined
    ? undefined
    : Object.freeze({ crossAssetProfiles, sourceCredentials, requestGovernanceQueue })
}

/** 供子鼠/market-watch 经 `ports.readPorts.get('data-sources')` 读取的统一读口（属性取实时值）。 */
export const dataSourcesReadPorts: DataSourcesReadPorts = Object.freeze({
  get crossAssetProfiles() {
    const shared = lastCapabilityReadPorts?.get<{ sourceProfileStore?: Pick<SourceProfileStore, 'getProfile' | 'resolveProfile'> }>('intelligence')?.sourceProfileStore
    if (configuredServicePorts.crossAssetProfiles === undefined && shared !== undefined) return shared
    if (configuredReadPorts === undefined) throw new Error('data-sources: read-ports-not-configured')
    return configuredReadPorts.crossAssetProfiles
  },
  get sourceCredentials() {
    if (configuredReadPorts === undefined) throw new Error('data-sources: read-ports-not-configured')
    return configuredReadPorts.sourceCredentials
  },
  get requestGovernanceQueue() {
    if (configuredReadPorts === undefined) throw new Error('data-sources: read-ports-not-configured')
    return configuredReadPorts.requestGovernanceQueue
  }
})

function syncDataSourcesToolPorts(): void {
  setDataSourcesToolPorts({
    ...((configuredServicePorts.sourcesService ?? sourceServiceBridge) === undefined
      ? {}
      : { sourcesService: configuredServicePorts.sourcesService ?? sourceServiceBridge }),
    ...((configuredServicePorts.translationService ?? translationServiceBridge) === undefined
      ? {}
      : { translationService: configuredServicePorts.translationService ?? translationServiceBridge }),
    ...((configuredServicePorts.retryItemAssessment ?? retryItemAssessmentBridge) === undefined
      ? {}
      : { retryItemAssessment: configuredServicePorts.retryItemAssessment ?? retryItemAssessmentBridge }),
    ...(configuredServicePorts.audit === undefined ? {} : { audit: configuredServicePorts.audit }),
    ...(lastDataDir === undefined ? {} : { dataDir: lastDataDir })
  })
}

/** 产品侧过渡绑定：源/翻译服务、判读重试、写审计与写档对账回调。 */
export function configureDataSourcesServicePorts(ports: DataSourcesServicePorts | undefined): void {
  configuredServicePorts = ports ?? {}
  syncDataSourcesToolPorts()
  registerDataSourcesIpc()
  refreshDataSourcesReadPorts()
}

function registerSourceJobs(ports: DataSourcesRuntimePorts): void {
  if (registeredSourceJobs || ports.jobRuntime === undefined || ports.dataDir === undefined) return
  registerDataSourceSourceJobs({
    productId: ports.productId,
    dataDir: ports.dataDir,
    archiveBaseDir: join(ports.dataDir, 'intelligence-archive'),
    jobRuntime: ports.jobRuntime,
    lookup: () => lastCapabilityReadPorts
  })
  registeredSourceJobs = true
}

/** 平台自动装配按统一 `CapabilityRuntimePorts` 调用；传 `undefined` 只供用例清理。 */
export function configureDataSourcesRuntime(ports: CapabilityRuntimePorts | undefined): DataSourcesRuntimeLifecycle | void
/** 过渡：产品旧装配只传用到的统一端口字段（productId / dataDir / ipc.register / readPorts）。 */
export function configureDataSourcesRuntime(ports: DataSourcesRuntimePorts | undefined): DataSourcesRuntimeLifecycle | void
export function configureDataSourcesRuntime(ports: DataSourcesRuntimePorts | undefined): DataSourcesRuntimeLifecycle | void {
  if (ports === undefined) {
    configuredRuntime = undefined
    configuredServicePorts = {}
    configuredReadPorts = undefined
    registeredSourcesIpc = false
    registeredTranslationIpc = false
    registeredCellEnabledIpc = false
    registeredSourceJobs = false
    sourceServiceBridge = undefined
    translationServiceBridge = undefined
    retryItemAssessmentBridge = undefined
    cellEnabledStore = undefined
    closeSyncAuditStore()
    lastReaders = undefined
    defaultReadPortStores?.requestGovernanceQueue.close()
    defaultReadPortStores = undefined
    lastDataDir = undefined
    lastPlatform = undefined
    lastJobRuntime = undefined
    lastCalendarOfficialFeeds = undefined
    lastCapabilityReadPorts = undefined
    lastAnalysisRepository = undefined
    setDataSourcesToolPorts(undefined)
    return
  }
  if (ports.dataDir !== undefined) lastDataDir = ports.dataDir
  if (ports.jobRuntime !== undefined) lastJobRuntime = ports.jobRuntime
  if (ports.readPorts !== undefined) lastCapabilityReadPorts = ports.readPorts
  if (ports.analysisRepository !== undefined) lastAnalysisRepository = ports.analysisRepository
  if (ports.readPorts !== undefined) {
    const lookup = () => lastCapabilityReadPorts
    sourceServiceBridge = createDeferredSourcesService(lookup, {
      onSourceEnabledChanged: (sourceId) => notifySourceEnabledChanged(lookup, sourceId),
      onCalendarEnabledChanged: () => notifyCalendarEnabledChanged(lookup)
    })
    translationServiceBridge = createDeferredTranslationService(lookup)
    retryItemAssessmentBridge = retryItemAssessmentReader(lookup)
  }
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
  lastReaders = { catalog: readers.catalog, sourceItems: readers.sourceItems }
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
  refreshDataSourcesReadPorts()
  ensureSyncAuditStore(ports.dataDir)
  if (ports.ipc !== undefined) {
    lastPlatform = { productId: ports.productId, register: ports.ipc.register }
    registerDataSourcesIpc()
  }
  registerSourceJobs(ports)
  // 采集写了库 → intelligence.dataChanged 的运行终态发射器：能力自己挂到平台扇出上（幂等）。
  registerIntelligenceDataChangedEvents(ports.productId, { resolveTarget: intelligenceDataChangedTarget })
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
  const store = syncAuditStore
  return { dispose: () => closeSyncAuditStore(store) }
}

export function dataSourcesRuntime(): DataSourcesRuntime {
  if (configuredRuntime === undefined) throw new Error('data-sources: runtime-not-configured')
  return configuredRuntime
}

export function dataSourcesRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined
}

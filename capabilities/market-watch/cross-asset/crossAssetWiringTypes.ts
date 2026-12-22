import type { DatabaseSync } from 'node:sqlite'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import { createPlatformWebSocketFactory } from '@platform/network/platformWebSocket'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { createBinanceCrossAssetClient } from '@capabilities/market-watch'
import { createCrossAssetIndexRuntime } from '@capabilities/market-watch'
import { createCrossAssetSnapshotQuery } from '@capabilities/market-watch/browser'
import { createCrossAssetStore } from '@capabilities/market-watch'
import { startMarketStateWeeklyRegime, type MacroMarketRuntime, type SharpMoveLeg } from '@capabilities/market-watch'
import { notifySourceRefusal } from '@capabilities/market-watch'
import type { SourceProfileStore } from '@capabilities/data-sources'

/**
 * 跨资产装配用的产品端口（结构类型）：产品侧 `IntelligenceModule` / `ProductBootstrapDependencies`
 * 满足这些字段即可，能力包不 import 产品。
 */
export type CrossAssetWiringDeps = Readonly<{
  jobRuntime: Parameters<typeof startMarketStateWeeklyRegime>[0]['jobRuntime']
  platformFetch?: Parameters<typeof createBinanceCrossAssetClient>[0]['platformFetch']
  getNetworkSettings?: Parameters<typeof createPlatformWebSocketFactory>[0]['getNetworkSettings']
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>

export type CrossAssetWiringModule = Readonly<{
  macroMarket: Pick<MacroMarketRuntime, 'store'>
  submitNotification?: NonNullable<Parameters<typeof notifySourceRefusal>[0]>
  publicQueryService: Readonly<{
    setCrossAssetQuery: (input: any) => unknown
    addModuleSignalProducer: (producer: any) => unknown
  }>
  marketAnalysisRuntime: Readonly<{
    database: DatabaseSync
    repository: Parameters<typeof startMarketStateWeeklyRegime>[0]['repository'] &
      Readonly<{ latestQueuedReadingScenarioIndex: (triggerKeys: readonly string[]) => number | undefined }>
    requestGroupCorrection: ReturnType<Parameters<typeof startMarketStateWeeklyRegime>[0]['requestGroupCorrection']>
    setCrossAssetQuery: (query: any) => unknown
  }>
}>

/** data-sources 读口提供的跨资产装配端口（只经 `readPorts.get('data-sources')` 取）。 */
export type CrossAssetDataSourceReadPort = Readonly<{
  crossAssetProfiles?: Pick<SourceProfileStore, 'getProfile' | 'resolveProfile'>
  requestGovernanceQueue?: Parameters<typeof createBinanceCrossAssetClient>[0]['requestGovernanceQueue']
  sourceCredentials?: Readonly<{ getByRef: Parameters<typeof createCrossAssetIndexRuntime>[0]['getCredential'] }>
}>

/** intelligence 读口提供的来源健康（`getSourceHealth`）；只取本能力需要的两个时间戳。 */
export type IntelligenceSourceHealthReadPort = Readonly<{
  getSourceHealth?: (input: Readonly<{ asOf: string }>) => Promise<unknown>
}>

export type SourceHealthReading = Readonly<{ lastSuccessAt?: string; lastFailureAt?: string }>

export type CrossAssetWiringLegacyServices = CrossAssetWiringModule & Readonly<{
  crossAssetProfiles: Pick<SourceProfileStore, 'getProfile' | 'resolveProfile'>
  requestGovernanceQueue: Parameters<typeof createBinanceCrossAssetClient>[0]['requestGovernanceQueue']
  sourceCredentials: Readonly<{ getByRef: Parameters<typeof createCrossAssetIndexRuntime>[0]['getCredential'] }>
}>

/**
 * crossAsset 装配对统一端口的收口（§4.1.20.6）。
 *
 * 平台字段与跨能力读口全部从 `CapabilityRuntimePorts` 取（跨能力只经 `readPorts.get(...)`）；
 * 不再接受产品 `IntelligenceModule` 或 `services` 形注入。
 */
export type CrossAssetCapabilityPorts = Readonly<{
  productId: CapabilityRuntimePorts['productId']
  dataDir: CapabilityRuntimePorts['dataDir']
  now: CapabilityRuntimePorts['now']
  newId?: CapabilityRuntimePorts['newId']
  jobRuntime: CapabilityRuntimePorts['jobRuntime']
  platformFetch: CapabilityRuntimePorts['platformFetch']
  getNetworkSettings?: CapabilityRuntimePorts['getNetworkSettings']
  createPlatformWebSocket?: CapabilityRuntimePorts['createPlatformWebSocket']
  log?: CapabilityRuntimePorts['log']
  getTimeZone?: CapabilityRuntimePorts['getTimeZone']
  ipc: Pick<CapabilityRuntimePorts['ipc'], 'register'>
  notifications: Pick<CapabilityRuntimePorts['notifications'], 'submit'>
  readPorts: CapabilityRuntimePorts['readPorts']
  analysisRepository: CapabilityRuntimePorts['analysisRepository']
  analysisCommands?: CapabilityRuntimePorts['analysisCommands']
  openAgentChangeLog?: CapabilityRuntimePorts['openAgentChangeLog']
  registerDisposer?: CapabilityRuntimePorts['registerDisposer']
}>

export type BriefingReadPort = Readonly<{
  installBriefBackfill?: (
    store: NonNullable<ReturnType<typeof createCrossAssetStore>>,
    client: ReturnType<typeof createBinanceCrossAssetClient>
  ) => unknown
}>

export type CrossAssetQueryInput = Parameters<ReturnType<typeof createCrossAssetSnapshotQuery>['query']>[0]

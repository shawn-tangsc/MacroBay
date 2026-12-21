import type { JobRuntime } from '@platform/jobs'
import type { ManagedWorkerRuntime } from '@platform/jobs/runtime/workerRuntime'
import type { EventBusRuntime } from '@platform/message-bus/contracts/eventBusContracts'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import type {
  NotificationSubmitOutcome,
  NotificationSubmitRequest
} from '@platform/notifications/contracts/notificationSubmitContracts'
import type { NetworkSettings } from '@platform/settings/schema/appSettings'
import type { PlatformWebSocketConstructor } from '@platform/network/platformWebSocket'
import type { ProviderState } from '@platform/ai/providers/modelProviderTypes'
import type { SecretVault } from '@platform/secrets/secretVaultTypes'
import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { AnalysisOrchestratorRepository } from '@platform/ai/analysis-run/run/orchestratorRepository'
import type { ProductCacheRegistrar } from '@platform/storage/cache-governance/productCacheRegistrar'
import type { ProductServiceDisposerRegistrar } from '@platform/product-registry/productServiceDisposerRegistry'
import type { WorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'

export type CapabilityReadPortLookup = Readonly<{
  get<T = unknown>(capabilityId: string): T | undefined
}>

/**
 * 平台给所有能力的统一端口对象（设计 §4.1.20.6 ①）。
 *
 * 能力 manifest 的 `runtime.configure` 指向的公开入口接收这个对象（可按自己用到的字段收窄）；
 * 平台装配器只在 configure 完全部能力、登记完读口后传给能力，能力不得写死产品 id。
 */
export type CapabilityRuntimePorts = Readonly<{
  /** product.manifest.id，由平台按当前产品注入。 */
  productId: string
  /** 平台按 productId 解析的产品数据目录。 */
  dataDir: string
  now: () => string
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void
  jobRuntime: JobRuntime
  workerRuntime: ManagedWorkerRuntime
  eventBusRuntime: EventBusRuntime
  ipc: Readonly<{ register: ProductIpcRegistrar; emit: (channel: string, payload: unknown) => void }>
  notifications: Readonly<{
    submit: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
    redeliverPush: (input: never) => Promise<never>
    clearAlarmByIdentity: (input: never) => void
  }>
  platformFetch: typeof fetch
  getNetworkSettings: () => Promise<NetworkSettings>
  createPlatformWebSocket: () => PlatformWebSocketConstructor
  getAppLanguage: () => Promise<'zh-CN' | 'en-US'>
  getTimeZone: () => string
  getProviderState: () => Promise<ProviderState>
  secretVault?: SecretVault
  webSearch?: unknown
  readPlatformPage?: (url: string, opts?: unknown) => Promise<unknown>
  capturePoster?: (input: unknown) => Promise<unknown>
  structuredModelInvocation: StructuredModelInvocationService
  /** 平台 AI 分析仓（运行/快照/结论/预测/IO 的读写口）。 */
  analysisRepository: AnalysisOrchestratorRepository
  /** 平台工作记录存储（殿写点/工作记录的唯一写入口与读口）。 */
  workLog: WorkLogStoreCore
  onSettingsCommitted?: (listener: (change: Readonly<{ changedKeys: readonly string[] }>) => void) => () => void
  registerCache?: ProductCacheRegistrar
  registerDisposer?: ProductServiceDisposerRegistrar
  /** 进程内能力读口（晚期绑定：所有能力 configure 完成后才完全可用）。 */
  readPorts: CapabilityReadPortLookup
}>

export type CapabilityRuntimePortPlatform = Omit<CapabilityRuntimePorts, 'readPorts'>

/** 最小构造 helper：把平台端口与读口查找装成统一对象（冻结，避免能力误改）。 */
export function createCapabilityRuntimePorts(
  platform: CapabilityRuntimePortPlatform,
  readPorts: CapabilityReadPortLookup
): CapabilityRuntimePorts {
  return Object.freeze({ ...platform, readPorts })
}

export function createCapabilityReadPortLookup(
  entries: readonly Readonly<{ capabilityId: string; readPorts: unknown }>[]
): CapabilityReadPortLookup {
  const map = new Map(entries.map(entry => [entry.capabilityId, entry.readPorts]))
  return Object.freeze({
    get: <T = unknown>(capabilityId: string): T | undefined => map.get(capabilityId) as T | undefined
  })
}

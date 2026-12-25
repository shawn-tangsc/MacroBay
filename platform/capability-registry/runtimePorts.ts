import type { JobRuntime } from '@platform/jobs'
import type { ManagedWorkerRuntime } from '@platform/jobs/runtime/workerRuntime'
import type { EventBusRuntime } from '@platform/message-bus/contracts/eventBusContracts'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import type {
  NotificationSubmitOutcome,
  NotificationSubmitRequest
} from '@platform/notifications/contracts/notificationSubmitContracts'
import type { PushChannelsResolution } from '@platform/notifications/delivery/pushChannelResolution'
import type { NetworkSettings } from '@platform/settings/schema/appSettings'
import type { EgressIpResult } from '@platform/network/egressIp'
import type { PlatformWebSocketConstructor } from '@platform/network/platformWebSocket'
import type { ProviderState } from '@platform/ai/providers/modelProviderTypes'
import type { SecretVault } from '@platform/secrets/secretVaultTypes'
import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import type { AnalysisOrchestratorRepository } from '@platform/ai/analysis-run/run/orchestratorRepository'
import type { ProductCacheRegistrar } from '@platform/storage/cache-governance/productCacheRegistrar'
import type { ProductServiceDisposerRegistrar } from '@platform/product-registry/productServiceDisposerRegistry'
import type { WorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import type { WebEvidenceLookup } from '@platform/ai/analysis-run/evidence/webEvidence'
import type { WebSearchResponse, WebSearchSearchKeywordsRequest } from '@platform/ai/web-search'
import type { AgentChangeLog } from '@platform/ai/product-tools/agentChangeLog'
import type { AskOtherResult } from '@platform/ai/agent/capabilities/askBot'

export type CapabilityReadPortLookup = Readonly<{
  get<T = unknown>(capabilityId: string): T | undefined
}>

/** 平台搜索口（宿主 `webSearchService` 的只读面）：只留能力实际用到的两格。 */
export type CapabilityWebSearchPort = Readonly<{
  searchWeb?: (request: WebSearchSearchKeywordsRequest) => Promise<Pick<WebSearchResponse, 'results'>>
  isWebSearchProviderReady?: () => Promise<boolean>
  /** 平台已注入的「喊另一只角色」端口（产品 Agent 能力面）；缺省＝未接线。 */
  askOtherBot?: (goal: { botName: string; goal: string }) => Promise<AskOtherResult>
}>

/** 冻结前联网取证口（平台按搜索口构造；不注入＝不做这一步，不假成功）。 */
export type CapabilityWebEvidencePort = Readonly<{
  lookup: WebEvidenceLookup
  now: () => string
  timeoutMs?: number
}>

/**
 * 平台 AR「按组重新生成」命令的形状（读者重新生成 / 模块信号入队 / 定时盘口共用入口）。
 * 机制在 `platform/ai/analysis-run/run/requestInitialMarketAnalysis`，产品身份由平台装配注入。
 */
export type CapabilityRequestGroupCorrection = (
  eventGroupId: string,
  triggerKey?: string,
  moduleId?: string,
  retryOfRunId?: string
) => Promise<{ eventGroupId: string; queued: true; preparing?: true }>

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
  /** 平台生成全局唯一的不透明 id（随机 UUID）；能力要前缀时自己拼，不写死产品 id。 */
  newId: () => string
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void
  jobRuntime: JobRuntime
  workerRuntime: ManagedWorkerRuntime
  eventBusRuntime: EventBusRuntime
  ipc: Readonly<{ register: ProductIpcRegistrar; emit: (channel: string, payload: unknown) => void }>
  notifications: Readonly<{
    submit: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
    redeliverPush: (input: never) => Promise<never>
    clearAlarmByIdentity: (input: never) => void
    /** 推送目标唯一派生（`resolvePushChannels`）的读口：平台运行时按当前通道状态现算。 */
    resolvePushChannels: () => Promise<PushChannelsResolution>
  }>
  platformFetch: typeof fetch
  /**
   * 出口 IP 探测（设计 §3.6）：平台装配注入走代理诊断的实现；
   * 缺省时能力用 `detectEgressIp({ fetch: platformFetch })` 兜底。
   */
  probeEgressIp?: (timeoutMs?: number) => Promise<EgressIpResult>
  getNetworkSettings: () => Promise<NetworkSettings>
  createPlatformWebSocket: () => PlatformWebSocketConstructor
  getAppLanguage: () => Promise<'zh-CN' | 'en-US'>
  getTimeZone: () => string
  getProviderState: () => Promise<ProviderState>
  secretVault?: SecretVault
  webSearch?: CapabilityWebSearchPort
  /** 冻结前联网取证；平台用 `webSearch.searchWeb` 构造适配，缺省＝未接取证。 */
  webEvidence?: CapabilityWebEvidencePort
  readPlatformPage?: (url: string, opts?: unknown) => Promise<unknown>
  capturePoster?: (input: unknown) => Promise<unknown>
  structuredModelInvocation: StructuredModelInvocationService
  /** 平台 AI 分析仓（运行/快照/结论/预测/IO 的读写口）。 */
  analysisRepository: AnalysisOrchestratorRepository
  /**
   * 平台 AR 命令口（按组重新生成）：由平台装配用平台 `analysis-run` 接线构造，不在能力里自建。
   * 缺省＝该装配尚未接分析命令。
   */
  analysisCommands?: Readonly<{ requestGroupCorrection: CapabilityRequestGroupCorrection }>
  /** 平台工作记录存储（殿写点/工作记录的唯一写入口与读口）。 */
  workLog: WorkLogStoreCore
  /**
   * 产品写工具的审计库（平台 `agentChangeLog` 实现）：能力自建写工具时从 `dataDir` 按表名打开，
   * 不再由产品 `handlerRegistry` 注入 `openChangeLog`。
   */
  openAgentChangeLog?: (input: Readonly<{ tableName: string; fileName?: string }>) => AgentChangeLog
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

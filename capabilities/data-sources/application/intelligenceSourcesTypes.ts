import type { JobRuntime, ManagedWorkerRuntime } from '@platform/jobs'

import type { CredentialProbeOutcome } from '../contracts/credentialProbe'
import type { IntelligenceSourceConfig } from '../schema/intelligenceSource'
import type { IntelligenceCredentialStore } from '../store/intelligenceCredentialStore'
import type { CredentialedProviderProbe } from './credentialedProviderProbes'
import type { IntelligenceReplayService } from './intelligenceReplayService'
import type { IntelligencePipelineHealth } from './pipelineHealth'
import type { SourceConnectionProbeDeps, SourceConnectionTestResult } from './sourceConnectivity'
import type { SourceProfileStore } from './sourceProfileStore'
import type { MarketCalendarWriteFailureView } from './sourceViewTypes'

export type { CredentialedProviderProbe }

export type SourceWriteFailureViewLike = Readonly<{
  failures: Readonly<Record<string, MarketCalendarWriteFailureView>>
  neverWritten: Readonly<Record<string, true>>
  unreadable: Readonly<Record<string, true>>
}>

export type IntelligenceSourcesPipelinePort = Readonly<{
  getHealth: (sourceId: string) => IntelligencePipelineHealth | undefined
  reportConnectivityProbe: (sourceId: string, input: Readonly<{ ok: boolean; message: string }>) => void
}>

export type IntelligenceSourcesServiceDeps = Readonly<{
  /** 作业/worker 归属的产品 id；由产品装配注入，能力不写产品 id 字面量。 */
  productId: string
  profileStore: SourceProfileStore
  pipeline: IntelligenceSourcesPipelinePort
  jobRuntime: JobRuntime
  workerRuntime?: ManagedWorkerRuntime
  replayService?: IntelligenceReplayService
  capitalConditions?: {
    probe: () => Promise<Readonly<{ ok: boolean }>>
    getHealth: (enabled: boolean) => Promise<Readonly<{ runtimeStatus: 'healthy' | 'degraded' | 'paused'; lastSuccessAt?: string; consecutiveFailures: number }>>
  }
  credentialStore?: IntelligenceCredentialStore
  onCalendarEnabledChanged?: () => void | Promise<void>
  /** Every switch, including the product-owned ones that arm their own job. */
  onSourceEnabledChanged?: (sourceId: string) => void | Promise<void>
  validateCredential?: (input: { sourceId: string; apiKey: string }) => Promise<Readonly<{ ok: boolean; message: string }>>
  /**
   * 标准表**写库失败**的四态（写入层读口，用户 2026-11-19）。装配层注入懒读闭包：
   * 端口没绑定时不出现任何写失败字段（不是「没失败」）；读取抛错时由读口自己降级成「读不到」。
   */
  readStandardWriteFailures?: () => SourceWriteFailureViewLike | undefined
  /** 连接探测的产品装配（适配器/目录/宏观源端口由产品注入）。 */
  probeConnection: (config: IntelligenceSourceConfig, deps?: SourceConnectionProbeDeps) => Promise<SourceConnectionTestResult>
  /** 带凭据供应商的探测表（提供方各能力实现，由产品装配注入）。 */
  credentialedProviderProbes: ReadonlyMap<string, CredentialedProviderProbe>
  /** 产品自有作业的排期同步（能力公开入口由产品装配注入）。 */
  syncSourceOwnedSchedules: (input: Readonly<{ jobRuntime: JobRuntime; sourceId: string; enabled: boolean }>) => void
  /** 特定源项的自定义连接探针（如产品自有作业的采集器探针）；未提供走通用探测。 */
  sourceConnectionProbes?: ReadonlyMap<string, () => Promise<Readonly<{ ok: boolean }>>>
  /** 这个源项有没有采集适配器（适配器注册表归产品/能力装配注入）。 */
  hasAdapter: (sourceId: string) => boolean
  /** 产品装配的源作业归属投影（产品自有作业 id 由产品注入）。 */
  projectJobRegistration: (
    sources: readonly Readonly<{ sourceId: string; kind: string; collection: string; collectionOwner?: string }>[],
    scheduled: ReadonlySet<string>
  ) => Readonly<Record<string, boolean>>
}>

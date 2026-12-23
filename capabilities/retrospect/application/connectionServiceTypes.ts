/**
 * 午马连接服务的依赖端口与服务契约（技术设计 §9.1 / §9.2）。
 */
import type { SecretVault } from '@platform/secrets/secretVaultTypes'
import type { PlatformWebSocketConstructor } from '@platform/network/platformWebSocket'

import type { ExchangeCatalogEntry, ExchangeCatalogViewEntry } from '../contracts/exchangeCatalog'
import type {
  ClearCredentialsInput,
  ConnectionTestView,
  RetrospectStateView,
  RevealCredentialInput,
  SaveConnectionInput,
  ServiceResult,
  SetConnectionEnabledInput,
  SetCredentialsInput,
  SetSyncPolicyInput,
  SetTradeSyncEnabledInput,
  TestConnectionInput
} from '../contracts/connectionState'
import type { EgressIpResult } from '../contracts/egressIp'
import type { TradeDetailView, TradeListInput, TradeListView } from '../contracts/tradeRead'
import type { PortfolioSnapshotView } from '../contracts/portfolioSnapshot'
import type { PortfolioService, PortfolioServiceDeps } from './portfolioService'
import type { TradeService, TradeServiceDeps, TradeSyncOutcome } from './tradeService'
import type { ConnectionHealthRecord } from './healthStore'

/** 健康状态唯一串行写口：两条连接可并行取数，但 health.json 的读改写只走这一条队列。 */
export type HealthWriter = (
  connectionId: string,
  mutate: (previous: ConnectionHealthRecord | undefined) => ConnectionHealthRecord
) => Promise<void>

export type RetrospectServiceDeps = Readonly<{
  dataDir: string
  secretVault?: SecretVault
  /** 平台注入的 `platformFetch`（或测试夹具）；能力不直连网络。 */
  fetch: typeof fetch
  now?: () => string
  catalog?: readonly ExchangeCatalogEntry[]
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void
  /** 可选的出口 IP 探测端口（桌面装配注入）；未注入时用平台同一 helper + `fetch` 兜底。 */
  probeEgressIp?: (timeoutMs?: number) => Promise<EgressIpResult>
  /** 主进程装配注入的持仓服务工厂（SQLite 存储只在主进程加载；非运行时构造不提供）。 */
  portfolioServiceFactory?: (deps: PortfolioServiceDeps) => PortfolioService
  /** 主进程装配注入的交易同步服务工厂（SQLite 账本只在主进程加载）。 */
  tradeServiceFactory?: (deps: TradeServiceDeps) => TradeService
  /** 平台 WebSocket 工厂（只在主进程装配注入；能力内不裸连）。 */
  createPlatformWebSocket?: () => PlatformWebSocketConstructor
}>

export type RetrospectService = Readonly<{
  getState: () => Promise<RetrospectStateView>
  getExchangeCatalog: () => Promise<readonly ExchangeCatalogViewEntry[]>
  /** 出口 IP 诊断读：只读、无参、不落盘/不写日志、不阻塞写队列；失败返回 unavailable。 */
  getEgressIp: () => Promise<EgressIpResult>
  /** 持仓读口：按连接或不带（全部）+ 按币种汇总标来源；不落盘、不写日志。 */
  getPortfolioSnapshot: (input?: Readonly<{ connectionId?: string }>) => Promise<PortfolioSnapshotView>
  listTrades: (input?: TradeListInput) => Promise<TradeListView>
  getTradeDetail: (tradeId: string) => Promise<TradeDetailView>
  /** 任务/同步用：按模式执行单连接交易同步（不暴露为 IPC 读口）。 */
  syncTrades?: (connectionId: string, mode: 'backfill' | 'resync' | 'incremental') => Promise<TradeSyncOutcome>
  /** 保留期清理：只删超期 sync_runs；无 SQLite 装配返回 0。 */
  pruneSyncRuns?: () => Promise<number>
  /** 按当前配置建立/拆除实时用户数据流（仅 realtime、仅平台 WebSocket）。 */
  reconcileStreams?: () => Promise<void>
  disposeStreams?: () => void
  saveConnection: (input: SaveConnectionInput) => Promise<ServiceResult<RetrospectStateView>>
  setCredentials: (input: SetCredentialsInput) => Promise<ServiceResult<RetrospectStateView>>
  revealCredential: (input: RevealCredentialInput) => Promise<ServiceResult<Readonly<{ value: string }>>>
  testConnection: (input: TestConnectionInput) => Promise<ServiceResult<ConnectionTestView>>
  setConnectionEnabled: (input: SetConnectionEnabledInput) => Promise<ServiceResult<RetrospectStateView>>
  setSyncPolicy: (input: SetSyncPolicyInput) => Promise<ServiceResult<RetrospectStateView>>
  setTradeSyncEnabled: (input: SetTradeSyncEnabledInput) => Promise<ServiceResult<RetrospectStateView>>
  refreshSnapshot: (input: Readonly<{ connectionId: string }>) => Promise<ServiceResult<RetrospectStateView>>
  resyncTrades: (input: Readonly<{ connectionId: string }>) => Promise<ServiceResult<RetrospectStateView>>
  clearCredentials: (input: ClearCredentialsInput) => Promise<ServiceResult<RetrospectStateView>>
}>

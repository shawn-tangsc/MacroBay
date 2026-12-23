/**
 * 配置面与连接命令的可序列化状态契约（技术设计 §3.2 / §4.1）。
 *
 * 状态字段一律闭集枚举；原因码按码查表出句子，码不上屏；密钥只给是否已填与掩码预览。
 */
import type { LocalizedText } from '@platform/product-manifest'
import type { InstrumentMarketKind } from './exchangeDefinition'
import type {
  ConnectionFailureCode,
  ConnectionStatus,
  PermissionItemStatus,
  ReasonCode,
  StreamStatus,
  SyncPolicy
} from './states'
import type { ConnectionFailureCode as FailureCode } from './states'

export type CredentialFieldView = Readonly<{
  id: string
  kind: 'text' | 'secret'
  required: boolean
  label: LocalizedText
  filled: boolean
  /** 只给固定掩码，绝不返回明文或明文片段。 */
  preview: string | null
}>

export type PermissionCheckView = Readonly<{
  id: string
  title: LocalizedText
  status: PermissionItemStatus
  checkedAt: string | null
}>

export type ConnectionErrorView = Readonly<{ code: ReasonCode; at: string }>

/** 实时用户数据流状态（读口只读；旧 health 缺字段按 disabled 读）。 */
export type StreamStatusView = Readonly<{
  accountScope: string
  marketKind: InstrumentMarketKind
  status: StreamStatus
  lastChangedAt: string | null
  lastErrorCode: string | null
}>

export type ExchangeSlotView = Readonly<{
  exchangeId: string
  displayName: LocalizedText
  connectionId: string | null
  status: ConnectionStatus
  enabled: boolean
  hasCredentials: boolean
  credentialFields: readonly CredentialFieldView[]
  permissions: readonly PermissionCheckView[]
  failureCode: ConnectionFailureCode | null
  writeFlags: readonly string[]
  syncPolicy: SyncPolicy | null
  effectivePolicy: SyncPolicy
  tradeSyncEnabled: boolean
  lastTestAt: string | null
  lastSuccessAt: string | null
  lastError: ConnectionErrorView | null
  lastSnapshotAt: string | null
  lastResyncAt: string | null
  /** 最近一次交易同步成功时刻（不限模式；旧 health 缺字段为 null）。 */
  lastTradeSyncAt: string | null
  /** 交易回补队列是否已全部完成（旧 health 缺字段/未知为 null）。 */
  tradeSyncComplete: boolean | null
  streams: readonly StreamStatusView[]
}>

export type RetrospectStateView = Readonly<{
  syncDefaults: Readonly<{ policy: SyncPolicy }>
  slots: readonly ExchangeSlotView[]
  readAt: string
}>

/** 命令错误码：沿用已定原因码 + 三个命令域固定码（不上屏）。 */
export const COMMAND_ONLY_ERROR_CODES = [
  'connection-not-found', 'not-ready', 'invalid-sync-policy'
] as const
export type CommandOnlyErrorCode = (typeof COMMAND_ONLY_ERROR_CODES)[number]
export type RetrospectCommandErrorCode =
  | ReasonCode
  | FailureCode
  | CommandOnlyErrorCode

export type ServiceResult<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; errorCode: RetrospectCommandErrorCode; missingFields?: readonly string[] }>

export type ConnectionTestView = Readonly<{
  connectionId: string
  exchangeId: string
  passed: boolean
  failureCode: ConnectionFailureCode | null
  permissions: readonly PermissionCheckView[]
  writeFlags: readonly string[]
  checkedAt: string
  /** 凭证语法齐全且完成了测试：通过，或凭证可用但只读权限不足（部分通过可保存但不得启用）。 */
  canSave: boolean
  /** true = 用的是已保存凭据并已写入 health；false = 本次是表单草稿，保存凭据时才落。 */
  persisted: boolean
}>

export type SaveConnectionInput = Readonly<{ exchangeId: string; displayName?: string }>
export type SetCredentialsInput = Readonly<{ connectionId: string; fields: Readonly<Record<string, string>> }>
export type RevealCredentialInput = Readonly<{ connectionId: string; fieldId: string }>
export type TestConnectionInput = Readonly<{
  connectionId?: string
  exchangeId?: string
  fields?: Readonly<Record<string, string>>
}>
export type SetConnectionEnabledInput = Readonly<{ connectionId: string; enabled: boolean }>
export type SetSyncPolicyInput = Readonly<{ connectionId?: string; policy: SyncPolicy | null }>
export type SetTradeSyncEnabledInput = Readonly<{ connectionId: string; enabled: boolean }>
export type ClearCredentialsInput = Readonly<{ connectionId: string }>

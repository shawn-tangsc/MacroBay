/**
 * 交易所只读适配器契约（技术设计 §3.4）。
 *
 * 端点全部来自定义表（读者不能填 URL）；`kind` 是闭集，只允许读类端点；
 * `method` 除 `session-key`（listenKey 只读会话管理）外一律 `GET`。
 * 两所名字、端点和解析器只住在 `sources/exchanges/`，通用代码不写死交易所或市场常量。
 */
import type { LocalizedText } from '@platform/product-manifest'
import type {
  AccountSnapshotAccount,
  DerivativePosition,
  SpotBalance
} from './portfolioSnapshot'
import type { ConnectionFailureCode, ReasonCode } from './states'

export const READ_ONLY_ENDPOINT_KINDS = [
  'account-balance', 'positions', 'fills', 'orders', 'income',
  'instruments', 'permission-probe', 'session-key'
] as const
export type ReadOnlyEndpointKind = (typeof READ_ONLY_ENDPOINT_KINDS)[number]

export type ReadOnlyEndpoint = Readonly<{
  id: string
  kind: ReadOnlyEndpointKind
  method: 'GET' | 'POST'
  /** 定义表里的固定源站（https）。 */
  origin: string
  path: string
  /** 固定查询参数（交易所口径常量，不由读者输入）。 */
  query?: Readonly<Record<string, string>>
  /** 需要从标的元数据取一个原生符号/instId 作为查询参数。 */
  needsInstrument?: boolean
}>

export type CredentialFieldDefinition = Readonly<{
  id: string
  kind: 'text' | 'secret'
  required: boolean
  label: LocalizedText
}>

export type AccountScopeDefinition = Readonly<{
  id: string
  label: LocalizedText
}>

/** 每项是否支持（两所同项名；探针见 permissionChecks）。 */
export type ExchangeCapabilitySet = Readonly<{
  spotAccount: boolean
  spotFills: boolean
  derivativeAccount: boolean
  derivativeFills: boolean
  income: boolean
}>

export const EXCHANGE_PERMISSION_CHECK_IDS = [
  'spot-account', 'spot-fills', 'derivative-account', 'derivative-fills', 'income'
] as const
export type ExchangePermissionCheckId = (typeof EXCHANGE_PERMISSION_CHECK_IDS)[number]

export type PermissionCheckDefinition = Readonly<{
  id: ExchangePermissionCheckId
  title: LocalizedText
  endpoints: readonly ReadOnlyEndpoint[]
}>

export type PermissionProfile = Readonly<{ writeFlags: readonly string[] }>

export type InstrumentMarketKind = 'spot' | 'derivative'

export type InstrumentMeta = Readonly<{
  exchangeId: string
  nativeInstrumentId: string
  marketKind: InstrumentMarketKind
  baseAsset: string
  quoteAsset: string
  settlementAsset: string | null
  /** 十进制字符串（合约面值）；现货为 null。 */
  contractSize: string | null
}>

/** 快照解析上下文：标的元数据来自该所的 metadata 端点（缺失时解析器不得猜）。 */
export type SnapshotParseContext = Readonly<{
  exchangeId: string
  accountScope: string
  wallet?: string
  instruments: readonly InstrumentMeta[]
}>

export type ParsedSnapshotAccount = Readonly<{
  status: 'ok' | 'unavailable'
  balances?: readonly SpotBalance[]
  positions?: readonly DerivativePosition[]
  summary?: AccountSnapshotAccount['summary']
  missingReasons: readonly ReasonCode[]
}>

/** 一个账户快照来源：固定只读端点 + 该所解析器；同一端点可被多个来源共用（抓取去重）。 */
export type AccountSnapshotSourceDefinition = Readonly<{
  accountScope: string
  wallet?: string
  kind: 'balances' | 'positions' | 'summary'
  endpoint: ReadOnlyEndpoint
  /** 可选补充只读端点（如合约 positionRisk）：与主端点一次抓取后由 parse 合并。 */
  companions?: readonly ReadOnlyEndpoint[]
  parse: (raw: unknown, context: SnapshotParseContext, companions?: readonly unknown[]) => ParsedSnapshotAccount
}>

export type ExchangeRequestInput = Readonly<{
  credentials: Readonly<Record<string, string>>
  nowMs: number
  nativeInstrumentId?: string
}>

export type BuiltExchangeRequest = Readonly<{
  url: string
  method: 'GET' | 'POST'
  headers: Readonly<Record<string, string>>
}>

export type ExchangeErrorMapping = Readonly<{
  /** 交易所错误码 → 连接失败原因；未命中按 HTTP 状态兜底。 */
  codes: Readonly<Record<string, ConnectionFailureCode>>
  /** 凭证探测成功后，这些错误码表示「只读权限不足」。 */
  permissionCodes: readonly string[]
}>

export type ExchangeDefinition = Readonly<{
  exchangeId: string
  displayName: LocalizedText
  credentialFields: readonly CredentialFieldDefinition[]
  accountScopes: readonly AccountScopeDefinition[]
  capabilities: ExchangeCapabilitySet
  permissionProbe: Readonly<{
    endpoint: ReadOnlyEndpoint
    interpret: (raw: unknown) => PermissionProfile
  }>
  permissionChecks: readonly PermissionCheckDefinition[]
  instrumentMetadata: Readonly<{
    endpoints: Readonly<Record<InstrumentMarketKind, ReadOnlyEndpoint>>
    parser: (raw: unknown, marketKind: InstrumentMarketKind) => readonly InstrumentMeta[]
  }>
  /** 两所账户快照来源（现货钱包 / 合约账户 / 钱包子来源）；只读端点。 */
  snapshot: readonly AccountSnapshotSourceDefinition[]
  sync: Readonly<{
    realtime: 'stream' | 'polling'
    backfillWindowDays: number
    pollIntervalMs?: number
    endpoints: Readonly<{
      fills: readonly ReadOnlyEndpoint[]
      income: readonly ReadOnlyEndpoint[]
      orders?: readonly ReadOnlyEndpoint[]
    }>
    stream?: Readonly<{ endpoints: readonly ReadOnlyEndpoint[] }>
  }>
  rateLimit: Readonly<{ requestsPerWindow: number; windowMs: number; backoffMs: readonly number[] }>
  errorMapping: ExchangeErrorMapping
  /** 探针用的原生标的（来自该所元数据口径；通用代码不写死）。 */
  probeInstrumentId: string
  buildRequest: (endpoint: ReadOnlyEndpoint, input: ExchangeRequestInput) => BuiltExchangeRequest
  /** 从交易所响应体里取错误码；正常响应返回 null。 */
  errorCodeOf: (raw: unknown) => string | null
}>

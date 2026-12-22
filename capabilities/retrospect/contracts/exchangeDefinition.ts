/**
 * 交易所只读适配器契约（技术设计 §3.4）。
 *
 * 端点全部来自定义表（读者不能填 URL）；`kind` 是闭集，只允许读类端点；
 * `method` 除 `session-key`（listenKey 只读会话管理）外一律 `GET`。
 * 两所名字、端点和解析器只住在 `sources/exchanges/`，通用代码不写死交易所或市场常量。
 */
import type { LocalizedText } from '@platform/product-manifest'
import type { ConnectionFailureCode } from './states'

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

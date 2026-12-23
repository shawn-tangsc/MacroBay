/**
 * 交易所只读适配器契约（技术设计 §3.4）。
 *
 * 端点全部来自定义表（读者不能填 URL）；`kind` 是闭集，只允许读类端点；
 * `method` 除 `session-key`（listenKey 只读会话管理，允许 GET/POST/PUT）外一律 `GET`。
 * 两所名字、端点和解析器只住在 `sources/exchanges/`，通用代码不写死交易所或市场常量。
 */
import type { LocalizedText } from '@platform/product-manifest'
import type {
  AccountSnapshotAccount,
  DerivativePosition,
  SpotBalance
} from './portfolioSnapshot'
import type { ConnectionFailureCode, ReasonCode } from './states'
import type { ExchangeTradeParsing } from './tradeParsing'

export const READ_ONLY_ENDPOINT_KINDS = [
  'account-balance', 'positions', 'fills', 'orders', 'income',
  'instruments', 'permission-probe', 'session-key'
] as const
export type ReadOnlyEndpointKind = (typeof READ_ONLY_ENDPOINT_KINDS)[number]

export type EndpointAccess = 'public' | 'private'

/** 成交/收入端点的通用分页配置（数据只在适配器定义表，通用服务不写交易所常量）。 */
export type TradeEndpointPaging = Readonly<{
  limitParam: string
  limit: number
  startParam?: string
  endParam?: string
  /** 页码分页：从 pageStart 开始。 */
  pageParam?: string
  pageStart?: number
  /** 游标分页：下一页参数由 nextCursor 从上一页原始响应取出。 */
  cursorParam?: string
  windowOnlyFirstPage?: boolean
  /** 单个时间窗上限（毫秒）；如币安现货 myTrades 要求 startTime/endTime < 24h。 */
  maxWindowMs?: number
  nextCursor?: (raw: unknown) => string | null
}>

export type ReadOnlyEndpoint = Readonly<{
  id: string
  kind: ReadOnlyEndpointKind
  method: 'GET' | 'POST' | 'PUT'
  /** 定义表里的固定源站（https）。 */
  origin: string
  path: string
  /** 固定查询参数（交易所口径常量，不由读者输入）。 */
  query?: Readonly<Record<string, string>>
  /** 需要从标的元数据取一个原生符号/instId 作为查询参数。 */
  needsInstrument?: boolean
  /** 公开元数据端点不签名、不带凭据；缺省视为 private。 */
  access?: EndpointAccess
  /** 成交/收入端点所属账户范围与市场类型（供同步服务匹配标的与重建）。 */
  accountScope?: string
  marketKind?: InstrumentMarketKind
  /** 成交/收入端点的分页方式。 */
  paging?: TradeEndpointPaging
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
  /** 动态查询参数（时间窗口/分页/标的），由同步服务按定义生成，不含凭据。 */
  query?: Readonly<Record<string, string>>
}>

export type BuiltExchangeRequest = Readonly<{
  url: string
  method: 'GET' | 'POST' | 'PUT'
  headers: Readonly<Record<string, string>>
}>

export type ExchangeErrorMapping = Readonly<{
  /** 交易所错误码 → 连接失败原因；未命中按 HTTP 状态兜底。 */
  codes: Readonly<Record<string, ConnectionFailureCode>>
  /** 凭证探测成功后，这些错误码表示「只读权限不足」。 */
  permissionCodes: readonly string[]
  /** 成交/收入抓取专属的错误码 → 具体原因码（如 invalid symbol → unsupported-symbol）。 */
  tradeCodes?: Readonly<Record<string, ReasonCode>>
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
    /** 按市场的可回溯边界与取数方式（技术设计 §4.3 #17；数据声明，通用代码不写交易所分支）。 */
    tradeWindows: Readonly<{
      derivative: Readonly<{ mode: 'rolling'; lookbackDays: number }>
      spot: Readonly<{
        mode: 'earliest-available' | 'documented-floor'
        documentedRetentionDays?: number
        perSymbol: boolean
      }>
    }>
    endpoints: Readonly<{
      fills: readonly ReadOnlyEndpoint[]
      income: readonly ReadOnlyEndpoint[]
      orders?: readonly ReadOnlyEndpoint[]
    }>
    stream?: Readonly<{
      endpoints: readonly ReadOnlyEndpoint[]
      /** 实时流通道（数据声明）：listenKey 会话端点 + 平台 WebSocket 基址（不含密钥）。 */
      channels?: readonly Readonly<{
        accountScope: string
        marketKind: InstrumentMarketKind
        listenKeyEndpoint: ReadOnlyEndpoint
        /** 续期同一 listenKey 的只读会话端点（session-key，PUT）；缺省不续期。 */
        renewEndpoint?: ReadOnlyEndpoint
        /** 续期查询参数名（如现货 `listenKey`）；缺省表示该所续期端点不接受/不需要 listenKey 查询参数。 */
        renewKeyParam?: string
        /** 有效期内续期间隔（毫秒）；如 listenKey 约 60 分钟有效 → 约 30 分钟续期。 */
        renewIntervalMs?: number
        websocketBaseUrl: string
      }>[]
    }>
  }>
  /** 成交/收入/订单解析器（适配器吸收两所字段差异；默认按行 payload 原样留档）。 */
  tradeData: ExchangeTradeParsing
  rateLimit: Readonly<{ requestsPerWindow: number; windowMs: number; backoffMs: readonly number[] }>
  errorMapping: ExchangeErrorMapping
  /** 探针用的原生标的（来自该所元数据口径；通用代码不写死）。 */
  probeInstrumentId: string
  buildRequest: (endpoint: ReadOnlyEndpoint, input: ExchangeRequestInput) => BuiltExchangeRequest
  /** 从交易所响应体里取错误码；正常响应返回 null。 */
  errorCodeOf: (raw: unknown) => string | null
}>

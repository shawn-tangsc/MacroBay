/**
 * 午马账户快照与持仓聚合契约（技术设计 §4.2，B2-2）。
 *
 * 数据只读：快照来自两所只读端点（适配器归一），聚合只在同口径同单位内相加并强制带来源与可用性；
 * 缺字段是 `null` + 原因码，不补 0、不猜。
 */
import type { LocalizedText } from '@platform/product-manifest'

import type { Money } from '../domain/money'
import type {
  Availability,
  ConnectionFailureCode,
  ConnectionStatus,
  Freshness,
  PortfolioAvailability,
  ReasonCode,
  SyncPolicy,
  TotalAvailability
} from './states'

export const ACCOUNT_SNAPSHOT_STATUS_VALUES = ['complete', 'partial', 'unavailable'] as const
export type AccountSnapshotStatus = (typeof ACCOUNT_SNAPSHOT_STATUS_VALUES)[number]

export type SpotValuation = Readonly<{
  currency: string
  price: Money
  value: Money
  priceObservedAt: string
  source: string
}>

export type SpotBalance = Readonly<{
  asset: string
  /** 该所现货符号（元数据可解析时给；缺失为 null，不猜）。 */
  nativeInstrumentId: string | null
  free: Money | null
  locked: Money | null
  total: Money | null
  /** v1 不做现货估值：恒为 null + `unavailable`。 */
  valuation: SpotValuation | null
  valuationAvailability: Availability
}>

export type DerivativePosition = Readonly<{
  /** 统一映射后的标的 id（有元数据时）；缺失为 null。 */
  instrumentId: string | null
  nativeInstrumentId: string
  positionSide: 'long' | 'short' | null
  /** 归一后的数量（OKX 张数×面值折算为基础资产）；换算不确定为 null。 */
  quantity: Money | null
  quantityUnit: 'base' | 'contract' | null
  /** 交易所原始数量与单位（供核对，不猜）。 */
  nativeQuantity: Money | null
  nativeQuantityUnit: 'contract' | 'base' | null
  baseAsset: string | null
  quoteAsset: string | null
  settlementAsset: string | null
  contractSize: Money | null
  entryPrice: Money | null
  markPrice: Money | null
  liquidationPrice: Money | null
  notional: Money | null
  initialMargin: Money | null
  unrealizedPnl: Money | null
  leverage: Money | null
  marginAsset: string | null
  availability: Availability
  missingReasons: readonly ReasonCode[]
}>

export type AccountSummary = Readonly<{
  equity: Money | null
  equityAsset: string | null
  unrealizedPnl: Money | null
}>

export type AccountSnapshotAccount = Readonly<{
  /** 适配器声明的账户范围标签（如 spot / derivative）。 */
  accountScope: string
  /** 交易所内钱包/子来源标签（如交易账户 / 资金账户），通用代码不写死。 */
  wallet?: string
  /** 这一块提供什么：余额、持仓或账户摘要（聚合按它分账，不靠交易所名猜）。 */
  kind: 'balances' | 'positions' | 'summary'
  status: 'ok' | 'unavailable'
  /** 调用成功才给数组；空数组 = 确实没有（不是拿不到）。 */
  balances?: readonly SpotBalance[]
  positions?: readonly DerivativePosition[]
  summary?: AccountSummary | null
  missingReasons: readonly ReasonCode[]
}>

export type AccountSnapshot = Readonly<{
  snapshotId: string
  connectionId: string
  exchangeId: string
  observedAt: string
  fetchedAt: string
  status: AccountSnapshotStatus
  accounts: readonly AccountSnapshotAccount[]
  missingReasons: readonly ReasonCode[]
}>

/** 同口径合计：只把同口径、同单位的数相加，并强制带组成与可用性。 */
export type TotalComponent = Readonly<{
  exchangeId: string
  connectionId: string
  nativeInstrumentId: string | null
  accountScope: string
  wallet?: string
  value: Money | null
  availability: Availability
  freshness: Freshness
}>

export type ExcludedSourceReason = 'not-configured' | 'disabled' | 'pending' | 'unsupported-market'

export type ExcludedSource = Readonly<{
  exchangeId: string
  connectionId: string | null
  reason: ExcludedSourceReason
}>

export type TotalValue = Readonly<{
  label: 'total'
  /** 口径：`spot-quantity` / `derivative-notional`。 */
  caliber: string
  /** 单位：现货为基础资产数量口径 `base-asset`；合约为结算资产（如 USDT）。 */
  unit: string
  total: Money | null
  availability: TotalAvailability
  components: readonly TotalComponent[]
  excludedSources: readonly ExcludedSource[]
  missingReasons: readonly ReasonCode[]
}>

export type PortfolioSlotInput = Readonly<{
  connectionId: string | null
  exchangeId: string
  displayName: LocalizedText
  configured: boolean
  enabled: boolean
  status: ConnectionStatus
  failureCode: ConnectionFailureCode | null
  effectivePolicy: SyncPolicy
  lastErrorCode?: ReasonCode | null
}>

export type PortfolioConnectionView = Readonly<{
  connectionId: string
  exchangeId: string
  displayName: LocalizedText
  observedAt: string | null
  fetchedAt: string | null
  freshness: Freshness
  availability: PortfolioAvailability
  snapshotStatus: AccountSnapshotStatus | null
  accounts: readonly AccountSnapshotAccount[]
  missingReasons: readonly ReasonCode[]
  lastErrorCode: ReasonCode | null
  /** 停用/已清除连接保留的历史数据（不更新、不进合计）。 */
  historical: boolean
}>

export type PortfolioSpotSource = Readonly<{
  exchangeId: string
  connectionId: string
  nativeInstrumentId: string | null
  accountScope: string
  wallet?: string
  quantity: Money | null
  availability: Availability
  freshness: Freshness
  historical: boolean
  missingReasons: readonly ReasonCode[]
}>

export type PortfolioDerivativeSource = Readonly<{
  exchangeId: string
  connectionId: string
  nativeInstrumentId: string
  accountScope: string
  wallet?: string
  side: 'long' | 'short'
  quantity: Money | null
  quantityUnit: 'base' | 'contract' | null
  nativeQuantity: Money | null
  nativeQuantityUnit: 'contract' | 'base' | null
  contractSize: Money | null
  notional: Money | null
  initialMargin: Money | null
  unrealizedPnl: Money | null
  markPrice: Money | null
  entryPrice: Money | null
  liquidationPrice: Money | null
  leverage: Money | null
  marginAsset: string | null
  availability: Availability
  freshness: Freshness
  historical: boolean
  missingReasons: readonly ReasonCode[]
}>

export type PortfolioUnmappedPosition = Readonly<{
  exchangeId: string
  connectionId: string
  nativeInstrumentId: string
  accountScope: string
  wallet?: string
  side: 'long' | 'short'
  nativeQuantity: Money | null
  nativeQuantityUnit: 'contract' | 'base' | null
  unrealizedPnl: Money | null
  missingReasons: readonly ReasonCode[]
}>

/** 不支持的市场（如币本位合约）：单列，不折算、不进合计、不算空。 */
export type PortfolioUnsupportedPosition = Readonly<{
  exchangeId: string
  connectionId: string
  nativeInstrumentId: string
  accountScope: string
  wallet?: string
  side: 'long' | 'short'
  nativeQuantity: Money | null
  nativeQuantityUnit: 'contract' | 'base' | null
  markPrice: Money | null
  unrealizedPnl: Money | null
  missingReasons: readonly ReasonCode[]
}>

export type PortfolioCoinGroup = Readonly<{
  asset: string
  spotSources: readonly PortfolioSpotSource[]
  longSources: readonly PortfolioDerivativeSource[]
  shortSources: readonly PortfolioDerivativeSource[]
  spotTotal: TotalValue | null
  longNotionalTotal: TotalValue | null
  shortNotionalTotal: TotalValue | null
}>

export type PortfolioAggregation = Readonly<{
  connections: readonly PortfolioConnectionView[]
  coinGroups: readonly PortfolioCoinGroup[]
  unmapped: readonly PortfolioUnmappedPosition[]
  unsupported: readonly PortfolioUnsupportedPosition[]
}>

export const OVERVIEW_CALIBER_VALUES = ['derivative-equity', 'derivative-unrealized-pnl'] as const
export type OverviewCaliber = (typeof OVERVIEW_CALIBER_VALUES)[number]

export type OverviewTotalComponent = Readonly<{
  exchangeId: string
  connectionId: string
  value: Money | null
  /** 该所摘要单位（v1 为 USDT）；不换算。 */
  unit: string | null
  /** available=有值；unavailable/missing=该所这项拿不到/字段不全。 */
  availability: Availability
  freshness: Freshness
  /** 该所缺数/不可用原因（含 stale/lastError/mixed-settlement-unit 等）。 */
  missingReasons: readonly ReasonCode[]
}>

export type OverviewTotal = Readonly<{
  label: 'total'
  caliber: OverviewCaliber
  /** 目标单位，v1 固定 'USDT'。 */
  unit: string
  total: Money | null
  availability: TotalAvailability
  components: readonly OverviewTotalComponent[]
  missingReasons: readonly ReasonCode[]
}>

export type SpotCoverage = Readonly<{
  /** 非零余额去重币种数；不估值、不跨币种相加。 */
  coinCount: number | null
  /** 非零余额来源行数（connection+accountScope+wallet+asset）。 */
  rowCount: number | null
  availability: TotalAvailability
  missingReasons: readonly ReasonCode[]
}>

/** 驾驶舱顶部跨所「总览」（技术设计 §4.2 / N50）。 */
export type PortfolioOverview = Readonly<{
  derivativeEquity: OverviewTotal
  derivativeUnrealizedPnl: OverviewTotal
  spotCoverage: SpotCoverage
  excludedSources: readonly ExcludedSource[]
}>

/** `getPortfolioSnapshot` 读口返回：聚合视图 + 读取时刻（UTC）+ 同批派生的跨所总览。 */
export type PortfolioSnapshotView = PortfolioAggregation & Readonly<{
  readAt: string
  overview: PortfolioOverview
}>

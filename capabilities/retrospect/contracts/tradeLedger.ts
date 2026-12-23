/**
 * 交易账本契约（技术设计 §4.3，B3-1）。
 *
 * 只读交易重建的事实底座：原始记录、成交/订单/收入、重建后的交易与不可变版本、
 * 未归属收入、同步游标与同步运行。状态与原因码一律取 `states.ts` 闭集；
 * 缺数写 `null` + `availability`，不补 0；不跨所合并。
 */
import type { Money } from '../domain/money'
import type {
  Availability,
  IncomeAssignmentStatus,
  ReasonCode,
  ReconstructionStatus,
  Reliability,
  TradeStatus
} from './states'

export const RAW_RECORD_TYPES = ['execution', 'order', 'income'] as const
export type RawRecordType = (typeof RAW_RECORD_TYPES)[number]

export const RAW_RECORD_SOURCES = ['rest-backfill', 'rest-incremental', 'stream'] as const
export type RawRecordSource = (typeof RAW_RECORD_SOURCES)[number]

export const TRADE_SIDE_VALUES = ['buy', 'sell', 'unknown'] as const
export type TradeSide = (typeof TRADE_SIDE_VALUES)[number]

export const POSITION_SIDE_VALUES = ['long', 'short', 'both', 'unknown'] as const
export type PositionSide = (typeof POSITION_SIDE_VALUES)[number]

export const MARKET_KIND_VALUES = ['spot', 'derivative'] as const
export type TradeMarketKind = (typeof MARKET_KIND_VALUES)[number]

export const FEE_TYPE_VALUES = ['maker', 'taker', 'unknown'] as const
export type FeeType = (typeof FEE_TYPE_VALUES)[number]

export const ORDER_STATUS_VALUES = [
  'open', 'partially-filled', 'filled', 'canceled', 'rejected', 'unknown'
] as const
export type OrderStatus = (typeof ORDER_STATUS_VALUES)[number]

export const INCOME_ENTRY_TYPE_VALUES = ['funding', 'realized-pnl', 'rebate', 'commission', 'other'] as const
export type IncomeEntryType = (typeof INCOME_ENTRY_TYPE_VALUES)[number]

export const TRADE_DIRECTION_VALUES = ['long', 'short', 'net-long', 'net-short', 'unknown'] as const
export type TradeDirection = (typeof TRADE_DIRECTION_VALUES)[number]

export const TRADE_LINK_ROLE_VALUES = ['open', 'add', 'reduce', 'close', 'reverse-close', 'reverse-open'] as const
export type TradeLinkRole = (typeof TRADE_LINK_ROLE_VALUES)[number]

export const SYNC_STREAM_VALUES = ['trades', 'income', 'orders'] as const
export type SyncStream = (typeof SYNC_STREAM_VALUES)[number]

export const SYNC_RUN_KIND_VALUES = ['backfill', 'incremental', 'reconcile', 'resync'] as const
export type SyncRunKind = (typeof SYNC_RUN_KIND_VALUES)[number]

export const SYNC_RUN_STATUS_VALUES = ['running', 'succeeded', 'failed', 'partial'] as const
export type SyncRunStatus = (typeof SYNC_RUN_STATUS_VALUES)[number]

export const RECONSTRUCTED_PNL_SOURCE_VALUES = ['exchange-reported', 'reconstructed', 'mixed'] as const
export type ReconstructedPnlSource = (typeof RECONSTRUCTED_PNL_SOURCE_VALUES)[number]

export const UNREALIZED_PNL_SOURCE_VALUES = ['exchange-reported', 'computed-from-mark'] as const
export type UnrealizedPnlSource = (typeof UNREALIZED_PNL_SOURCE_VALUES)[number]

export type RawRecord = Readonly<{
  connectionId: string
  exchangeId: string
  recordType: RawRecordType
  /** 去重键：交易所有原生 id 用原生 id，没有时用内容哈希。 */
  recordKey: string
  exchangeRecordId: string | null
  occurredAt: string | null
  fetchedAt: string
  source: RawRecordSource
  payload: unknown
}>

export type ExecutionRecord = Readonly<{
  /** 全局唯一 id，必须包含 `${connectionId}:${exchangeId}:` 前缀（跨连接同原生 id 不冲突）。 */
  executionId: string
  connectionId: string
  exchangeId: string
  exchangeRecordId: string | null
  rawRecordKey: string
  accountScope: string
  marketKind: TradeMarketKind
  nativeInstrumentId: string
  instrumentId: string | null
  /** 计价资产（成交价与手续费的名义币种）；元数据缺失为 null。 */
  quoteAsset: string | null
  side: TradeSide
  positionSide: PositionSide
  baseQuantity: Money | null
  /** 交易所原始数量与单位（如 OKX 合约张数），与折算后的 baseQuantity 并列保留。 */
  nativeQuantity: Money | null
  nativeQuantityUnit: 'contract' | 'base' | null
  contractSize: Money | null
  price: Money | null
  quoteQuantity: Money | null
  fee: Money | null
  feeAsset: string | null
  feeType: FeeType
  realizedPnl: Money | null
  realizedPnlAsset: string | null
  occurredAt: string
  source: RawRecordSource
}>

export type OrderRecord = Readonly<{
  /** 全局唯一 id，必须包含 `${connectionId}:${exchangeId}:` 前缀。 */
  orderId: string
  connectionId: string
  exchangeId: string
  exchangeRecordId: string | null
  rawRecordKey: string
  accountScope: string
  marketKind: TradeMarketKind
  nativeInstrumentId: string
  instrumentId: string | null
  side: TradeSide
  orderType: string | null
  status: OrderStatus
  baseQuantity: Money | null
  filledQuantity: Money | null
  price: Money | null
  occurredAt: string
  updatedAt: string | null
  source: RawRecordSource
}>

export type IncomeRecord = Readonly<{
  /** 全局唯一 id，必须包含 `${connectionId}:${exchangeId}:` 前缀。 */
  incomeId: string
  connectionId: string
  exchangeId: string
  exchangeRecordId: string | null
  rawRecordKey: string
  accountScope: string
  marketKind: TradeMarketKind
  nativeInstrumentId: string | null
  instrumentId: string | null
  positionSide: PositionSide
  entryType: IncomeEntryType
  rawType: string | null
  amount: Money | null
  asset: string | null
  occurredAt: string
  source: RawRecordSource
}>

export type TradeQuantities = Readonly<{
  opened: Money | null
  closed: Money | null
  remaining: Money | null
}>

export type TradeRealizedPnl = Readonly<{
  /** 已实现盈亏的计价/结算资产（生命周期内成交的 quoteAsset/realizedPnlAsset 唯一一致）；不得用手续费资产推导。 */
  asset: string | null
  gross: Money | null
  fees: Money | null
  /** 归属资金费（仅 funding 类收入）。 */
  funding: Money | null
  /** 归属的返佣/佣金等非 realized-pnl 类收入；realized-pnl 与成交已实现同源，不重复计入。 */
  otherIncome: Money | null
  net: Money | null
  availability: Availability
  source: ReconstructedPnlSource | null
}>

export type TradeUnrealizedPnl = Readonly<{
  asset: string | null
  amount: Money | null
  markPrice: Money | null
  observedAt: string | null
  availability: Availability
  source: UnrealizedPnlSource | null
}>

export type Trade = Readonly<{
  tradeId: string
  connectionId: string
  exchangeId: string
  marketKind: TradeMarketKind
  accountScope: string
  instrumentId: string
  nativeInstrumentId: string
  positionSide: PositionSide
  direction: TradeDirection
  status: TradeStatus
  openedAt: string
  closedAt: string | null
  firstExecutionAt: string
  lastExecutionAt: string
  quantities: TradeQuantities
  entryPrice: Money | null
  exitPrice: Money | null
  realizedPnl: TradeRealizedPnl
  unrealizedPnl: TradeUnrealizedPnl
  reliability: Reliability
  reconstructionStatus: ReconstructionStatus
  reasonCodes: readonly ReasonCode[]
  version: number
  latestVersionId: string
}>

export type TradeVersion = Readonly<{
  versionId: string
  tradeId: string
  version: number
  createdAt: string
  snapshot: Trade
}>

export type TradeExecutionLink = Readonly<{
  tradeId: string
  executionId: string
  role: TradeLinkRole
  baseQuantity: Money | null
  price: Money | null
  occurredAt: string
}>

export type TradeIncomeLink = Readonly<{
  tradeId: string
  incomeId: string
  entryType: IncomeEntryType
  amount: Money | null
  asset: string | null
  /** 收入到账时间（来自 income_entries；明细列表显示时间）。 */
  occurredAt: string | null
}>

export type IncomeAssignment = Readonly<{
  incomeId: string
  assignmentStatus: IncomeAssignmentStatus
  assignedTradeId: string | null
  reasonCode: ReasonCode | null
}>

export type UnassignedIncomeEntry = Readonly<{
  id: string
  connectionId: string
  exchangeId: string
  accountScope: string
  marketKind: TradeMarketKind
  entryType: IncomeEntryType
  amount: Money | null
  asset: string | null
  occurredAt: string
  instrumentId: string | null
  nativeInstrumentId: string | null
  reasonCode: ReasonCode
  availability: Availability
}>

export type SyncCursor = Readonly<{
  connectionId: string
  exchangeId: string
  stream: SyncStream
  cursor: string | null
  updatedAt: string
}>

export type SyncRunCounts = Readonly<{
  fetched: number
  inserted: number
  duplicates: number
}>

export type SyncRun = Readonly<{
  runId: string
  connectionId: string
  exchangeId: string
  kind: SyncRunKind
  status: SyncRunStatus
  startedAt: string
  finishedAt: string | null
  counts: SyncRunCounts
  failureReasonCode: ReasonCode | null
}>

export type ReconstructionMark = Readonly<{
  accountScope: string
  marketKind: TradeMarketKind
  nativeInstrumentId: string
  instrumentId: string | null
  price: Money
  observedAt: string
}>

export type TradeBackfillState = Readonly<{
  connectionId: string
  exchangeId: string
  marketKind: TradeMarketKind
  symbolKey: string
  earliestTradeId: string | null
  earliestAt: string | null
  /** 长回补续跑游标（币安现货 fromId）；与 earliest 语义分开。 */
  resumeTradeId: string | null
  completedAt: string | null
  updatedAt: string
}>

export type TradeBoundaryKind = 'documented-floor' | 'earliest-returned' | 'none'

export type TradeHistoryCoverage = Readonly<{
  connectionId: string
  exchangeId: string
  marketKind: 'spot'
  earliestAvailableAt: string | null
  documentedFloorAt: string | null
  boundaryKind: TradeBoundaryKind
  olderHistoryUnavailable: boolean
  scopeNote?: 'known-spot-symbols' | 'all-spot-symbols'
  missingReasons: readonly ReasonCode[]
}>

export type ReconstructionInput = Readonly<{
  connectionId: string
  exchangeId: string
  /** 按市场类型的窗口起点（ISO UTC）；null = 不截断（现货全历史）。 */
  windows: Readonly<{ spot: string | null; derivative: string | null }>
  executions: readonly ExecutionRecord[]
  incomeEntries: readonly IncomeRecord[]
  marks?: readonly ReconstructionMark[]
  now: string
}>

export type ReconstructionResult = Readonly<{
  trades: readonly Trade[]
  versions: readonly TradeVersion[]
  executionLinks: readonly TradeExecutionLink[]
  incomeLinks: readonly TradeIncomeLink[]
  assignments: readonly IncomeAssignment[]
  unassignedIncome: readonly UnassignedIncomeEntry[]
  reasonCodes: readonly ReasonCode[]
}>

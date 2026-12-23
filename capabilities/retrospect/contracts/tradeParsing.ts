/**
 * 交易所成交/收入/订单解析的中间形状（B3-2）。
 *
 * 适配器把交易所私有字段翻成这些 draft（含原始 payload 供 raw_records 留档）；
 * 通用同步服务负责补 connectionId/exchangeId/去重键与确定性记录 id。
 * 现货成交的 positionSide 由适配器归一为 'long'（现货没有做空/反手开空）。
 */
import type { Money } from '../domain/money'
import type { InstrumentMeta } from './exchangeDefinition'
import type {
  FeeType, IncomeEntryType, OrderStatus, PositionSide, TradeMarketKind, TradeSide
} from './tradeLedger'

export type TradeParseContext = Readonly<{
  connectionId: string
  exchangeId: string
  /** 端点声明了账户范围时给出；收入账单端点按行判断时为 null。 */
  accountScope: string | null
  marketKind: TradeMarketKind | null
  instruments: readonly InstrumentMeta[]
}>

export type ParsedFillDraft = Readonly<{
  exchangeRecordId: string | null
  accountScope: string
  marketKind: TradeMarketKind
  nativeInstrumentId: string
  instrumentId: string | null
  quoteAsset: string | null
  side: TradeSide
  positionSide: PositionSide
  baseQuantity: Money | null
  /** 交易所原始数量/单位与面值（OKX 合约必须并列保留，供详情核对）。 */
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
  payload: unknown
}>

export type ParsedIncomeDraft = Readonly<{
  exchangeRecordId: string | null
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
  payload: unknown
}>

export type ParsedOrderDraft = Readonly<{
  exchangeRecordId: string | null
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
  payload: unknown
}>

export type StreamSignal = Readonly<{
  listenKeyExpired: boolean
  symbols: readonly Readonly<{ symbol: string; marketKind: 'spot' | 'derivative' }>[]
}>

export type ExchangeTradeParsing = Readonly<{
  parseFills: (raw: unknown, context: TradeParseContext) => readonly ParsedFillDraft[]
  parseIncome: (raw: unknown, context: TradeParseContext) => readonly ParsedIncomeDraft[]
  parseOrders: (raw: unknown, context: TradeParseContext) => readonly ParsedOrderDraft[]
  /** 用户数据流事件只取会话过期/品种信号，成交事实仍由 REST 增量去重入库。 */
  streamSignals?: (raw: unknown) => StreamSignal
}>

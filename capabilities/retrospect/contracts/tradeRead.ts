/**
 * 交易读口契约（B3-3a）：列表与详情只读取交易账本与覆盖说明，不重算、不造数。
 */
import type {
  ExecutionRecord, Trade, TradeExecutionLink, TradeHistoryCoverage, TradeIncomeLink, TradeVersion, UnassignedIncomeEntry
} from './tradeLedger'

export const TRADE_MARKET_FILTER_VALUES = ['all', 'spot', 'derivative'] as const
export type TradeMarketFilter = (typeof TRADE_MARKET_FILTER_VALUES)[number]

export type TradeListInput = Readonly<{
  connectionId?: string
  marketKind?: TradeMarketFilter
}>

export type TradeBaseAssetView = Readonly<{
  connectionId: string
  exchangeId: string
  marketKind: Trade['marketKind']
  nativeInstrumentId: string
  /** 来自标的元数据；缺失为 null，不猜、不用符号字符串推导。 */
  baseAsset: string | null
}>

export type TradeListView = Readonly<{
  readAt: string
  trades: readonly Trade[]
  unassignedIncome: readonly UnassignedIncomeEntry[]
  historyCoverage: readonly TradeHistoryCoverage[]
  /** 列表行数量单位（按连接/市场/原生符号；缺失 baseAsset 为 null）。 */
  baseAssets: readonly TradeBaseAssetView[]
}>

export type TradeDetailView = Readonly<{
  readAt: string
  trade: Trade | null
  /** 该交易基础资产（来自标的元数据，供数量/原始张数折算显示；缺失 null）。 */
  baseAsset: string | null
  versions: readonly TradeVersion[]
  executionLinks: readonly TradeExecutionLink[]
  incomeLinks: readonly TradeIncomeLink[]
  /** 交易涉及的执行记录（时间线用：方向/价格/数量/原生单位/手续费/该笔已实现盈亏）。 */
  executions: readonly ExecutionRecord[]
  unassignedIncome: readonly UnassignedIncomeEntry[]
  historyCoverage: readonly TradeHistoryCoverage[]
}>

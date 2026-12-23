/**
 * 交易读口契约（B3-3a）：列表与详情只读取交易账本与覆盖说明，不重算、不造数。
 */
import type {
  Trade, TradeExecutionLink, TradeHistoryCoverage, TradeIncomeLink, TradeVersion, UnassignedIncomeEntry
} from './tradeLedger'

export const TRADE_MARKET_FILTER_VALUES = ['all', 'spot', 'derivative'] as const
export type TradeMarketFilter = (typeof TRADE_MARKET_FILTER_VALUES)[number]

export type TradeListInput = Readonly<{
  connectionId?: string
  marketKind?: TradeMarketFilter
}>

export type TradeListView = Readonly<{
  readAt: string
  trades: readonly Trade[]
  unassignedIncome: readonly UnassignedIncomeEntry[]
  historyCoverage: readonly TradeHistoryCoverage[]
}>

export type TradeDetailView = Readonly<{
  readAt: string
  trade: Trade | null
  versions: readonly TradeVersion[]
  executionLinks: readonly TradeExecutionLink[]
  incomeLinks: readonly TradeIncomeLink[]
  unassignedIncome: readonly UnassignedIncomeEntry[]
  historyCoverage: readonly TradeHistoryCoverage[]
}>

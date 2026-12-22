/**
 * 收入归因（技术设计 §4.3 第 2 条，B3-1）：同连接/交易所/账户范围/市场/标的、方向兼容、
 * 落在唯一一段交易生命周期窗口内的收入才归给该交易；否则进未归属单列，带原因码，不丢不强塞、不跨所。
 */
import type {
  IncomeAssignment,
  IncomeRecord,
  TradeIncomeLink,
  UnassignedIncomeEntry
} from '../contracts/tradeLedger'
import type { ReasonCode } from '../contracts/states'
import { compareMoney, isMoney } from './money'

export type TradeLifecycleRef = Readonly<{
  tradeId: string
  connectionId: string
  exchangeId: string
  accountScope: string
  marketKind: 'spot' | 'derivative'
  nativeInstrumentId: string
  instrumentId: string | null
  positionSide: 'long' | 'short' | 'both'
  direction: 'long' | 'short' | 'net-long' | 'net-short' | 'unknown'
  openedAt: string
  closedAt: string | null
  needsReview: boolean
  orphan: boolean
}>

export type IncomeAttribution = Readonly<{
  assignments: readonly IncomeAssignment[]
  priorityLinks: readonly TradeIncomeLink[]
  unassignedIncome: readonly UnassignedIncomeEntry[]
  fundingByTrade: ReadonlyMap<string, readonly { amount: string | null; asset: string | null }[]>
}>

function sideCompatible(trade: TradeLifecycleRef, income: IncomeRecord): boolean {
  if (income.positionSide === 'unknown') return false
  if (trade.positionSide === 'both') {
    if (income.positionSide === 'both') return true
    return (trade.direction === 'net-long' && income.positionSide === 'long')
      || (trade.direction === 'net-short' && income.positionSide === 'short')
  }
  return income.positionSide === 'both' || income.positionSide === trade.positionSide
}

export function unassignedIncomeInTradeWindow(
  trade: TradeLifecycleRef, unassigned: readonly UnassignedIncomeEntry[], now: string
): boolean {
  return unassigned.some((entry) =>
    entry.connectionId === trade.connectionId && entry.exchangeId === trade.exchangeId
    && entry.entryType === 'funding'
    && entry.nativeInstrumentId === trade.nativeInstrumentId
    && entry.occurredAt >= trade.openedAt && entry.occurredAt <= (trade.closedAt ?? now))
}

export function attributeIncome(
  trades: readonly TradeLifecycleRef[], incomeEntries: readonly IncomeRecord[], now: string
): IncomeAttribution {
  const assignments: IncomeAssignment[] = []
  const priorityLinks: TradeIncomeLink[] = []
  const unassignedIncome: UnassignedIncomeEntry[] = []
  const fundingByTrade = new Map<string, Array<{ amount: string | null; asset: string | null }>>()
  for (const entry of incomeEntries) {
    const unassign = (reasonCode: ReasonCode): void => {
      assignments.push({
        incomeId: entry.incomeId, assignmentStatus: 'unassigned', assignedTradeId: null, reasonCode
      })
      unassignedIncome.push({
        id: entry.incomeId, connectionId: entry.connectionId, exchangeId: entry.exchangeId,
        entryType: entry.entryType, amount: entry.amount, asset: entry.asset, occurredAt: entry.occurredAt,
        instrumentId: entry.instrumentId, nativeInstrumentId: entry.nativeInstrumentId,
        reasonCode, availability: entry.amount === null ? 'missing' : 'available'
      })
    }
    if (entry.entryType === 'other') { unassign('unsupported-income-type'); continue }
    if (entry.amount === null || !isMoney(entry.amount) || entry.asset === null) { unassign('missing-field'); continue }
    const candidates = trades.filter((trade) => {
      if (trade.needsReview || trade.orphan) return false
      if (trade.connectionId !== entry.connectionId || trade.exchangeId !== entry.exchangeId) return false
      if (trade.accountScope !== entry.accountScope || trade.marketKind !== entry.marketKind) return false
      if (trade.nativeInstrumentId !== entry.nativeInstrumentId) return false
      if (trade.instrumentId !== null && entry.instrumentId !== null
        && trade.instrumentId !== entry.instrumentId) return false
      if (!sideCompatible(trade, entry)) return false
      const end = trade.closedAt ?? now
      return entry.occurredAt >= trade.openedAt && entry.occurredAt <= end
    })
    if (candidates.length === 0) { unassign('no-matching-trade'); continue }
    if (candidates.length > 1) { unassign('multiple-candidate-trades'); continue }
    const target = candidates[0] as TradeLifecycleRef
    assignments.push({
      incomeId: entry.incomeId, assignmentStatus: 'assigned', assignedTradeId: target.tradeId, reasonCode: null
    })
    priorityLinks.push({
      tradeId: target.tradeId, incomeId: entry.incomeId, entryType: entry.entryType,
      amount: entry.amount, asset: entry.asset
    })
    if (entry.entryType === 'funding') {
      const list = fundingByTrade.get(target.tradeId) ?? []
      list.push({ amount: entry.amount, asset: entry.asset })
      fundingByTrade.set(target.tradeId, list)
    }
  }
  return { assignments, priorityLinks, unassignedIncome, fundingByTrade }
}

/**
 * 收入归因（技术设计 §4.3 第 2/3 条，B3-1 审核补记）：
 * 同连接/交易所/账户范围/市场/标的（+方向兼容）、落在唯一一段交易生命周期窗口内的收入才归给交易；
 * 否则进未归属单列并带原因码。落在某交易窗口内的未归属收入还要把该交易标成 needs-review。
 * 只处理窗内收入（`occurredAt >= windowStart`）。
 */
import type {
  IncomeAssignment,
  IncomeRecord,
  TradeIncomeLink,
  UnassignedIncomeEntry
} from '../contracts/tradeLedger'
import type { ReasonCode } from '../contracts/states'
import { isMoney } from './money'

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
  incomeLinks: readonly TradeIncomeLink[]
  unassignedIncome: readonly UnassignedIncomeEntry[]
  fundingByTrade: ReadonlyMap<string, readonly { amount: string | null; asset: string | null }[]>
  otherIncomeByTrade: ReadonlyMap<string, readonly { amount: string | null; asset: string | null }[]>
  /** 落在交易窗口内的未归属收入 → 该交易需核对的原因码。 */
  windowReasonsByTrade: ReadonlyMap<string, readonly ReasonCode[]>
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

/** 完整键 + 方向兼容 + 生命周期窗口；账户范围/市场类型/标的都必须一致。 */
function windowMatches(trade: TradeLifecycleRef, entry: IncomeRecord, now: string): boolean {
  if (trade.connectionId !== entry.connectionId || trade.exchangeId !== entry.exchangeId) return false
  if (trade.accountScope !== entry.accountScope || trade.marketKind !== entry.marketKind) return false
  if (trade.nativeInstrumentId !== entry.nativeInstrumentId) return false
  if (trade.instrumentId !== null && entry.instrumentId !== null
    && trade.instrumentId !== entry.instrumentId) return false
  if (!sideCompatible(trade, entry)) return false
  const end = trade.closedAt ?? now
  return entry.occurredAt >= trade.openedAt && entry.occurredAt <= end
}

export function attributeIncome(
  trades: readonly TradeLifecycleRef[], incomeEntries: readonly IncomeRecord[],
  windows: Readonly<{ spot: string | null; derivative: string | null }>, now: string
): IncomeAttribution {
  const assignments: IncomeAssignment[] = []
  const incomeLinks: TradeIncomeLink[] = []
  const unassignedIncome: UnassignedIncomeEntry[] = []
  const fundingByTrade = new Map<string, Array<{ amount: string | null; asset: string | null }>>()
  const otherIncomeByTrade = new Map<string, Array<{ amount: string | null; asset: string | null }>>()
  const windowReasons = new Map<string, Set<ReasonCode>>()

  const openTrades = trades.filter((trade) => !trade.needsReview && !trade.orphan)
  const markWindowHits = (entry: IncomeRecord, reasonCode: ReasonCode): void => {
    for (const trade of openTrades) {
      if (!windowMatches(trade, entry, now)) continue
      const set = windowReasons.get(trade.tradeId) ?? new Set<ReasonCode>()
      set.add(reasonCode)
      windowReasons.set(trade.tradeId, set)
    }
  }

  for (const entry of incomeEntries) {
    const windowStart = windows[entry.marketKind]
    if (windowStart !== null && entry.occurredAt < windowStart) continue
    const unassign = (reasonCode: ReasonCode): void => {
      assignments.push({
        incomeId: entry.incomeId, assignmentStatus: 'unassigned', assignedTradeId: null, reasonCode
      })
      unassignedIncome.push({
        id: entry.incomeId, connectionId: entry.connectionId, exchangeId: entry.exchangeId,
        accountScope: entry.accountScope, marketKind: entry.marketKind,
        entryType: entry.entryType, amount: entry.amount, asset: entry.asset, occurredAt: entry.occurredAt,
        instrumentId: entry.instrumentId, nativeInstrumentId: entry.nativeInstrumentId,
        reasonCode, availability: entry.amount === null ? 'unavailable' : 'available'
      })
    }
    if (entry.entryType === 'other') {
      unassign('unsupported-income-type')
      markWindowHits(entry, 'unsupported-income-type')
      continue
    }
    if (entry.amount === null || !isMoney(entry.amount) || entry.asset === null) {
      unassign('missing-field')
      markWindowHits(entry, 'missing-field')
      continue
    }
    const candidates = openTrades.filter((trade) => windowMatches(trade, entry, now))
    if (candidates.length === 0) { unassign('no-matching-trade'); continue }
    if (candidates.length > 1) {
      unassign('multiple-candidate-trades')
      for (const trade of candidates) {
        const set = windowReasons.get(trade.tradeId) ?? new Set<ReasonCode>()
        set.add('multiple-candidate-trades')
        windowReasons.set(trade.tradeId, set)
      }
      continue
    }
    const target = candidates[0] as TradeLifecycleRef
    assignments.push({
      incomeId: entry.incomeId, assignmentStatus: 'assigned', assignedTradeId: target.tradeId, reasonCode: null
    })
    incomeLinks.push({
      tradeId: target.tradeId, incomeId: entry.incomeId, entryType: entry.entryType,
      amount: entry.amount, asset: entry.asset, occurredAt: entry.occurredAt
    })
    if (entry.entryType === 'funding') {
      const list = fundingByTrade.get(target.tradeId) ?? []
      list.push({ amount: entry.amount, asset: entry.asset })
      fundingByTrade.set(target.tradeId, list)
    } else if (entry.entryType === 'rebate' || entry.entryType === 'commission') {
      const list = otherIncomeByTrade.get(target.tradeId) ?? []
      list.push({ amount: entry.amount, asset: entry.asset })
      otherIncomeByTrade.set(target.tradeId, list)
    }
  }

  return {
    assignments,
    incomeLinks,
    unassignedIncome,
    fundingByTrade,
    otherIncomeByTrade,
    windowReasonsByTrade: new Map([...windowReasons].map(([tradeId, set]) => [tradeId, [...set]]))
  }
}

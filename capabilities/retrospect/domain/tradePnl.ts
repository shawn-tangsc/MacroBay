/**
 * 交易盈亏汇总（技术设计 §4.3 第 1–3 条，B3-1 审核补记）：
 * - 盈亏资产只取成交的计价/结算资产，全生命周期唯一一致，不得用手续费资产推导；
 * - fees/funding/otherIncome 只在资产与盈亏资产相同时汇总，否则该项 null + mixed-settlement-unit；
 * - 进行中未减仓的已实现毛盈亏是确实的 '0'，已发生费用/收入仍分列；
 * - availability：'missing' 只表确实没有，缺字段/无法计算/needs-review 用 'unavailable'。
 */
import type {
  TradeRealizedPnl, TradeUnrealizedPnl
} from '../contracts/tradeLedger'
import type { Availability, ReasonCode } from '../contracts/states'
import {
  addMoney, compareMoney, isMoney, multiplyMoney, subtractMoney
} from './money'

export type ExecutionAssetPair = Readonly<{
  quoteAsset: string | null
  realizedPnlAsset: string | null
}>

export type FeeEntry = Readonly<{ amount: string | null; asset: string | null }>
export type IncomeAmount = Readonly<{ amount: string | null; asset: string | null }>

export function resolvePnlAsset(pairs: readonly ExecutionAssetPair[]): Readonly<{
  asset: string | null; reason: ReasonCode | null
}> {
  let missing = false
  let mixed = false
  const assets = new Set<string>()
  for (const pair of pairs) {
    const { quoteAsset, realizedPnlAsset } = pair
    if (quoteAsset !== null && realizedPnlAsset !== null && quoteAsset !== realizedPnlAsset) mixed = true
    const chosen = realizedPnlAsset ?? quoteAsset
    if (chosen === null) missing = true
    else assets.add(chosen)
  }
  if (mixed || assets.size > 1) return { asset: null, reason: 'mixed-settlement-unit' }
  if (missing || assets.size === 0) return { asset: null, reason: 'missing-field' }
  return { asset: [...assets][0] ?? null, reason: null }
}

function aggregate(
  entries: readonly IncomeAmount[], pnlAsset: string, emptyValue: string
): Readonly<{ value: string | null; reasons: readonly ReasonCode[] }> {
  if (entries.length === 0) return { value: emptyValue, reasons: [] }
  let total = '0'
  let missing = false
  let mixed = false
  for (const entry of entries) {
    if (entry.amount === null || !isMoney(entry.amount) || entry.asset === null) {
      missing = true
      continue
    }
    if (entry.asset !== pnlAsset) {
      mixed = true
      continue
    }
    total = addMoney(total, entry.amount)
  }
  const reasons: ReasonCode[] = []
  if (missing) reasons.push('missing-field')
  if (mixed) reasons.push('mixed-settlement-unit')
  return { value: missing || mixed ? null : total, reasons }
}

export function aggregateFees(
  fees: readonly FeeEntry[], pnlAsset: string
): Readonly<{ value: string | null; reasons: readonly ReasonCode[] }> {
  return aggregate(fees, pnlAsset, '0')
}

export function aggregateIncomeEntries(
  entries: readonly IncomeAmount[], pnlAsset: string
): Readonly<{ value: string | null; reasons: readonly ReasonCode[] }> {
  return aggregate(entries, pnlAsset, '0')
}

export function buildRealizedPnl(input: Readonly<{
  needsReview: boolean
  direction: 'long' | 'short' | 'net-long' | 'net-short' | 'unknown'
  pnlAsset: string | null
  assetReason: ReasonCode | null
  entryPrice: string | null
  closedQty: string
  exitValue: string
  fees: readonly FeeEntry[]
  fundingEntries: readonly IncomeAmount[]
  otherIncomeEntries: readonly IncomeAmount[]
}>): Readonly<{ realizedPnl: TradeRealizedPnl; reasons: readonly ReasonCode[] }> {
  const empty = (availability: Availability): TradeRealizedPnl => ({
    asset: null, gross: null, fees: null, funding: null, otherIncome: null, net: null,
    availability, source: null
  })
  if (input.needsReview) return { realizedPnl: empty('unavailable'), reasons: [] }
  if (input.pnlAsset === null) {
    return {
      realizedPnl: { ...empty('unavailable'), source: 'reconstructed' },
      reasons: input.assetReason === null ? [] : [input.assetReason]
    }
  }
  const closed = compareMoney(input.closedQty, '0') > 0
  let gross = '0'
  if (closed) {
    if (input.entryPrice === null) {
      return {
        realizedPnl: { ...empty('unavailable'), asset: input.pnlAsset, source: 'reconstructed' },
        reasons: ['missing-field']
      }
    }
    const basis = multiplyMoney(input.entryPrice, input.closedQty)
    gross = input.direction === 'long' || input.direction === 'net-long'
      ? subtractMoney(input.exitValue, basis)
      : subtractMoney(basis, input.exitValue)
  }
  const fees = aggregateFees(input.fees, input.pnlAsset)
  const funding = aggregateIncomeEntries(input.fundingEntries, input.pnlAsset)
  const otherIncome = aggregateIncomeEntries(input.otherIncomeEntries, input.pnlAsset)
  const reasons = [...new Set<ReasonCode>([...fees.reasons, ...funding.reasons, ...otherIncome.reasons])]
  const allAvailable = fees.value !== null && funding.value !== null && otherIncome.value !== null
  const net = allAvailable
    ? addMoney(subtractMoney(gross, fees.value as string), addMoney(funding.value as string, otherIncome.value as string))
    : null
  return {
    realizedPnl: {
      asset: input.pnlAsset,
      gross,
      fees: fees.value,
      funding: funding.value,
      otherIncome: otherIncome.value,
      net,
      availability: allAvailable ? 'available' : 'unavailable',
      source: 'reconstructed'
    },
    reasons
  }
}

export function buildUnrealizedPnl(input: Readonly<{
  marketKind: 'spot' | 'derivative'
  needsReview: boolean
  isClosed: boolean
  direction: 'long' | 'short' | 'net-long' | 'net-short' | 'unknown'
  pnlAsset: string | null
  entryPrice: string | null
  remainingQty: string
  mark: Readonly<{ price: string; observedAt: string }> | null
}>): Readonly<{ unrealizedPnl: TradeUnrealizedPnl; reasons: readonly ReasonCode[] }> {
  const unavailable = (asset: string | null): TradeUnrealizedPnl => ({
    asset, amount: null, markPrice: null, observedAt: null, availability: 'unavailable', source: null
  })
  if (input.marketKind === 'spot') {
    return {
      unrealizedPnl: {
        asset: null, amount: null, markPrice: null, observedAt: null,
        availability: 'not-applicable', source: null
      },
      reasons: []
    }
  }
  if (input.needsReview) return { unrealizedPnl: unavailable(null), reasons: [] }
  if (input.isClosed) {
    return {
      unrealizedPnl: {
        asset: input.pnlAsset, amount: null, markPrice: null, observedAt: null,
        availability: 'not-applicable', source: null
      },
      reasons: []
    }
  }
  if (input.pnlAsset === null) return { unrealizedPnl: unavailable(null), reasons: [] }
  if (input.mark === null || input.entryPrice === null) {
    return { unrealizedPnl: unavailable(input.pnlAsset), reasons: ['missing-field'] }
  }
  const positive = input.direction === 'long' || input.direction === 'net-long'
  const perUnit = positive
    ? subtractMoney(input.mark.price, input.entryPrice)
    : subtractMoney(input.entryPrice, input.mark.price)
  return {
    unrealizedPnl: {
      asset: input.pnlAsset,
      amount: multiplyMoney(perUnit, input.remainingQty),
      markPrice: input.mark.price,
      observedAt: input.mark.observedAt,
      availability: 'available',
      source: 'computed-from-mark'
    },
    reasons: []
  }
}

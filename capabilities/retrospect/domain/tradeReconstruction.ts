/**
 * 单连接内交易重建（技术设计 §4.3，B3-1）：纯函数，不读库、不调网络。
 *
 * - 只在同一连接、同一交易所、同一账户范围、同一标的（+ 持仓方向）内重建，不跨所；
 * - 开/加/减/部分平/平/反手；双向持仓互不抵消；
 * - 已实现与未实现分列，手续费/资金费分列，未归属收入单列；
 * - 歧义（窗口跨越、缺字段、交易所已实现对不上）→ `needs-review`，不给盈亏结论。
 */
import type {
  ExecutionRecord,
  ReconstructionInput,
  ReconstructionResult,
  Trade,
  TradeExecutionLink,
  TradeLinkRole,
  TradeRealizedPnl,
  TradeVersion
} from '../contracts/tradeLedger'
import type { Availability, ReasonCode } from '../contracts/states'
import {
  addMoney, compareMoney, isMoney, multiplyMoney, normalizeMoney, subtractMoney
} from './money'
import { digest, divideDecimal } from './tradeDecimal'
import { attributeIncome, unassignedIncomeInTradeWindow } from './tradeIncomeAttribution'

type Group = Readonly<{
  connectionId: string
  exchangeId: string
  accountScope: string
  marketKind: 'spot' | 'derivative'
  nativeInstrumentId: string
  instrumentId: string | null
  positionSide: 'long' | 'short' | 'both'
}>

type Draft = {
  key: Group
  tradeId: string
  direction: Trade['direction']
  firstExecutionId: string
  firstExecutionAt: string
  lastExecutionAt: string
  openedAt: string
  closedAt: string | null
  openedQty: string
  closedQty: string
  remainingQty: string
  openedCost: string
  exitValue: string
  fees: Array<{ amount: string | null; asset: string | null }>
  links: TradeExecutionLink[]
  reportMismatch: boolean
  needsReview: boolean
  reviewReasons: Set<ReasonCode>
  extraReasons: Set<ReasonCode>
  orphan: boolean
  broken: boolean
}

function lifecycleRef(draft: Draft) {
  return {
    tradeId: draft.tradeId,
    connectionId: draft.key.connectionId,
    exchangeId: draft.key.exchangeId,
    accountScope: draft.key.accountScope,
    marketKind: draft.key.marketKind,
    nativeInstrumentId: draft.key.nativeInstrumentId,
    instrumentId: draft.key.instrumentId,
    positionSide: draft.key.positionSide,
    direction: draft.direction,
    openedAt: draft.openedAt,
    closedAt: draft.closedAt,
    needsReview: draft.needsReview,
    orphan: draft.orphan
  }
}

function groupOf(execution: ExecutionRecord): Group | null {
  if (execution.positionSide === 'unknown') return null
  return {
    connectionId: execution.connectionId,
    exchangeId: execution.exchangeId,
    accountScope: execution.accountScope,
    marketKind: execution.marketKind,
    nativeInstrumentId: execution.nativeInstrumentId,
    instrumentId: execution.instrumentId,
    positionSide: execution.positionSide
  }
}

function isUsable(execution: ExecutionRecord): boolean {
  return execution.side !== 'unknown'
    && execution.baseQuantity !== null && isMoney(execution.baseQuantity)
    && compareMoney(execution.baseQuantity, '0') > 0
    && execution.price !== null && isMoney(execution.price)
}

function newDraft(
  group: Group, execution: ExecutionRecord, direction: Trade['direction'], kind: 'normal' | 'orphan' | 'broken',
  identitySuffix: string
): Draft {
  const tradeId = `tr_${digest([
    group.connectionId, group.exchangeId, group.accountScope, group.marketKind,
    group.nativeInstrumentId, group.instrumentId, group.positionSide, execution.executionId, identitySuffix
  ])}`
  return {
    key: group,
    tradeId,
    direction,
    firstExecutionId: execution.executionId,
    firstExecutionAt: execution.occurredAt,
    lastExecutionAt: execution.occurredAt,
    openedAt: execution.occurredAt,
    closedAt: null,
    openedQty: kind === 'normal' ? '0' : execution.baseQuantity ?? '0',
    closedQty: kind === 'normal' ? '0' : execution.baseQuantity ?? '0',
    remainingQty: '0',
    openedCost: '0',
    exitValue: '0',
    fees: [],
    links: [],
    reportMismatch: false,
    needsReview: kind !== 'normal',
    reviewReasons: new Set<ReasonCode>(kind === 'broken' ? ['missing-field'] : []),
    extraReasons: new Set<ReasonCode>(),
    orphan: kind === 'orphan',
    broken: kind === 'broken'
  }
}

function pushFee(draft: Draft, execution: ExecutionRecord): void {
  draft.fees.push({ amount: execution.fee, asset: execution.feeAsset })
}

/** 反手成交的手续费按平/开数量比例分给两段，避免同一笔手续费重复计入。 */
function splitFee(execution: ExecutionRecord, partQty: string): { amount: string | null; asset: string | null } {
  if (execution.fee === null || !isMoney(execution.fee) || execution.baseQuantity === null) {
    return { amount: null, asset: execution.feeAsset }
  }
  const allocated = multiplyMoney(divideDecimal(execution.fee, execution.baseQuantity), partQty)
  return { amount: normalizeMoney(allocated), asset: execution.feeAsset }
}

function openPart(draft: Draft, execution: ExecutionRecord, qty: string, role: TradeLinkRole): void {
  draft.openedQty = addMoney(draft.openedQty, qty)
  draft.openedCost = addMoney(draft.openedCost, multiplyMoney(qty, execution.price ?? '0'))
  draft.remainingQty = addMoney(draft.remainingQty, qty)
  draft.lastExecutionAt = execution.occurredAt
  draft.links.push({
    tradeId: draft.tradeId, executionId: execution.executionId, role,
    baseQuantity: qty, price: execution.price, occurredAt: execution.occurredAt
  })
}

function reducePart(draft: Draft, execution: ExecutionRecord, qty: string, role: TradeLinkRole): string {
  const entry = divideDecimal(draft.openedCost, draft.openedQty)
  const gross = draft.direction === 'long' || draft.direction === 'net-long'
    ? multiplyMoney(subtractMoney(execution.price ?? '0', entry), qty)
    : multiplyMoney(subtractMoney(entry, execution.price ?? '0'), qty)
  if (execution.realizedPnl !== null && isMoney(execution.realizedPnl) && !draft.needsReview) {
    if (compareMoney(normalizeMoney(execution.realizedPnl), normalizeMoney(gross)) !== 0) draft.reportMismatch = true
  }
  draft.closedQty = addMoney(draft.closedQty, qty)
  draft.remainingQty = subtractMoney(draft.remainingQty, qty)
  draft.exitValue = addMoney(draft.exitValue, multiplyMoney(qty, execution.price ?? '0'))
  draft.lastExecutionAt = execution.occurredAt
  draft.links.push({
    tradeId: draft.tradeId, executionId: execution.executionId, role,
    baseQuantity: qty, price: execution.price, occurredAt: execution.occurredAt
  })
  if (compareMoney(draft.remainingQty, '0') === 0) draft.closedAt = execution.occurredAt
  return gross
}

function finalizeRealized(draft: Draft, unassignedInWindow: boolean): TradeRealizedPnl {
  if (draft.needsReview || draft.orphan) {
    return {
      asset: null, gross: null, fees: null, funding: null, net: null,
      availability: 'missing', source: null
    }
  }
  const zeroClosed = compareMoney(draft.closedQty, '0') === 0
  const assets = new Set<string>()
  for (const fee of draft.fees) if (fee.asset !== null) assets.add(fee.asset)
  const asset = assets.size === 1 ? [...assets][0] ?? null : null
  if (zeroClosed) {
    return {
      asset, gross: null, fees: null, funding: null, net: null,
      availability: 'not-applicable', source: null
    }
  }
  const gross = draft.direction === 'long' || draft.direction === 'net-long'
    ? subtractMoney(draft.exitValue, multiplyMoney(divideDecimal(draft.openedCost, draft.openedQty), draft.closedQty))
    : subtractMoney(multiplyMoney(divideDecimal(draft.openedCost, draft.openedQty), draft.closedQty), draft.exitValue)
  let fees: string | null = '0'
  for (const fee of draft.fees) {
    if (fee.amount === null || !isMoney(fee.amount) || fee.asset === null) {
      fees = null
      draft.extraReasons.add('missing-field')
      break
    }
    if (asset === null || fee.asset !== asset) {
      fees = null
      draft.extraReasons.add('mixed-settlement-unit')
      break
    }
    fees = addMoney(fees, fee.amount)
  }
  if (unassignedInWindow) {
    draft.extraReasons.add('missing-field')
    return { asset, gross, fees, funding: null, net: null, availability: 'missing', source: 'reconstructed' }
  }
  return {
    asset, gross, fees, funding: '0', net: null,
    availability: fees === null ? 'missing' : 'available', source: 'reconstructed'
  }
}

export function reconstructTrades(input: ReconstructionInput): ReconstructionResult {
  const seen = new Set<string>()
  const executions = input.executions
    .filter((execution) => {
      if (seen.has(execution.executionId)) return false
      seen.add(execution.executionId)
      return true
    })
    .slice()
    .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt)
      || left.executionId.localeCompare(right.executionId))

  const drafts: Draft[] = []
  const openByKey = new Map<string, Draft>()
  const reasons = new Set<ReasonCode>()

  for (const execution of executions) {
    const group = groupOf(execution)
    if (group === null || !isUsable(execution)) {
      const fallback: Group = group ?? {
        connectionId: execution.connectionId, exchangeId: execution.exchangeId,
        accountScope: execution.accountScope, marketKind: execution.marketKind,
        nativeInstrumentId: execution.nativeInstrumentId, instrumentId: execution.instrumentId,
        positionSide: 'both'
      }
      const draft = newDraft(fallback, execution, 'unknown', 'broken', 'broken')
      draft.links.push({
        tradeId: draft.tradeId, executionId: execution.executionId, role: 'open',
        baseQuantity: execution.baseQuantity, price: execution.price, occurredAt: execution.occurredAt
      })
      drafts.push(draft)
      reasons.add('missing-field')
      continue
    }
    const key = [
      group.connectionId, group.exchangeId, group.accountScope, group.marketKind,
      group.nativeInstrumentId, group.instrumentId ?? '', group.positionSide
    ].join('|')
    const quantity = execution.baseQuantity as string
    let current = openByKey.get(key) ?? null
    if (current !== null && current.closedAt !== null) {
      openByKey.delete(key)
      current = null
    }
    const openingSide = group.positionSide === 'long' ? 'buy' : group.positionSide === 'short' ? 'sell' : null
    const isOpen = openingSide !== null
      ? execution.side === openingSide
      : current === null
        ? true
        : (current.direction === 'net-long' ? execution.side === 'buy' : execution.side === 'sell')

    if (current === null) {
      if (!isOpen) {
        const direction: Trade['direction'] = group.positionSide === 'both'
          ? (execution.side === 'buy' ? 'net-short' : 'net-long')
          : group.positionSide
        const orphan = newDraft(group, execution, direction, 'orphan', 'orphan')
        orphan.orphan = true
        orphan.closedAt = execution.occurredAt
        orphan.links.push({
          tradeId: orphan.tradeId, executionId: execution.executionId, role: 'reduce',
          baseQuantity: quantity, price: execution.price, occurredAt: execution.occurredAt
        })
        orphan.reviewReasons.add('history-window-truncated')
        drafts.push(orphan)
        reasons.add('history-window-truncated')
        continue
      }
      const direction: Trade['direction'] = group.positionSide === 'both'
        ? (execution.side === 'buy' ? 'net-long' : 'net-short')
        : group.positionSide
      const draft = newDraft(group, execution, direction, 'normal', 'open')
      openPart(draft, execution, quantity, 'open')
      pushFee(draft, execution)
      drafts.push(draft)
      openByKey.set(key, draft)
      continue
    }

    if (isOpen) {
      openPart(current, execution, quantity, 'add')
      pushFee(current, execution)
      continue
    }

    // 减仓：可能部分平、全平，或在净持仓模式下反手。
    const reduceQty = compareMoney(quantity, current.remainingQty) <= 0 ? quantity : current.remainingQty
    const leftover = compareMoney(quantity, current.remainingQty) > 0
      ? subtractMoney(quantity, current.remainingQty) : '0'
    const closes = compareMoney(reduceQty, current.remainingQty) === 0
    const reduceRole: TradeLinkRole = leftover !== '0'
      ? (group.positionSide === 'both' ? 'reverse-close' : 'close')
      : closes ? 'close' : 'reduce'
    reducePart(current, execution, reduceQty, reduceRole)
    if (leftover === '0') {
      pushFee(current, execution)
    } else if (group.positionSide === 'both') {
      current.fees.push(splitFee(execution, reduceQty))
      const reverseGroup: Group = { ...group, positionSide: 'both' }
      const direction: Trade['direction'] = current.direction === 'net-long' ? 'net-short' : 'net-long'
      const next = newDraft(reverseGroup, execution, direction, 'normal', 'reverse')
      next.fees.push(splitFee(execution, leftover))
      openPart(next, execution, leftover, 'reverse-open')
      drafts.push(next)
      openByKey.set(key, next)
    } else {
      current.fees.push(splitFee(execution, reduceQty))
      current.needsReview = true
      current.reviewReasons.add('missing-execution')
      reasons.add('missing-execution')
      openByKey.delete(key)
    }
    if (current.reportMismatch) {
      current.needsReview = true
      current.reviewReasons.add('realized-pnl-divergence')
      reasons.add('realized-pnl-divergence')
    }
  }

  const attribution = attributeIncome(drafts.map(lifecycleRef), input.incomeEntries, input.now)
  const { assignments: incomeAssignments, priorityLinks: incomeLinks, unassignedIncome, fundingByTrade } = attribution

  const versions: TradeVersion[] = []
  const trades: Trade[] = drafts.map((draft) => {
    const fundingEntries = fundingByTrade.get(draft.tradeId) ?? []
    const fundingAssets = new Set(fundingEntries.map((item) => item.asset))
    const unassignedInWindow = unassignedIncomeInTradeWindow(lifecycleRef(draft), unassignedIncome, input.now)
    const realized = finalizeRealized(draft, unassignedInWindow)
    const fundingAsset = fundingEntries.length === 0
      ? '0'
      : fundingAssets.size === 1 && realized.asset !== null && fundingAssets.has(realized.asset)
        ? fundingEntries.reduce((sum, entry) => addMoney(sum, entry.amount as string), '0')
        : null
    if (fundingAsset === null && realized.gross !== null) draft.extraReasons.add('missing-field')
    const realizedPnl = recoverFunding(draft, realized, fundingAsset)
    const open = draft.closedAt === null && !draft.needsReview && !draft.orphan
    let unrealized = {
      asset: realized.asset, amount: null as string | null, markPrice: null as string | null,
      observedAt: null as string | null, availability: 'not-applicable' as Availability,
      source: null as 'computed-from-mark' | null
    }
    if (open) {
      const mark = input.marks?.find((item) =>
        item.accountScope === draft.key.accountScope && item.marketKind === draft.key.marketKind
        && item.nativeInstrumentId === draft.key.nativeInstrumentId
        && (item.instrumentId === draft.key.instrumentId || draft.key.instrumentId === null))
      const entryPrice = divideDecimal(draft.openedCost, draft.openedQty)
      if (mark === undefined || realized.asset === null) {
        unrealized = { ...unrealized, availability: 'missing' }
        draft.extraReasons.add('missing-field')
      } else {
        const positive = draft.direction === 'long' || draft.direction === 'net-long'
        const perUnit = positive
          ? subtractMoney(mark.price, entryPrice) : subtractMoney(entryPrice, mark.price)
        unrealized = {
          asset: realized.asset,
          amount: multiplyMoney(perUnit, draft.remainingQty),
          markPrice: mark.price, observedAt: mark.observedAt,
          availability: 'available', source: 'computed-from-mark'
        }
      }
    }
    const reviewReasons = [...draft.reviewReasons]
    const extraReasons = [...draft.extraReasons]
    const allReasons = [...new Set<ReasonCode>([...reviewReasons, ...extraReasons])]
    const needsReview = draft.needsReview || reviewReasons.length > 0
    const status: Trade['status'] = needsReview ? 'needs-review' : draft.closedAt === null ? 'open' : 'closed'
    for (const reason of allReasons) reasons.add(reason)
    const entryPrice = draft.openedQty === '0' ? null : normalizeMoney(divideDecimal(draft.openedCost, draft.openedQty))
    const exitPrice = draft.closedQty === '0' ? null : normalizeMoney(divideDecimal(draft.exitValue, draft.closedQty))
    const identity: Omit<Trade, 'version' | 'latestVersionId'> = {
      tradeId: draft.tradeId,
      connectionId: draft.key.connectionId,
      exchangeId: draft.key.exchangeId,
      accountScope: draft.key.accountScope,
      instrumentId: draft.key.instrumentId ?? draft.key.nativeInstrumentId,
      nativeInstrumentId: draft.key.nativeInstrumentId,
      positionSide: draft.key.positionSide,
      direction: draft.direction,
      status,
      openedAt: draft.openedAt,
      closedAt: draft.closedAt,
      firstExecutionAt: draft.firstExecutionAt,
      lastExecutionAt: draft.lastExecutionAt,
      quantities: draft.broken
        ? { opened: null, closed: null, remaining: null }
        : draft.orphan
          ? { opened: null, closed: draft.closedQty, remaining: null }
          : { opened: draft.openedQty, closed: draft.closedQty, remaining: draft.remainingQty },
      entryPrice: draft.needsReview ? null : entryPrice,
      exitPrice: draft.needsReview ? null : exitPrice,
      realizedPnl,
      unrealizedPnl: unrealized,
      reliability: needsReview ? 'needs-review'
        : allReasons.length > 0 ? 'incomplete' : 'confirmed',
      reconstructionStatus: needsReview ? 'needs-review' : 'ok',
      reasonCodes: allReasons
    }
    const versionId = `tv_${digest([draft.tradeId, '1', JSON.stringify(identity)])}`
    const trade: Trade = { ...identity, version: 1, latestVersionId: versionId }
    versions.push(Object.freeze({ versionId, tradeId: draft.tradeId, version: 1, createdAt: input.now, snapshot: trade }))
    return trade
  })

  return {
    trades,
    versions,
    executionLinks: drafts.flatMap((draft) => draft.links),
    incomeLinks,
    assignments: incomeAssignments,
    unassignedIncome,
    reasonCodes: [...reasons]
  }
}

function recoverFunding(draft: Draft, realized: TradeRealizedPnl, funding: string | null): TradeRealizedPnl {
  if (realized.availability !== 'available' && realized.availability !== 'missing') return realized
  if (realized.gross === null) return realized
  if (funding === null) {
    return { ...realized, funding: null, net: null, availability: 'missing' }
  }
  if (realized.fees === null) {
    return { ...realized, funding, net: null, availability: 'missing' }
  }
  return { ...realized, funding, net: addMoney(subtractMoney(realized.gross, realized.fees), funding) }
}

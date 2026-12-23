/**
 * 单连接内交易重建（技术设计 §4.3 + B3-1 审核补记）：纯函数，不读库、不调网络。
 *
 * - 只在同一连接、同一交易所、同一账户范围、同一标的（+ 持仓方向）内重建，不跨所；
 * - 开/加/减/部分平/平/反手；双向持仓互不抵消；现货强制长仓语义；
 * - `windowStart` 生效：窗口前已平仓历史不重建；窗口前开仓、仍未平/窗口内平仓 → needs-review；
 * - 已实现/未实现、手续费/资金费/其他收入分列，盈亏资产取成交的计价/结算资产；
 * - 歧义（窗口跨越、缺字段、收入无法归属、交易所已实现对不上）→ `needs-review`，不给盈亏结论。
 */
import type {
  ExecutionRecord,
  ReconstructionInput,
  ReconstructionResult,
  Trade,
  TradeExecutionLink,
  TradeLinkRole,
  TradeVersion
} from '../contracts/tradeLedger'
import type { ReasonCode } from '../contracts/states'
import {
  addMoney, compareMoney, isMoney, multiplyMoney, normalizeMoney, subtractMoney
} from './money'
import { digest, divideDecimal } from './tradeDecimal'
import { attributeIncome, type TradeLifecycleRef } from './tradeIncomeAttribution'
import {
  buildRealizedPnl, buildUnrealizedPnl, resolvePnlAsset,
  type ExecutionAssetPair, type FeeEntry
} from './tradePnl'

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
  fees: FeeEntry[]
  assets: ExecutionAssetPair[]
  links: TradeExecutionLink[]
  reportMismatch: boolean
  needsReview: boolean
  reviewReasons: Set<ReasonCode>
  extraReasons: Set<ReasonCode>
  orphan: boolean
  broken: boolean
}

function lifecycleRef(draft: Draft): TradeLifecycleRef {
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
  if (execution.marketKind === 'spot') {
    return {
      connectionId: execution.connectionId,
      exchangeId: execution.exchangeId,
      accountScope: execution.accountScope,
      marketKind: execution.marketKind,
      nativeInstrumentId: execution.nativeInstrumentId,
      instrumentId: execution.instrumentId,
      positionSide: 'long'
    }
  }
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
    openedQty: kind === 'normal' ? '0' : '0',
    closedQty: '0',
    remainingQty: '0',
    openedCost: '0',
    exitValue: '0',
    fees: [],
    assets: [],
    links: [],
    reportMismatch: false,
    needsReview: kind !== 'normal',
    reviewReasons: new Set<ReasonCode>(kind === 'broken' ? ['missing-field'] : []),
    extraReasons: new Set<ReasonCode>(),
    orphan: kind === 'orphan',
    broken: kind === 'broken'
  }
}

function noteAsset(draft: Draft, execution: ExecutionRecord): void {
  draft.assets.push({ quoteAsset: execution.quoteAsset, realizedPnlAsset: execution.realizedPnlAsset })
}

function pushFee(draft: Draft, execution: ExecutionRecord): void {
  draft.fees.push({ amount: execution.fee, asset: execution.feeAsset })
}

/** 反手成交的手续费按平/开数量比例分给两段，避免同一笔手续费重复计入。 */
function splitFee(execution: ExecutionRecord, partQty: string): FeeEntry {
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
  noteAsset(draft, execution)
  draft.links.push({
    tradeId: draft.tradeId, executionId: execution.executionId, role,
    baseQuantity: qty, price: execution.price, occurredAt: execution.occurredAt
  })
}

function reducePart(
  draft: Draft, execution: ExecutionRecord, qty: string, role: TradeLinkRole, compareRealized: boolean
): void {
  const entry = divideDecimal(draft.openedCost, draft.openedQty)
  const gross = draft.direction === 'long' || draft.direction === 'net-long'
    ? multiplyMoney(subtractMoney(execution.price ?? '0', entry), qty)
    : multiplyMoney(subtractMoney(entry, execution.price ?? '0'), qty)
  if (compareRealized && execution.realizedPnl !== null && isMoney(execution.realizedPnl) && !draft.needsReview) {
    if (compareMoney(normalizeMoney(execution.realizedPnl), normalizeMoney(gross)) !== 0) draft.reportMismatch = true
  }
  draft.closedQty = addMoney(draft.closedQty, qty)
  draft.remainingQty = subtractMoney(draft.remainingQty, qty)
  draft.exitValue = addMoney(draft.exitValue, multiplyMoney(qty, execution.price ?? '0'))
  draft.lastExecutionAt = execution.occurredAt
  noteAsset(draft, execution)
  draft.links.push({
    tradeId: draft.tradeId, executionId: execution.executionId, role,
    baseQuantity: qty, price: execution.price, occurredAt: execution.occurredAt
  })
  if (compareMoney(draft.remainingQty, '0') === 0) draft.closedAt = execution.occurredAt
}

function orphanTrade(
  group: Group, execution: ExecutionRecord, direction: Trade['direction'], quantity: string
): Draft {
  const orphan = newDraft(group, execution, direction, 'orphan', 'orphan')
  orphan.closedAt = execution.occurredAt
  orphan.closedQty = quantity
  noteAsset(orphan, execution)
  orphan.links.push({
    tradeId: orphan.tradeId, executionId: execution.executionId, role: 'reduce',
    baseQuantity: quantity, price: execution.price, occurredAt: execution.occurredAt
  })
  orphan.reviewReasons.add('history-window-truncated')
  return orphan
}

function nonZeroReportedPnl(execution: ExecutionRecord): boolean {
  return execution.realizedPnl !== null && isMoney(execution.realizedPnl)
    && compareMoney(normalizeMoney(execution.realizedPnl), '0') !== 0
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
        positionSide: execution.marketKind === 'spot' ? 'long' : 'both'
      }
      const draft = newDraft(fallback, execution, 'unknown', 'broken', 'broken')
      draft.links.push({
        tradeId: draft.tradeId, executionId: execution.executionId, role: 'open',
        baseQuantity: execution.baseQuantity, price: execution.price, occurredAt: execution.occurredAt
      })
      drafts.push(draft)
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
        drafts.push(orphanTrade(group, execution, direction, quantity))
        continue
      }
      if (group.positionSide === 'both' && nonZeroReportedPnl(execution)) {
        // 单向合约无持仓却收到交易所非零已实现盈亏：在平窗口前仓位，不伪造反向开仓。
        const direction: Trade['direction'] = execution.side === 'buy' ? 'net-short' : 'net-long'
        drafts.push(orphanTrade(group, execution, direction, quantity))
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

    // 减仓：部分平、全平，或净持仓合约反手；现货/单向超卖不新建空仓。
    const reduceQty = compareMoney(quantity, current.remainingQty) <= 0 ? quantity : current.remainingQty
    const leftover = compareMoney(quantity, current.remainingQty) > 0
      ? subtractMoney(quantity, current.remainingQty) : '0'
    const closes = compareMoney(reduceQty, current.remainingQty) === 0
    const canReverse = leftover !== '0' && group.positionSide === 'both' && group.marketKind !== 'spot'
    const reduceRole: TradeLinkRole = canReverse ? 'reverse-close' : closes ? 'close' : 'reduce'
    reducePart(current, execution, reduceQty, reduceRole, leftover === '0')
    if (leftover === '0') {
      pushFee(current, execution)
    } else if (canReverse) {
      current.fees.push(splitFee(execution, reduceQty))
      const direction: Trade['direction'] = current.direction === 'net-long' ? 'net-short' : 'net-long'
      const next = newDraft({ ...group, positionSide: 'both' }, execution, direction, 'normal', 'reverse')
      next.fees.push(splitFee(execution, leftover))
      openPart(next, execution, leftover, 'reverse-open')
      drafts.push(next)
      openByKey.set(key, next)
    } else {
      current.fees.push(splitFee(execution, reduceQty))
      current.needsReview = true
      current.reviewReasons.add('missing-execution')
      openByKey.delete(key)
    }
    if (current.reportMismatch) {
      current.needsReview = true
      current.reviewReasons.add('realized-pnl-divergence')
    }
  }

  // 窗口边界按市场：derivative 截断窗口前已平仓历史并标记窗口前开仓；spot 窗口为 null 时不截断。
  const windowOf = (draft: Draft): string | null => input.windows[draft.key.marketKind]
  const inWindow = drafts.filter((draft) => {
    const windowStart = windowOf(draft)
    return windowStart === null || !(draft.closedAt !== null && draft.lastExecutionAt < windowStart)
  })
  for (const draft of inWindow) {
    const windowStart = windowOf(draft)
    if (windowStart !== null && draft.firstExecutionAt < windowStart) {
      draft.needsReview = true
      draft.reviewReasons.add('history-window-truncated')
      reasons.add('history-window-truncated')
    }
  }

  const attribution = attributeIncome(inWindow.map(lifecycleRef), input.incomeEntries, input.windows, input.now)
  for (const draft of inWindow) {
    for (const reason of attribution.windowReasonsByTrade.get(draft.tradeId) ?? []) {
      draft.needsReview = true
      draft.reviewReasons.add(reason)
    }
  }

  const versions: TradeVersion[] = []
  const trades: Trade[] = inWindow.map((draft) => {
    const needsReview = draft.needsReview || draft.reviewReasons.size > 0
    const assetInfo = resolvePnlAsset(draft.assets)
    const entryPrice = draft.openedQty === '0' ? null : normalizeMoney(divideDecimal(draft.openedCost, draft.openedQty))
    const exitPrice = draft.closedQty === '0' ? null : normalizeMoney(divideDecimal(draft.exitValue, draft.closedQty))
    const realized = buildRealizedPnl({
      needsReview,
      direction: draft.direction,
      pnlAsset: assetInfo.asset,
      assetReason: assetInfo.reason,
      entryPrice,
      closedQty: draft.closedQty,
      exitValue: draft.exitValue,
      fees: draft.fees,
      fundingEntries: attribution.fundingByTrade.get(draft.tradeId) ?? [],
      otherIncomeEntries: attribution.otherIncomeByTrade.get(draft.tradeId) ?? []
    })
    for (const reason of realized.reasons) draft.extraReasons.add(reason)
    const mark = needsReview || draft.closedAt !== null || draft.key.marketKind === 'spot' ? null : (input.marks ?? []).find((item) =>
      item.accountScope === draft.key.accountScope && item.marketKind === draft.key.marketKind
      && item.nativeInstrumentId === draft.key.nativeInstrumentId
      && (item.instrumentId === draft.key.instrumentId || draft.key.instrumentId === null)) ?? null
    const unrealized = buildUnrealizedPnl({
      marketKind: draft.key.marketKind,
      needsReview,
      isClosed: draft.closedAt !== null,
      direction: draft.direction,
      pnlAsset: assetInfo.asset,
      entryPrice,
      remainingQty: draft.remainingQty,
      mark: mark === null ? null : { price: mark.price, observedAt: mark.observedAt }
    })
    for (const reason of unrealized.reasons) draft.extraReasons.add(reason)
    const allReasons = [...new Set<ReasonCode>([...draft.reviewReasons, ...draft.extraReasons])]
    const finalNeedsReview = needsReview || draft.reviewReasons.size > 0
    const status: Trade['status'] = finalNeedsReview ? 'needs-review' : draft.closedAt === null ? 'open' : 'closed'
    for (const reason of allReasons) reasons.add(reason)
    const identity: Omit<Trade, 'version' | 'latestVersionId'> = {
      tradeId: draft.tradeId,
      connectionId: draft.key.connectionId,
      exchangeId: draft.key.exchangeId,
      marketKind: draft.key.marketKind,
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
      entryPrice: finalNeedsReview ? null : entryPrice,
      exitPrice: finalNeedsReview ? null : exitPrice,
      realizedPnl: realized.realizedPnl,
      unrealizedPnl: unrealized.unrealizedPnl,
      reliability: finalNeedsReview ? 'needs-review'
        : allReasons.length > 0 ? 'incomplete' : 'confirmed',
      reconstructionStatus: finalNeedsReview ? 'needs-review' : 'ok',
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
    executionLinks: inWindow.flatMap((draft) => draft.links),
    incomeLinks: attribution.incomeLinks,
    assignments: attribution.assignments,
    unassignedIncome: attribution.unassignedIncome,
    reasonCodes: [...reasons]
  }
}

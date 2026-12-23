/**
 * 交易页签的纯展示模型（B3-4）：过滤/分组/状态与原因的人话映射，不存取数、不造数。
 * 交易事实全部来自 listTrades/getTradeDetail 读口。
 */
import type { ExchangeSlotView } from '../../contracts/connectionState'
import type { Trade } from '../../contracts/tradeLedger'
import { formatMoney, formatQuantity } from '../format/retrospectDisplayFormat'

export type TradeStatusFilter = 'open' | 'closed' | 'needsReview'
export type TradeUiMarketFilter = 'all' | 'spot' | 'derivative'
export type TradeTimeFilter = 'all' | '7d' | '30d'
export type TradeExchangeFilter = string

export type TradeFilterState = Readonly<{
  status: TradeStatusFilter
  exchange: TradeExchangeFilter
  market: TradeUiMarketFilter
  pair: string
  time: TradeTimeFilter
}>

export const DEFAULT_TRADE_FILTERS: TradeFilterState = Object.freeze({
  status: 'open', exchange: 'all', market: 'all', pair: 'all', time: 'all'
})

export function needsReview(trade: Trade): boolean {
  return trade.status === 'needs-review' || trade.reconstructionStatus === 'needs-review'
    || trade.reliability === 'needs-review'
}

export function statusKeyOf(trade: Trade): string {
  if (needsReview(trade)) return 'retrospect.trades.status.needsReview'
  return trade.status === 'open' ? 'retrospect.trades.status.open' : 'retrospect.trades.status.closed'
}

export function statusToneOf(trade: Trade): 'warn' | 'info' | 'muted' {
  if (needsReview(trade)) return 'warn'
  return trade.status === 'open' ? 'info' : 'muted'
}

export type TradeStatusCounts = Readonly<Record<TradeStatusFilter, number>>

/** 按 needs-review / open / closed 互斥分档统计（只用于状态空态的原因行文字）。 */
export function statusCountsOf(trades: readonly Trade[]): TradeStatusCounts {
  const counts = { open: 0, closed: 0, needsReview: 0 }
  for (const trade of trades) {
    if (needsReview(trade)) counts.needsReview += 1
    else if (trade.status === 'open') counts.open += 1
    else counts.closed += 1
  }
  return counts
}

const STATUS_KEYS: Readonly<Record<TradeStatusFilter, string>> = {
  open: 'retrospect.trades.status.open',
  closed: 'retrospect.trades.status.closed',
  needsReview: 'retrospect.trades.status.needsReview'
}

/** 当前状态以外仍有记录的状态摘要（如「已平仓 6 笔、需核对 1 笔」）；都没有则 null。 */
export function otherStatusSummary(
  t: (key: string, params?: Readonly<Record<string, string | number>>) => string,
  counts: TradeStatusCounts,
  current: TradeStatusFilter
): string | null {
  const order: readonly TradeStatusFilter[] = ['open', 'closed', 'needsReview']
  const parts = order
    .filter((status) => status !== current && counts[status] > 0)
    .map((status) => t('retrospect.trades.statusCount', { status: t(STATUS_KEYS[status]), n: counts[status] }))
  return parts.length === 0 ? null : parts.join(t('retrospect.settings.listSeparator'))
}

export function directionKeyOf(trade: Trade): string {
  if (trade.direction === 'long' || trade.direction === 'net-long') return 'retrospect.portfolio.sideLong'
  if (trade.direction === 'short' || trade.direction === 'net-short') return 'retrospect.portfolio.sideShort'
  return 'retrospect.portfolio.unavailable'
}

export function marketLabelOf(
  t: (key: string) => string,
  trade: Pick<Trade, 'marketKind' | 'exchangeId'>
): string {
  if (trade.marketKind === 'spot') return t('retrospect.trades.market.spot')
  const key = `retrospect.portfolio.market.contract.${trade.exchangeId}`
  const text = t(key)
  return text === key ? t('retrospect.trades.market.contract') : text
}

/** 需核对的人话原因（不印内部原因码）：现货更早成交不可取回 vs 合约窗口跨越。 */
export function reviewReasonKeyOf(trade: Trade): string {
  const reasons = trade.reasonCodes
  const hasHistoryGap = reasons.includes('history-window-truncated') || reasons.includes('missing-execution')
  if (trade.marketKind === 'spot' && hasHistoryGap) return 'retrospect.trades.reason.historyUnavailable'
  if (trade.marketKind === 'derivative' && reasons.includes('history-window-truncated')) {
    return 'retrospect.trades.reason.window'
  }
  if (reasons.includes('realized-pnl-divergence')) return 'retrospect.trades.reason.pnlMismatch'
  return 'retrospect.trades.reason.generic'
}

export function isEarlySpotGap(trade: Trade): boolean {
  return trade.marketKind === 'spot' && needsReview(trade)
    && (trade.reasonCodes.includes('history-window-truncated') || trade.reasonCodes.includes('missing-execution'))
}

/** 可列交易的连接：已配置、已启用、交易同步开启且当前可用（失败/权限不足只提示原因、不列旧表）。 */
export function usableConnectionIds(slots: readonly ExchangeSlotView[]): ReadonlySet<string> {
  return new Set(slots.flatMap((slot) =>
    slot.connectionId !== null && slot.hasCredentials && slot.enabled && slot.tradeSyncEnabled
      && slot.status === 'ready'
      ? [slot.connectionId] : []))
}

export function configuredSlots(slots: readonly ExchangeSlotView[]): readonly ExchangeSlotView[] {
  return slots.filter((slot) => slot.connectionId !== null || slot.hasCredentials)
}

export function excludedReasonKeyOf(slot: ExchangeSlotView): string | null {
  if (slot.connectionId === null || !slot.hasCredentials) {
    return slot.connectionId === null
      ? 'retrospect.trades.excluded.failed'
      : 'retrospect.trades.excluded.cleared'
  }
  if (!slot.enabled) return 'retrospect.trades.excluded.disabled'
  if (!slot.tradeSyncEnabled) return 'retrospect.trades.excluded.tradeSyncOff'
  if (slot.status === 'failed') return 'retrospect.trades.excluded.failed'
  if (slot.status !== 'ready') return 'retrospect.trades.excluded.failed'
  return null
}

export function lastActivityIso(trade: Trade): string {
  return trade.closedAt ?? trade.lastExecutionAt ?? trade.openedAt
}

export function filterTrades(
  trades: readonly Trade[],
  filters: TradeFilterState,
  nowMs: number
): readonly Trade[] {
  const cutoff = filters.time === 'all'
    ? null
    : nowMs - (filters.time === '7d' ? 7 : 30) * 24 * 60 * 60 * 1_000
  return trades.filter((trade) => {
    if (filters.status === 'open' && (trade.status !== 'open' || needsReview(trade))) return false
    if (filters.status === 'closed' && (trade.status !== 'closed' || needsReview(trade))) return false
    if (filters.status === 'needsReview' && !needsReview(trade)) return false
    if (filters.exchange !== 'all' && trade.exchangeId !== filters.exchange) return false
    if (filters.market !== 'all' && trade.marketKind !== filters.market) return false
    if (filters.pair !== 'all' && trade.nativeInstrumentId !== filters.pair) return false
    if (cutoff !== null) {
      const activity = Date.parse(lastActivityIso(trade))
      if (!Number.isFinite(activity) || activity < cutoff) return false
    }
    return true
  }).slice().sort((left, right) =>
    Date.parse(lastActivityIso(right)) - Date.parse(lastActivityIso(left))
    || right.tradeId.localeCompare(left.tradeId))
}

export function signedMoney(value: string | null): string | null {
  if (value === null) return null
  const trimmed = value.trim()
  if (trimmed === '' || trimmed.startsWith('-') || /^[+0.]+$/u.test(trimmed)) return trimmed
  return `+${trimmed}`
}

/** 按资产选择显示规则（USDT=金额，其余=数量），保留前置 + 号（盈亏）；只改显示。 */
export function formatAssetNumber(amount: string | null, asset: string | null): string | null {
  if (amount === null) return null
  const trimmed = amount.trim()
  const plus = trimmed.startsWith('+')
  const raw = plus && trimmed.length > 1 ? trimmed.slice(1) : trimmed
  const formatted = asset === 'USDT' ? formatMoney(raw) : formatQuantity(raw)
  return plus ? `+${formatted}` : formatted
}

export function durationText(
  t: (key: string, params?: Readonly<Record<string, string | number>>) => string,
  fromIso: string,
  toIso: string
): string | null {
  const start = Date.parse(fromIso)
  const end = Date.parse(toIso)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null
  const minutes = Math.floor((end - start) / 60_000)
  if (minutes < 60) return t('retrospect.trades.duration.minutes', { minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    return t('retrospect.trades.duration.hours', { hours, minutes: minutes % 60 })
  }
  return t('retrospect.trades.duration.days', { days: Math.floor(hours / 24), hours: hours % 24 })
}

export function unassignedReasonKey(reason: string): string {
  return `retrospect.trades.unassigned.reason.${reason}`
}

export function unassignedTypeKey(type: string): string {
  return `retrospect.trades.unassigned.type.${type}`
}

export function incomeTypeKey(type: string): string {
  return `retrospect.trades.unassigned.type.${type}`
}

export function tradeActionKey(role: string): string {
  if (role === 'open') return 'retrospect.trades.detail.action.open'
  if (role === 'add') return 'retrospect.trades.detail.action.add'
  if (role === 'reduce') return 'retrospect.trades.detail.action.reduce'
  if (role === 'close') return 'retrospect.trades.detail.action.close'
  return 'retrospect.trades.detail.action.reverse'
}

export function executionSideKey(side: string): string {
  if (side === 'buy') return 'retrospect.trades.detail.sideBuy'
  if (side === 'sell') return 'retrospect.trades.detail.sideSell'
  return 'retrospect.portfolio.unavailable'
}

/** 非需核对交易的原因码人话句（如 missing-field → 部分字段缺失）；无原因码不显示。 */
export function nonReviewReasonText(
  t: (key: string) => string,
  trade: Trade
): string | null {
  if (needsReview(trade) || trade.reasonCodes.length === 0) return null
  const labels = [...new Set(trade.reasonCodes)].map((code) => {
    const key = `retrospect.portfolio.reason.${code}`
    const text = t(key)
    return text === key ? t('retrospect.portfolio.reason.other') : text
  })
  return labels.join(t('retrospect.settings.listSeparator'))
}

export function quantityWithAsset(
  t: (key: string, params?: Readonly<Record<string, string | number>>) => string,
  quantity: string | null,
  baseAsset: string | null
): string {
  // 单位缺失时整项显示不可用，不出现「1 不可用」这类半截数值。
  if (quantity === null || baseAsset === null) return t('retrospect.portfolio.unavailable')
  return t('retrospect.trades.detail.amountAsset', {
    amount: formatQuantity(quantity), asset: baseAsset
  })
}

export function amountWithAsset(
  t: (key: string, params?: Readonly<Record<string, string | number>>) => string,
  amount: string | null,
  asset: string | null
): string {
  const formatted = formatAssetNumber(amount, asset)
  if (formatted === null) return t('retrospect.portfolio.unavailable')
  return asset === null || asset === ''
    ? t('retrospect.trades.detail.amountOnly', { amount: formatted })
    : t('retrospect.trades.detail.amountAsset', { amount: formatted, asset })
}

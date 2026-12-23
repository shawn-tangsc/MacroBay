/**
 * 币安成交/收入/订单的只读解析（B3-2）：交易所私有字段只在适配器层翻译成统一 draft，
 * 缺字段写 null（不猜 0），坏响应抛错由同步服务落 source-unreadable。
 */
import type {
  ParsedFillDraft, ParsedIncomeDraft, ParsedOrderDraft, TradeParseContext
} from '../../contracts/tradeParsing'
import type { IncomeEntryType, PositionSide, TradeSide } from '../../contracts/tradeLedger'
import { absMoney, instrumentKey, instrumentOf, isoOfMs, moneyOf } from './parseUtils'

export function nextBinanceFillCursor(raw: unknown): string | null {
  if (!Array.isArray(raw) || raw.length === 0) return null
  const last = raw[raw.length - 1]
  if (typeof last !== 'object' || last === null) return null
  const id = (last as Record<string, unknown>).id
  if (typeof id === 'number' && Number.isFinite(id)) return String(id + 1)
  if (typeof id === 'string' && /^\d+$/u.test(id)) return String(Number(id) + 1)
  return null
}

function binancePositionSide(value: unknown, fallback: PositionSide): PositionSide {
  if (typeof value !== 'string') return fallback
  const upper = value.toUpperCase()
  if (upper === 'LONG') return 'long'
  if (upper === 'SHORT') return 'short'
  if (upper === 'BOTH' || upper === 'NET') return 'both'
  return 'unknown'
}

function binanceSide(item: Record<string, unknown>): TradeSide {
  if (typeof item.side === 'string') {
    const side = item.side.toUpperCase()
    if (side === 'BUY') return 'buy'
    if (side === 'SELL') return 'sell'
  }
  if (typeof item.isBuyer === 'boolean') return item.isBuyer ? 'buy' : 'sell'
  return 'unknown'
}

function binanceIncomeType(value: unknown): IncomeEntryType {
  switch (value) {
    case 'FUNDING_FEE': return 'funding'
    case 'REALIZED_PNL': return 'realized-pnl'
    case 'COMMISSION': return 'commission'
    case 'REFERRAL_KICKBACK':
    case 'COMMISSION_REBATE': return 'rebate'
    default: return 'other'
  }
}

function binanceOrderStatus(value: unknown): ParsedOrderDraft['status'] {
  switch (value) {
    case 'NEW': return 'open'
    case 'PARTIALLY_FILLED': return 'partially-filled'
    case 'FILLED': return 'filled'
    case 'CANCELED':
    case 'EXPIRED': return 'canceled'
    case 'REJECTED': return 'rejected'
    default: return 'unknown'
  }
}

export function parseBinanceFills(raw: unknown, context: TradeParseContext): readonly ParsedFillDraft[] {
  if (!Array.isArray(raw)) throw new Error('binance-fills-unreadable')
  const accountScope = context.accountScope
  const marketKind = context.marketKind
  if (accountScope === null || marketKind === null) throw new Error('binance-fills-unreadable')
  const drafts: ParsedFillDraft[] = []
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw new Error('binance-fills-unreadable')
    const item = entry as Record<string, unknown>
    const nativeInstrumentId = typeof item.symbol === 'string' && item.symbol !== '' ? item.symbol : null
    const exchangeRecordId = typeof item.id === 'number' || typeof item.id === 'string' ? String(item.id) : null
    const occurredAt = isoOfMs(item.time)
    const side = binanceSide(item)
    if (nativeInstrumentId === null || exchangeRecordId === null || occurredAt === null || side === 'unknown') {
      throw new Error('binance-fills-unreadable')
    }
    const meta = instrumentOf(context.instruments, nativeInstrumentId, marketKind)
    const feeAmount = moneyOf(item.commission)
    const maker = marketKind === 'spot' ? item.isMaker : item.maker
    const positionSide = marketKind === 'spot'
      ? 'long' as const : binancePositionSide(item.positionSide, 'both')
    drafts.push(Object.freeze({
      exchangeRecordId,
      accountScope,
      marketKind,
      nativeInstrumentId,
      instrumentId: meta === undefined ? null : instrumentKey(context.exchangeId, meta.nativeInstrumentId),
      quoteAsset: meta?.quoteAsset ?? null,
      side,
      positionSide,
      baseQuantity: moneyOf(item.qty),
      nativeQuantity: null,
      nativeQuantityUnit: null,
      contractSize: null,
      price: moneyOf(item.price),
      quoteQuantity: moneyOf(item.quoteQty),
      fee: feeAmount === null ? null : absMoney(feeAmount),
      feeAsset: typeof item.commissionAsset === 'string' && item.commissionAsset !== '' ? item.commissionAsset : null,
      feeType: maker === true ? 'maker' : maker === false ? 'taker' : 'unknown',
      realizedPnl: marketKind === 'derivative' ? moneyOf(item.realizedPnl) : null,
      realizedPnlAsset: marketKind === 'derivative'
        && typeof item.marginAsset === 'string' && item.marginAsset !== '' ? item.marginAsset : null,
      occurredAt,
      payload: entry
    }))
  }
  return Object.freeze(drafts)
}

export function parseBinanceIncome(raw: unknown, context: TradeParseContext): readonly ParsedIncomeDraft[] {
  if (!Array.isArray(raw)) throw new Error('binance-income-unreadable')
  const drafts: ParsedIncomeDraft[] = []
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw new Error('binance-income-unreadable')
    const item = entry as Record<string, unknown>
    const occurredAt = isoOfMs(item.time)
    if (occurredAt === null) throw new Error('binance-income-unreadable')
    const rawType = typeof item.incomeType === 'string' && item.incomeType !== '' ? item.incomeType : null
    const asset = typeof item.asset === 'string' && item.asset !== '' ? item.asset : null
    const nativeInstrumentId = typeof item.symbol === 'string' && item.symbol !== '' ? item.symbol : null
    const meta = nativeInstrumentId === null ? undefined
      : instrumentOf(context.instruments, nativeInstrumentId, 'derivative')
    const tranId = typeof item.tranId === 'number' || typeof item.tranId === 'string' ? String(item.tranId) : null
    const exchangeRecordId = [tranId ?? 'noid', rawType ?? '', asset ?? '', String(item.time), nativeInstrumentId ?? ''].join(':')
    drafts.push(Object.freeze({
      exchangeRecordId,
      accountScope: context.accountScope ?? 'derivative',
      marketKind: context.marketKind ?? 'derivative',
      nativeInstrumentId,
      instrumentId: meta === undefined ? null : instrumentKey(context.exchangeId, meta.nativeInstrumentId),
      positionSide: 'both',
      entryType: binanceIncomeType(rawType),
      rawType,
      amount: moneyOf(item.income),
      asset,
      occurredAt,
      payload: entry
    }))
  }
  return Object.freeze(drafts)
}

export function parseBinanceOrders(raw: unknown, context: TradeParseContext): readonly ParsedOrderDraft[] {
  if (!Array.isArray(raw)) throw new Error('binance-orders-unreadable')
  const accountScope = context.accountScope
  const marketKind = context.marketKind
  if (accountScope === null || marketKind === null) throw new Error('binance-orders-unreadable')
  const drafts: ParsedOrderDraft[] = []
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw new Error('binance-orders-unreadable')
    const item = entry as Record<string, unknown>
    const nativeInstrumentId = typeof item.symbol === 'string' && item.symbol !== '' ? item.symbol : null
    const exchangeRecordId = typeof item.orderId === 'number' || typeof item.orderId === 'string' ? String(item.orderId) : null
    const occurredAt = isoOfMs(item.time)
    if (nativeInstrumentId === null || exchangeRecordId === null || occurredAt === null) {
      throw new Error('binance-orders-unreadable')
    }
    const meta = instrumentOf(context.instruments, nativeInstrumentId, marketKind)
    drafts.push(Object.freeze({
      exchangeRecordId,
      accountScope,
      marketKind,
      nativeInstrumentId,
      instrumentId: meta === undefined ? null : instrumentKey(context.exchangeId, meta.nativeInstrumentId),
      side: binanceSide(item),
      orderType: typeof item.type === 'string' && item.type !== '' ? item.type : null,
      status: binanceOrderStatus(item.status),
      baseQuantity: moneyOf(item.origQty),
      filledQuantity: moneyOf(item.executedQty),
      price: moneyOf(item.price) ?? moneyOf(item.avgPrice),
      occurredAt,
      updatedAt: isoOfMs(item.updateTime),
      payload: entry
    }))
  }
  return Object.freeze(drafts)
}


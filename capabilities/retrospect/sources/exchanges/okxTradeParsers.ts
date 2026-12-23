/**
 * OKX 成交/收入/订单的只读解析（B3-2）：张数按标的合约面值折算基础资产，
 * 面值缺失写 null 不猜；收入账单 type/subType 映射到闭集并保留原始码。
 */
import type {
  ParsedFillDraft, ParsedIncomeDraft, ParsedOrderDraft, TradeParseContext
} from '../../contracts/tradeParsing'
import type { IncomeEntryType, PositionSide, TradeSide } from '../../contracts/tradeLedger'
import { multiplyMoney } from '../../domain/money'
import { absMoney, instrumentKey, instrumentOf, isoOfMs, moneyOf } from './parseUtils'

export function nextOkxBillCursor(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null) return null
  const data = (raw as Record<string, unknown>).data
  if (!Array.isArray(data) || data.length === 0) return null
  const last = data[data.length - 1]
  if (typeof last !== 'object' || last === null) return null
  const billId = (last as Record<string, unknown>).billId
  return typeof billId === 'string' && billId !== '' ? billId : null
}

function okxDataArray(raw: unknown, error: string): readonly unknown[] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error(error)
  const data = (raw as Record<string, unknown>).data
  if (!Array.isArray(data)) throw new Error(error)
  return data
}

function okxInstrumentType(value: unknown): { accountScope: string; marketKind: 'spot' | 'derivative' } | null {
  if (value === 'SPOT' || value === 'MARGIN') return { accountScope: 'spot', marketKind: 'spot' }
  if (value === 'SWAP' || value === 'FUTURES' || value === 'OPTION') {
    return { accountScope: 'derivative', marketKind: 'derivative' }
  }
  return null
}

function okxPositionSide(value: unknown): PositionSide {
  if (value === 'long') return 'long'
  if (value === 'short') return 'short'
  if (value === 'net') return 'both'
  return value === undefined || value === null || value === '' ? 'both' : 'unknown'
}

function okxSide(value: unknown): TradeSide {
  if (value === 'buy') return 'buy'
  if (value === 'sell') return 'sell'
  return 'unknown'
}

/**
 * OKX 官方账单类型表（Get bills / bills-archive）：
 * type: 1 Transfer / 2 Trade / 3 Delivery / 4 Auto token conversion / 5 Liquidation /
 *       6 Margin transfer / 7 Interest deduction / 8 Funding fee / 9 ADL / 10 Clawback /
 *       11 System token conversion / 12 Strategy transfer / 13 ddh；
 * subType: 173 Funding fee expense / 174 Funding fee income 等。
 * 映射到闭集：资金费（type 8 或 subType 173/174）→ funding；
 * 成交/交割/强平/ADL/回补/系统转换（2/3/5/9/10/11）→ realized-pnl（与成交已实现同源，不重复计入净额）；
 * 其余（1 划转、4 自动换币、6 保证金划转、7 利息扣减、12/13 等）认不出属本题非 realized-pnl 收入 → other，
 * 并保留 rawType（type:subType）供核对。auto token conversion 不是返佣；interest deduction 不是手续费。
 */
function okxIncomeType(type: unknown, subType: unknown): IncomeEntryType {
  if (subType === '173' || subType === '174' || type === '8') return 'funding'
  if (type === '2' || type === '3' || type === '5' || type === '9' || type === '10' || type === '11') {
    return 'realized-pnl'
  }
  return 'other'
}

function okxOrderStatus(value: unknown): ParsedOrderDraft['status'] {
  switch (value) {
    case 'live': return 'open'
    case 'partially_filled': return 'partially-filled'
    case 'filled': return 'filled'
    case 'canceled':
    case 'mmp_canceled': return 'canceled'
    default: return 'unknown'
  }
}

export function parseOkxFills(raw: unknown, context: TradeParseContext): readonly ParsedFillDraft[] {
  const data = okxDataArray(raw, 'okx-fills-unreadable')
  const accountScope = context.accountScope
  const marketKind = context.marketKind
  if (accountScope === null || marketKind === null) throw new Error('okx-fills-unreadable')
  const drafts: ParsedFillDraft[] = []
  for (const entry of data) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw new Error('okx-fills-unreadable')
    const item = entry as Record<string, unknown>
    const nativeInstrumentId = typeof item.instId === 'string' && item.instId !== '' ? item.instId : null
    const occurredAt = isoOfMs(item.ts)
    const side = okxSide(item.side)
    const billId = typeof item.billId === 'string' && item.billId !== '' ? item.billId : null
    const tradeId = typeof item.tradeId === 'string' && item.tradeId !== '' ? item.tradeId : null
    const exchangeRecordId = billId ?? (tradeId === null ? null
      : [tradeId, typeof item.ordId === 'string' ? item.ordId : '', String(item.ts ?? '')].join(':'))
    if (nativeInstrumentId === null || occurredAt === null || side === 'unknown' || exchangeRecordId === null) {
      throw new Error('okx-fills-unreadable')
    }
    const meta = instrumentOf(context.instruments, nativeInstrumentId, marketKind)
    const rawSize = moneyOf(item.fillSz)
    const contractSize = meta?.contractSize !== undefined && meta.contractSize !== null && moneyOf(meta.contractSize) !== null
      ? meta.contractSize : null
    const baseQuantity = rawSize === null ? null
      : marketKind === 'derivative' ? (contractSize === null ? null : multiplyMoney(rawSize, contractSize)) : rawSize
    const feeAmount = moneyOf(item.fee)
    const execType = item.execType
    const realized = marketKind === 'spot' ? null : moneyOf(item.fillPnl)
    drafts.push(Object.freeze({
      exchangeRecordId,
      accountScope,
      marketKind,
      nativeInstrumentId,
      instrumentId: meta === undefined ? null : instrumentKey(context.exchangeId, meta.nativeInstrumentId),
      quoteAsset: meta?.quoteAsset ?? null,
      side,
      positionSide: marketKind === 'spot' ? 'long' : okxPositionSide(item.posSide),
      baseQuantity,
      nativeQuantity: rawSize,
      nativeQuantityUnit: marketKind === 'derivative' ? 'contract' : 'base',
      contractSize,
      price: moneyOf(item.fillPx),
      quoteQuantity: null,
      fee: feeAmount === null ? null : absMoney(feeAmount),
      feeAsset: typeof item.feeCcy === 'string' && item.feeCcy !== '' ? item.feeCcy : null,
      feeType: execType === 'M' ? 'maker' : execType === 'T' ? 'taker' : 'unknown',
      realizedPnl: realized,
      realizedPnlAsset: realized === null ? null : (meta?.settlementAsset ?? meta?.quoteAsset ?? null),
      occurredAt,
      payload: entry
    }))
  }
  return Object.freeze(drafts)
}

export function parseOkxIncome(raw: unknown, context: TradeParseContext): readonly ParsedIncomeDraft[] {
  const data = okxDataArray(raw, 'okx-income-unreadable')
  const drafts: ParsedIncomeDraft[] = []
  for (const entry of data) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw new Error('okx-income-unreadable')
    const item = entry as Record<string, unknown>
    const occurredAt = isoOfMs(item.ts)
    const billId = typeof item.billId === 'string' && item.billId !== '' ? item.billId : null
    if (occurredAt === null || billId === null) throw new Error('okx-income-unreadable')
    const resolved = okxInstrumentType(item.instType) ?? { accountScope: context.accountScope ?? 'spot', marketKind: context.marketKind ?? 'spot' as const }
    const nativeInstrumentId = typeof item.instId === 'string' && item.instId !== '' ? item.instId : null
    const meta = nativeInstrumentId === null ? undefined
      : instrumentOf(context.instruments, nativeInstrumentId, resolved.marketKind)
    const type = typeof item.type === 'string' ? item.type : typeof item.type === 'number' ? String(item.type) : null
    const subType = typeof item.subType === 'string' ? item.subType : typeof item.subType === 'number' ? String(item.subType) : null
    const amount = moneyOf(item.amt) ?? moneyOf(item.balChg)
    drafts.push(Object.freeze({
      exchangeRecordId: billId,
      accountScope: resolved.accountScope,
      marketKind: resolved.marketKind,
      nativeInstrumentId,
      instrumentId: meta === undefined ? null : instrumentKey(context.exchangeId, meta.nativeInstrumentId),
      positionSide: okxPositionSide(item.posSide),
      entryType: okxIncomeType(type, subType),
      rawType: [type ?? '', subType ?? ''].join(':'),
      amount,
      asset: typeof item.ccy === 'string' && item.ccy !== '' ? item.ccy : null,
      occurredAt,
      payload: entry
    }))
  }
  return Object.freeze(drafts)
}

export function parseOkxOrders(raw: unknown, context: TradeParseContext): readonly ParsedOrderDraft[] {
  const data = okxDataArray(raw, 'okx-orders-unreadable')
  const accountScope = context.accountScope
  const marketKind = context.marketKind
  if (accountScope === null || marketKind === null) throw new Error('okx-orders-unreadable')
  const drafts: ParsedOrderDraft[] = []
  for (const entry of data) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw new Error('okx-orders-unreadable')
    const item = entry as Record<string, unknown>
    const nativeInstrumentId = typeof item.instId === 'string' && item.instId !== '' ? item.instId : null
    const exchangeRecordId = typeof item.ordId === 'string' && item.ordId !== '' ? item.ordId : null
    const occurredAt = isoOfMs(item.cTime)
    if (nativeInstrumentId === null || exchangeRecordId === null || occurredAt === null) {
      throw new Error('okx-orders-unreadable')
    }
    const meta = instrumentOf(context.instruments, nativeInstrumentId, marketKind)
    const rawSize = moneyOf(item.sz)
    const rawFilled = moneyOf(item.accFillSz)
    const contractSize = meta?.contractSize !== undefined && meta.contractSize !== null && moneyOf(meta.contractSize) !== null
      ? meta.contractSize : null
    const baseQuantity = rawSize === null ? null
      : marketKind === 'derivative' ? (contractSize === null ? null : multiplyMoney(rawSize, contractSize)) : rawSize
    const filledQuantity = rawFilled === null ? null
      : marketKind === 'derivative' ? (contractSize === null ? null : multiplyMoney(rawFilled, contractSize)) : rawFilled
    drafts.push(Object.freeze({
      exchangeRecordId,
      accountScope,
      marketKind,
      nativeInstrumentId,
      instrumentId: meta === undefined ? null : instrumentKey(context.exchangeId, meta.nativeInstrumentId),
      side: okxSide(item.side),
      orderType: typeof item.ordType === 'string' && item.ordType !== '' ? item.ordType : null,
      status: okxOrderStatus(item.state),
      baseQuantity,
      filledQuantity,
      price: moneyOf(item.px) ?? moneyOf(item.avgPx),
      occurredAt,
      updatedAt: isoOfMs(item.uTime),
      payload: entry
    }))
  }
  return Object.freeze(drafts)
}


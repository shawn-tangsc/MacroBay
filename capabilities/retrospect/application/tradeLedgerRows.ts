/**
 * 交易账本行映射与嵌套形状/闭集校验（B3-1 审核补记）：
 * 坏行必须报 `trade-ledger-corrupt`，不当空、不静默放过。
 */
import {
  AVAILABILITY_VALUES, REASON_CODES, RELIABILITY_VALUES, RECONSTRUCTION_STATUS_VALUES,
  TRADE_STATUS_VALUES
} from '../contracts/states'
import {
  FEE_TYPE_VALUES, INCOME_ENTRY_TYPE_VALUES, ORDER_STATUS_VALUES, POSITION_SIDE_VALUES,
  RAW_RECORD_SOURCES, RAW_RECORD_TYPES, RECONSTRUCTED_PNL_SOURCE_VALUES, TRADE_DIRECTION_VALUES,
  TRADE_SIDE_VALUES, UNREALIZED_PNL_SOURCE_VALUES, type ExecutionRecord, type IncomeRecord,
  type OrderRecord, type RawRecord, type Trade
} from '../contracts/tradeLedger'
import { isMoney } from '../domain/money'

export type Row = Record<string, unknown>
const REASON_SET = new Set<string>(REASON_CODES)

export function text(row: Row, key: string): string {
  const value = row[key]
  if (typeof value !== 'string') throw new Error('trade-ledger-corrupt')
  return value
}

export function nullableText(row: Row, key: string): string | null {
  const value = row[key]
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') throw new Error('trade-ledger-corrupt')
  return value
}

export function count(value: unknown): number {
  return Number(value ?? 0)
}

export function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') throw new Error('trade-ledger-corrupt')
  try {
    return JSON.parse(value)
  } catch {
    throw new Error('trade-ledger-corrupt')
  }
}

function enumOf<T extends string>(row: Row, key: string, values: readonly T[]): T {
  const value = text(row, key)
  if (!(values as readonly string[]).includes(value)) throw new Error('trade-ledger-corrupt')
  return value as T
}

function moneyOrNull(row: Row, key: string): string | null {
  const value = nullableText(row, key)
  if (value !== null && !isMoney(value)) throw new Error('trade-ledger-corrupt')
  return value
}

function timestamp(row: Row, key: string): string {
  const value = text(row, key)
  if (!Number.isFinite(Date.parse(value))) throw new Error('trade-ledger-corrupt')
  return value
}

function scopedId(row: Row, key: string, connectionId: string, exchangeId: string): string {
  const value = text(row, key)
  if (!value.startsWith(`${connectionId}:${exchangeId}:`)) throw new Error('trade-ledger-corrupt')
  return value
}

/** 契约强制记录 id 含 `${connectionId}:${exchangeId}:` 前缀，保证跨连接同原生 id 不冲突。 */
export function assertScopedId(
  kind: 'execution' | 'order' | 'income', connectionId: string, exchangeId: string, id: string
): void {
  if (!id.startsWith(`${connectionId}:${exchangeId}:`)) throw new Error('trade-ledger-id-invalid')
}

export function rowToExecution(row: Row): ExecutionRecord {
  const connectionId = text(row, 'connection_id')
  const exchangeId = text(row, 'exchange_id')
  return {
    executionId: scopedId(row, 'execution_id', connectionId, exchangeId), connectionId, exchangeId,
    exchangeRecordId: nullableText(row, 'exchange_record_id'), rawRecordKey: text(row, 'raw_record_key'),
    accountScope: text(row, 'account_scope'), marketKind: enumOf(row, 'market_kind', ['spot', 'derivative'] as const),
    nativeInstrumentId: text(row, 'native_instrument_id'), instrumentId: nullableText(row, 'instrument_id'),
    quoteAsset: nullableText(row, 'quote_asset'), side: enumOf(row, 'side', TRADE_SIDE_VALUES),
    positionSide: enumOf(row, 'position_side', POSITION_SIDE_VALUES),
    baseQuantity: moneyOrNull(row, 'base_quantity'),
    nativeQuantity: moneyOrNull(row, 'native_quantity'),
    nativeQuantityUnit: nullableText(row, 'native_quantity_unit') === null
      ? null : enumOf(row, 'native_quantity_unit', ['contract', 'base'] as const),
    contractSize: moneyOrNull(row, 'contract_size'),
    price: moneyOrNull(row, 'price'),
    quoteQuantity: moneyOrNull(row, 'quote_quantity'), fee: moneyOrNull(row, 'fee'),
    feeAsset: nullableText(row, 'fee_asset'), feeType: enumOf(row, 'fee_type', FEE_TYPE_VALUES),
    realizedPnl: moneyOrNull(row, 'realized_pnl'), realizedPnlAsset: nullableText(row, 'realized_pnl_asset'),
    occurredAt: timestamp(row, 'occurred_at'), source: enumOf(row, 'source', RAW_RECORD_SOURCES)
  }
}

export function rowToOrder(row: Row): OrderRecord {
  const connectionId = text(row, 'connection_id')
  const exchangeId = text(row, 'exchange_id')
  return {
    orderId: scopedId(row, 'order_id', connectionId, exchangeId), connectionId, exchangeId,
    exchangeRecordId: nullableText(row, 'exchange_record_id'), rawRecordKey: text(row, 'raw_record_key'),
    accountScope: text(row, 'account_scope'), marketKind: enumOf(row, 'market_kind', ['spot', 'derivative'] as const),
    nativeInstrumentId: text(row, 'native_instrument_id'), instrumentId: nullableText(row, 'instrument_id'),
    side: enumOf(row, 'side', TRADE_SIDE_VALUES), orderType: nullableText(row, 'order_type'),
    status: enumOf(row, 'status', ORDER_STATUS_VALUES), baseQuantity: moneyOrNull(row, 'base_quantity'),
    filledQuantity: moneyOrNull(row, 'filled_quantity'), price: moneyOrNull(row, 'price'),
    occurredAt: timestamp(row, 'occurred_at'),
    updatedAt: nullableText(row, 'updated_at') === null ? null : timestamp(row, 'updated_at'),
    source: enumOf(row, 'source', RAW_RECORD_SOURCES)
  }
}

export function rowToIncome(row: Row): IncomeRecord {
  const connectionId = text(row, 'connection_id')
  const exchangeId = text(row, 'exchange_id')
  return {
    incomeId: scopedId(row, 'income_id', connectionId, exchangeId), connectionId, exchangeId,
    exchangeRecordId: nullableText(row, 'exchange_record_id'), rawRecordKey: text(row, 'raw_record_key'),
    accountScope: text(row, 'account_scope'), marketKind: enumOf(row, 'market_kind', ['spot', 'derivative'] as const),
    nativeInstrumentId: nullableText(row, 'native_instrument_id'), instrumentId: nullableText(row, 'instrument_id'),
    positionSide: enumOf(row, 'position_side', POSITION_SIDE_VALUES),
    entryType: enumOf(row, 'entry_type', INCOME_ENTRY_TYPE_VALUES), rawType: nullableText(row, 'raw_type'),
    amount: moneyOrNull(row, 'amount'), asset: nullableText(row, 'asset'),
    occurredAt: timestamp(row, 'occurred_at'), source: enumOf(row, 'source', RAW_RECORD_SOURCES)
  }
}

export function rowToRawRecord(row: Row): RawRecord {
  return {
    connectionId: text(row, 'connection_id'), exchangeId: text(row, 'exchange_id'),
    recordType: enumOf(row, 'record_type', RAW_RECORD_TYPES), recordKey: text(row, 'record_key'),
    exchangeRecordId: nullableText(row, 'exchange_record_id'),
    occurredAt: nullableText(row, 'occurred_at') === null ? null : timestamp(row, 'occurred_at'),
    fetchedAt: timestamp(row, 'fetched_at'), source: enumOf(row, 'source', RAW_RECORD_SOURCES),
    payload: parseJson(row.payload_json)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function recordIn(value: unknown, values: readonly string[]): boolean {
  return typeof value === 'string' && values.includes(value)
}
function moneyField(value: unknown): boolean {
  return value === null || (typeof value === 'string' && isMoney(value))
}
function nullableString(value: unknown): boolean {
  return value === null || typeof value === 'string'
}
function validTime(value: unknown): boolean {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

function validTrade(trade: Record<string, unknown>): boolean {
  if (typeof trade.tradeId !== 'string' || typeof trade.connectionId !== 'string'
    || typeof trade.exchangeId !== 'string' || !recordIn(trade.marketKind, ['spot', 'derivative'])
    || typeof trade.accountScope !== 'string'
    || typeof trade.instrumentId !== 'string' || typeof trade.nativeInstrumentId !== 'string') return false
  if (!recordIn(trade.positionSide, POSITION_SIDE_VALUES) || !recordIn(trade.direction, TRADE_DIRECTION_VALUES)
    || !recordIn(trade.status, TRADE_STATUS_VALUES) || !recordIn(trade.reliability, RELIABILITY_VALUES)
    || !recordIn(trade.reconstructionStatus, RECONSTRUCTION_STATUS_VALUES)) return false
  if (!validTime(trade.openedAt) || !(trade.closedAt === null || validTime(trade.closedAt))
    || !validTime(trade.firstExecutionAt) || !validTime(trade.lastExecutionAt)) return false
  if (!Array.isArray(trade.reasonCodes) || !trade.reasonCodes.every((code) => typeof code === 'string' && REASON_SET.has(code))) {
    return false
  }
  if (typeof trade.version !== 'number' || !Number.isInteger(trade.version) || trade.version < 1) return false
  if (typeof trade.latestVersionId !== 'string' || trade.latestVersionId === '') return false
  if (trade.entryPrice !== null && !moneyField(trade.entryPrice)) return false
  if (trade.exitPrice !== null && !moneyField(trade.exitPrice)) return false

  const quantities = trade.quantities
  if (!isRecord(quantities) || !moneyField(quantities.opened) || !moneyField(quantities.closed)
    || !moneyField(quantities.remaining)) return false

  const realized = trade.realizedPnl
  if (!isRecord(realized)) return false
  if (!nullableString(realized.asset) || !moneyField(realized.gross) || !moneyField(realized.fees)
    || !moneyField(realized.funding) || !moneyField(realized.otherIncome) || !moneyField(realized.net)) return false
  if (!recordIn(realized.availability, AVAILABILITY_VALUES)) return false
  if (!(realized.source === null || recordIn(realized.source, RECONSTRUCTED_PNL_SOURCE_VALUES))) return false

  const unrealized = trade.unrealizedPnl
  if (!isRecord(unrealized)) return false
  if (!nullableString(unrealized.asset) || !moneyField(unrealized.amount) || !moneyField(unrealized.markPrice)) return false
  if (!(unrealized.observedAt === null || typeof unrealized.observedAt === 'string')) return false
  if (!recordIn(unrealized.availability, AVAILABILITY_VALUES)) return false
  return unrealized.source === null || recordIn(unrealized.source, UNREALIZED_PNL_SOURCE_VALUES)
}

export function parseTradeSnapshot(value: unknown): Trade {
  if (!isRecord(value)) throw new Error('trade-ledger-corrupt')
  if (!validTrade(value)) throw new Error('trade-ledger-corrupt')
  return value as unknown as Trade
}

/** 去掉版本号后比较内容；相同内容重建不涨版本。 */
export function tradeIdentity(trade: Trade): string {
  const copy: Record<string, unknown> = { ...trade }
  delete copy.version
  delete copy.latestVersionId
  return JSON.stringify(copy)
}

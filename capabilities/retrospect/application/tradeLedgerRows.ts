/**
 * 交易账本行映射与快照形状校验（B3-1）：读侧损坏行报 `trade-ledger-corrupt`，不当空。
 */
import type {
  ExecutionRecord, IncomeRecord, OrderRecord, RawRecord, Trade
} from '../contracts/tradeLedger'

export type Row = Record<string, unknown>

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

export function rowToExecution(row: Row): ExecutionRecord {
  return {
    executionId: text(row, 'execution_id'), connectionId: text(row, 'connection_id'),
    exchangeId: text(row, 'exchange_id'), exchangeRecordId: nullableText(row, 'exchange_record_id'),
    rawRecordKey: text(row, 'raw_record_key'), accountScope: text(row, 'account_scope'),
    marketKind: text(row, 'market_kind') as ExecutionRecord['marketKind'],
    nativeInstrumentId: text(row, 'native_instrument_id'), instrumentId: nullableText(row, 'instrument_id'),
    quoteAsset: nullableText(row, 'quote_asset'), side: text(row, 'side') as ExecutionRecord['side'],
    positionSide: text(row, 'position_side') as ExecutionRecord['positionSide'],
    baseQuantity: nullableText(row, 'base_quantity'), price: nullableText(row, 'price'),
    quoteQuantity: nullableText(row, 'quote_quantity'), fee: nullableText(row, 'fee'),
    feeAsset: nullableText(row, 'fee_asset'), feeType: text(row, 'fee_type') as ExecutionRecord['feeType'],
    realizedPnl: nullableText(row, 'realized_pnl'), realizedPnlAsset: nullableText(row, 'realized_pnl_asset'),
    occurredAt: text(row, 'occurred_at'), source: text(row, 'source') as ExecutionRecord['source']
  }
}

export function rowToOrder(row: Row): OrderRecord {
  return {
    orderId: text(row, 'order_id'), connectionId: text(row, 'connection_id'), exchangeId: text(row, 'exchange_id'),
    exchangeRecordId: nullableText(row, 'exchange_record_id'), rawRecordKey: text(row, 'raw_record_key'),
    accountScope: text(row, 'account_scope'), marketKind: text(row, 'market_kind') as OrderRecord['marketKind'],
    nativeInstrumentId: text(row, 'native_instrument_id'), instrumentId: nullableText(row, 'instrument_id'),
    side: text(row, 'side') as OrderRecord['side'], orderType: nullableText(row, 'order_type'),
    status: text(row, 'status') as OrderRecord['status'], baseQuantity: nullableText(row, 'base_quantity'),
    filledQuantity: nullableText(row, 'filled_quantity'), price: nullableText(row, 'price'),
    occurredAt: text(row, 'occurred_at'), updatedAt: nullableText(row, 'updated_at'),
    source: text(row, 'source') as OrderRecord['source']
  }
}

export function rowToIncome(row: Row): IncomeRecord {
  return {
    incomeId: text(row, 'income_id'), connectionId: text(row, 'connection_id'), exchangeId: text(row, 'exchange_id'),
    exchangeRecordId: nullableText(row, 'exchange_record_id'), rawRecordKey: text(row, 'raw_record_key'),
    accountScope: text(row, 'account_scope'), marketKind: text(row, 'market_kind') as IncomeRecord['marketKind'],
    nativeInstrumentId: nullableText(row, 'native_instrument_id'), instrumentId: nullableText(row, 'instrument_id'),
    positionSide: text(row, 'position_side') as IncomeRecord['positionSide'],
    entryType: text(row, 'entry_type') as IncomeRecord['entryType'], rawType: nullableText(row, 'raw_type'),
    amount: nullableText(row, 'amount'), asset: nullableText(row, 'asset'),
    occurredAt: text(row, 'occurred_at'), source: text(row, 'source') as IncomeRecord['source']
  }
}

export function rowToRawRecord(row: Row): RawRecord {
  return {
    connectionId: text(row, 'connection_id'), exchangeId: text(row, 'exchange_id'),
    recordType: text(row, 'record_type') as RawRecord['recordType'], recordKey: text(row, 'record_key'),
    exchangeRecordId: nullableText(row, 'exchange_record_id'), occurredAt: nullableText(row, 'occurred_at'),
    fetchedAt: text(row, 'fetched_at'), source: text(row, 'source') as RawRecord['source'],
    payload: parseJson(row.payload_json)
  }
}

export function parseTradeSnapshot(value: unknown): Trade {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('trade-ledger-corrupt')
  const trade = value as Record<string, unknown>
  if (typeof trade.tradeId !== 'string' || typeof trade.connectionId !== 'string'
    || typeof trade.exchangeId !== 'string' || typeof trade.status !== 'string'
    || typeof trade.version !== 'number' || typeof trade.latestVersionId !== 'string') {
    throw new Error('trade-ledger-corrupt')
  }
  return value as Trade
}

/** 去掉版本号后比较内容；相同内容重建不涨版本。 */
export function tradeIdentity(trade: Trade): string {
  const copy: Record<string, unknown> = { ...trade }
  delete copy.version
  delete copy.latestVersionId
  return JSON.stringify(copy)
}

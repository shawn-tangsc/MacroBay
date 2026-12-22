/**
 * 交易账本存储（B3-1）：原始记录/成交/订单/收入幂等入库，重建结果事务落库，
 * 交易版本 append-only，收入归属与未归属可读；窗口外与另一连接的数据不动。
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { REASON_CODES, type ReasonCode } from '../contracts/states'
import type {
  ExecutionRecord, IncomeRecord, OrderRecord, RawRecord, ReconstructionResult, SyncCursor,
  SyncRun, SyncRunKind, SyncRunStatus, Trade, TradeExecutionLink, TradeIncomeLink, TradeVersion,
  UnassignedIncomeEntry
} from '../contracts/tradeLedger'
import { digest } from '../domain/tradeDecimal'
import {
  count, nullableText, parseJson, parseTradeSnapshot, rowToExecution, rowToIncome, rowToOrder,
  rowToRawRecord, text, tradeIdentity, type Row
} from './tradeLedgerRows'
import { ensureTradeLedgerSchema } from './tradeLedgerSchema'

const REASON_SET = new Set<string>(REASON_CODES)

export type ApplyReconstructionInput = Readonly<{
  connectionId: string
  exchangeId: string
  /** null = 全连接重建；否则只替换窗口内派生交易与归因，窗口外保留。 */
  windowStart: string | null
  result: ReconstructionResult
  appliedAt: string
}>

export type TradeLedgerStore = Readonly<{
  appendRawRecords: (records: readonly RawRecord[]) => { inserted: number; duplicates: number }
  readRawRecords: (connectionId: string) => readonly RawRecord[]
  upsertExecutions: (records: readonly ExecutionRecord[]) => { inserted: number; duplicates: number }
  listExecutions: (connectionId: string) => readonly ExecutionRecord[]
  upsertOrders: (records: readonly OrderRecord[]) => { inserted: number; duplicates: number }
  listOrders: (connectionId: string) => readonly OrderRecord[]
  upsertIncomeEntries: (records: readonly IncomeRecord[]) => { inserted: number; duplicates: number }
  listIncomeEntries: (connectionId: string) => readonly IncomeRecord[]
  applyReconstruction: (input: ApplyReconstructionInput) => void
  readTrades: (connectionId?: string) => readonly Trade[]
  readTrade: (tradeId: string) => Trade | null
  readTradeVersions: (tradeId: string) => readonly TradeVersion[]
  readExecutionLinks: (tradeId: string) => readonly TradeExecutionLink[]
  readIncomeLinks: (tradeId: string) => readonly TradeIncomeLink[]
  readUnassignedIncome: (connectionId: string) => readonly UnassignedIncomeEntry[]
  writeCursor: (cursor: SyncCursor) => void
  readCursor: (connectionId: string, exchangeId: string, stream: SyncCursor['stream']) => SyncCursor | null
  startSyncRun: (run: SyncRun) => void
  finishSyncRun: (
    runId: string, status: SyncRunStatus, counts: SyncRun['counts'], finishedAt: string,
    failureReasonCode: ReasonCode | null
  ) => void
  listSyncRuns: (connectionId?: string) => readonly SyncRun[]
  close: () => void
}>

export function createTradeLedgerStore(filePath: string): TradeLedgerStore {
  mkdirSync(dirname(filePath), { recursive: true })
  const db = openSqliteDatabase(filePath)
  try {
    ensureTradeLedgerSchema(db, new Date().toISOString())
  } catch (error) {
    db.close()
    throw error
  }

  function insertCount(records: readonly unknown[], sql: string, params: (record: never) => readonly (string | number | null)[]): {
    inserted: number; duplicates: number
  } {
    const stmt = db.prepare(sql)
    let inserted = 0
    for (const record of records) {
      const result = stmt.run(...params(record as never))
      if (count(result.changes) > 0) inserted += 1
    }
    return { inserted, duplicates: records.length - inserted }
  }

  return Object.freeze({
    appendRawRecords: (records) => insertCount(records, `INSERT OR IGNORE INTO raw_records (
      connection_id, exchange_id, record_type, record_key, exchange_record_id, occurred_at,
      fetched_at, source, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    (record: RawRecord) => [
      record.connectionId, record.exchangeId, record.recordType, record.recordKey,
      record.exchangeRecordId, record.occurredAt, record.fetchedAt, record.source,
      JSON.stringify(record.payload ?? null)
    ]),

    readRawRecords: (connectionId) => {
      const rows = db.prepare('SELECT * FROM raw_records WHERE connection_id = ? ORDER BY fetched_at, record_key')
        .all(connectionId) as Row[]
      return rows.map(rowToRawRecord)
    },

    upsertExecutions: (records) => insertCount(records, `INSERT OR IGNORE INTO executions (
      execution_id, connection_id, exchange_id, exchange_record_id, raw_record_key, account_scope,
      market_kind, native_instrument_id, instrument_id, quote_asset, side, position_side,
      base_quantity, price, quote_quantity, fee, fee_asset, fee_type, realized_pnl,
      realized_pnl_asset, occurred_at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    (record: ExecutionRecord) => [
      record.executionId, record.connectionId, record.exchangeId, record.exchangeRecordId, record.rawRecordKey,
      record.accountScope, record.marketKind, record.nativeInstrumentId, record.instrumentId, record.quoteAsset,
      record.side, record.positionSide, record.baseQuantity, record.price, record.quoteQuantity, record.fee,
      record.feeAsset, record.feeType, record.realizedPnl, record.realizedPnlAsset, record.occurredAt, record.source
    ]),

    listExecutions: (connectionId) => {
      const rows = db.prepare('SELECT * FROM executions WHERE connection_id = ? ORDER BY occurred_at, execution_id')
        .all(connectionId) as Row[]
      return rows.map(rowToExecution)
    },

    upsertOrders: (records) => insertCount(records, `INSERT OR IGNORE INTO orders (
      order_id, connection_id, exchange_id, exchange_record_id, raw_record_key, account_scope,
      market_kind, native_instrument_id, instrument_id, side, order_type, status,
      base_quantity, filled_quantity, price, occurred_at, updated_at, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    (record: OrderRecord) => [
      record.orderId, record.connectionId, record.exchangeId, record.exchangeRecordId, record.rawRecordKey,
      record.accountScope, record.marketKind, record.nativeInstrumentId, record.instrumentId, record.side,
      record.orderType, record.status, record.baseQuantity, record.filledQuantity, record.price,
      record.occurredAt, record.updatedAt, record.source
    ]),

    listOrders: (connectionId) => {
      const rows = db.prepare('SELECT * FROM orders WHERE connection_id = ? ORDER BY occurred_at, order_id')
        .all(connectionId) as Row[]
      return rows.map(rowToOrder)
    },

    upsertIncomeEntries: (records) => insertCount(records, `INSERT OR IGNORE INTO income_entries (
      income_id, connection_id, exchange_id, exchange_record_id, raw_record_key, account_scope,
      market_kind, native_instrument_id, instrument_id, position_side, entry_type, raw_type,
      amount, asset, occurred_at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    (record: IncomeRecord) => [
      record.incomeId, record.connectionId, record.exchangeId, record.exchangeRecordId, record.rawRecordKey,
      record.accountScope, record.marketKind, record.nativeInstrumentId, record.instrumentId,
      record.positionSide, record.entryType, record.rawType, record.amount, record.asset,
      record.occurredAt, record.source
    ]),

    listIncomeEntries: (connectionId) => {
      const rows = db.prepare('SELECT * FROM income_entries WHERE connection_id = ? ORDER BY occurred_at, income_id')
        .all(connectionId) as Row[]
      return rows.map(rowToIncome)
    },

    applyReconstruction: (input) => {
      const { connectionId, exchangeId, windowStart, result, appliedAt } = input
      db.exec('BEGIN IMMEDIATE')
      try {
        const existing = db.prepare(`SELECT trade_id, closed_at, last_execution_at FROM trades
          WHERE connection_id = ? AND exchange_id = ?`).all(connectionId, exchangeId) as Row[]
        const affected = existing.filter((row) =>
          windowStart === null
          || (stringOrNull(row.last_execution_at) ?? '') >= windowStart
          || row.closed_at === null).map((row) => text(row, 'trade_id'))

        if (windowStart === null) {
          db.prepare('UPDATE income_entries SET assignment_status = ?, assigned_trade_id = NULL, reason_code = NULL WHERE connection_id = ? AND exchange_id = ?')
            .run('unassigned', connectionId, exchangeId)
        } else {
          db.prepare(`UPDATE income_entries SET assignment_status = ?, assigned_trade_id = NULL, reason_code = NULL
            WHERE connection_id = ? AND exchange_id = ? AND occurred_at >= ?`)
            .run('unassigned', connectionId, exchangeId, windowStart)
        }
        for (const tradeId of affected) {
          db.prepare('UPDATE income_entries SET assignment_status = ?, assigned_trade_id = NULL, reason_code = NULL WHERE connection_id = ? AND exchange_id = ? AND assigned_trade_id = ?')
            .run('unassigned', connectionId, exchangeId, tradeId)
          db.prepare('DELETE FROM trade_execution_links WHERE trade_id = ?').run(tradeId)
          db.prepare('DELETE FROM trade_income_links WHERE trade_id = ?').run(tradeId)
          db.prepare('DELETE FROM trades WHERE trade_id = ?').run(tradeId)
        }

        const versionStmt = db.prepare('SELECT version, snapshot_json FROM trade_versions WHERE trade_id = ? ORDER BY version DESC LIMIT 1')
        const insertVersion = db.prepare('INSERT OR IGNORE INTO trade_versions (version_id, trade_id, version, created_at, snapshot_json) VALUES (?, ?, ?, ?, ?)')
        const upsertTrade = db.prepare(`INSERT INTO trades (
          trade_id, connection_id, exchange_id, status, opened_at, closed_at, last_execution_at,
          version, latest_version_id, trade_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(trade_id) DO UPDATE SET
            connection_id = excluded.connection_id, exchange_id = excluded.exchange_id,
            status = excluded.status, opened_at = excluded.opened_at, closed_at = excluded.closed_at,
            last_execution_at = excluded.last_execution_at, version = excluded.version,
            latest_version_id = excluded.latest_version_id, trade_json = excluded.trade_json`)
        for (const trade of result.trades) {
          const latestVersionRow = versionStmt.get(trade.tradeId) as Row | undefined
          const latestSnapshot = latestVersionRow === undefined
            ? null : parseTradeSnapshot(parseJson(latestVersionRow.snapshot_json))
          let stored: Trade
          if (latestSnapshot !== null && latestVersionRow !== undefined
            && tradeIdentity(latestSnapshot) === tradeIdentity(trade)) {
            stored = { ...trade, version: count(latestVersionRow.version), latestVersionId: latestSnapshot.latestVersionId }
          } else {
            const nextVersion = latestVersionRow === undefined ? 1 : count(latestVersionRow.version) + 1
            const versionId = `tv_${digest([trade.tradeId, String(nextVersion), tradeIdentity(trade)])}`
            stored = { ...trade, version: nextVersion, latestVersionId: versionId }
            insertVersion.run(versionId, trade.tradeId, nextVersion, appliedAt, JSON.stringify(stored))
          }
          upsertTrade.run(
            stored.tradeId, stored.connectionId, stored.exchangeId, stored.status, stored.openedAt,
            stored.closedAt, stored.lastExecutionAt, stored.version, stored.latestVersionId, JSON.stringify(stored)
          )
        }
        const insertExecLink = db.prepare(`INSERT OR IGNORE INTO trade_execution_links
          (trade_id, execution_id, role, base_quantity, price, occurred_at) VALUES (?, ?, ?, ?, ?, ?)`)
        for (const link of result.executionLinks) {
          insertExecLink.run(link.tradeId, link.executionId, link.role, link.baseQuantity, link.price, link.occurredAt)
        }
        const insertIncomeLink = db.prepare(`INSERT OR IGNORE INTO trade_income_links
          (trade_id, income_id, entry_type, amount, asset) VALUES (?, ?, ?, ?, ?)`)
        for (const link of result.incomeLinks) {
          insertIncomeLink.run(link.tradeId, link.incomeId, link.entryType, link.amount, link.asset)
        }
        const assignStmt = db.prepare(`UPDATE income_entries SET assignment_status = ?, assigned_trade_id = ?, reason_code = ?
          WHERE income_id = ? AND connection_id = ? AND exchange_id = ?`)
        for (const assignment of result.assignments) {
          assignStmt.run(
            assignment.assignmentStatus, assignment.assignedTradeId, assignment.reasonCode,
            assignment.incomeId, connectionId, exchangeId
          )
        }
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },

    readTrades: (connectionId) => {
      const rows = (connectionId === undefined
        ? db.prepare('SELECT trade_json FROM trades ORDER BY opened_at, trade_id').all()
        : db.prepare('SELECT trade_json FROM trades WHERE connection_id = ? ORDER BY opened_at, trade_id').all(connectionId)) as Row[]
      return rows.map((row) => parseTradeSnapshot(parseJson(row.trade_json)))
    },

    readTrade: (tradeId) => {
      const row = db.prepare('SELECT trade_json FROM trades WHERE trade_id = ?').get(tradeId) as Row | undefined
      return row === undefined ? null : parseTradeSnapshot(parseJson(row.trade_json))
    },

    readTradeVersions: (tradeId) => {
      const rows = db.prepare('SELECT version_id, trade_id, version, created_at, snapshot_json FROM trade_versions WHERE trade_id = ? ORDER BY version')
        .all(tradeId) as Row[]
      return rows.map((row) => ({
        versionId: text(row, 'version_id'), tradeId: text(row, 'trade_id'), version: count(row.version),
        createdAt: text(row, 'created_at'), snapshot: parseTradeSnapshot(parseJson(row.snapshot_json))
      }))
    },

    readExecutionLinks: (tradeId) => {
      const rows = db.prepare('SELECT trade_id, execution_id, role, base_quantity, price, occurred_at FROM trade_execution_links WHERE trade_id = ? ORDER BY occurred_at, execution_id, role')
        .all(tradeId) as Row[]
      return rows.map((row) => ({
        tradeId: text(row, 'trade_id'), executionId: text(row, 'execution_id'),
        role: text(row, 'role') as TradeExecutionLink['role'],
        baseQuantity: nullableText(row, 'base_quantity'), price: nullableText(row, 'price'),
        occurredAt: text(row, 'occurred_at')
      }))
    },

    readIncomeLinks: (tradeId) => {
      const rows = db.prepare('SELECT trade_id, income_id, entry_type, amount, asset FROM trade_income_links WHERE trade_id = ?')
        .all(tradeId) as Row[]
      return rows.map((row) => ({
        tradeId: text(row, 'trade_id'), incomeId: text(row, 'income_id'),
        entryType: text(row, 'entry_type') as TradeIncomeLink['entryType'],
        amount: nullableText(row, 'amount'), asset: nullableText(row, 'asset')
      }))
    },

    readUnassignedIncome: (connectionId) => {
      const rows = db.prepare(`SELECT income_id, connection_id, exchange_id, entry_type, amount, asset,
        occurred_at, instrument_id, native_instrument_id, reason_code FROM income_entries
        WHERE connection_id = ? AND assignment_status = 'unassigned' AND reason_code IS NOT NULL
        ORDER BY occurred_at, income_id`).all(connectionId) as Row[]
      return rows.map((row) => {
        const reasonCode = text(row, 'reason_code')
        if (!REASON_SET.has(reasonCode)) throw new Error('trade-ledger-corrupt')
        const amount = nullableText(row, 'amount')
        return {
          id: text(row, 'income_id'), connectionId: text(row, 'connection_id'), exchangeId: text(row, 'exchange_id'),
          entryType: text(row, 'entry_type') as UnassignedIncomeEntry['entryType'],
          amount, asset: nullableText(row, 'asset'), occurredAt: text(row, 'occurred_at'),
          instrumentId: nullableText(row, 'instrument_id'), nativeInstrumentId: nullableText(row, 'native_instrument_id'),
          reasonCode: reasonCode as ReasonCode, availability: amount === null ? 'missing' : 'available'
        }
      })
    },

    writeCursor: (cursor) => {
      db.prepare(`INSERT INTO sync_cursors (connection_id, exchange_id, stream, cursor, updated_at)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT(connection_id, exchange_id, stream) DO UPDATE SET
          cursor = excluded.cursor, updated_at = excluded.updated_at`)
        .run(cursor.connectionId, cursor.exchangeId, cursor.stream, cursor.cursor, cursor.updatedAt)
    },

    readCursor: (connectionId, exchangeId, stream) => {
      const row = db.prepare('SELECT * FROM sync_cursors WHERE connection_id = ? AND exchange_id = ? AND stream = ?')
        .get(connectionId, exchangeId, stream) as Row | undefined
      if (row === undefined) return null
      return {
        connectionId: text(row, 'connection_id'), exchangeId: text(row, 'exchange_id'),
        stream: text(row, 'stream') as SyncCursor['stream'], cursor: nullableText(row, 'cursor'),
        updatedAt: text(row, 'updated_at')
      }
    },

    startSyncRun: (run) => {
      db.prepare(`INSERT INTO sync_runs (run_id, connection_id, exchange_id, kind, status, started_at,
        finished_at, fetched_count, inserted_count, duplicate_count, failure_reason_code)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(run.runId, run.connectionId, run.exchangeId, run.kind, run.status, run.startedAt,
          run.finishedAt, run.counts.fetched, run.counts.inserted, run.counts.duplicates, run.failureReasonCode)
    },

    finishSyncRun: (runId, status, counts, finishedAt, failureReasonCode) => {
      db.prepare(`UPDATE sync_runs SET status = ?, finished_at = ?, fetched_count = ?, inserted_count = ?,
        duplicate_count = ?, failure_reason_code = ? WHERE run_id = ?`)
        .run(status, finishedAt, counts.fetched, counts.inserted, counts.duplicates, failureReasonCode, runId)
    },

    listSyncRuns: (connectionId) => {
      const rows = (connectionId === undefined
        ? db.prepare('SELECT * FROM sync_runs ORDER BY started_at, run_id').all()
        : db.prepare('SELECT * FROM sync_runs WHERE connection_id = ? ORDER BY started_at, run_id').all(connectionId)) as Row[]
      return rows.map((row) => {
        const failure = nullableText(row, 'failure_reason_code')
        if (failure !== null && !REASON_SET.has(failure)) throw new Error('trade-ledger-corrupt')
        return {
          runId: text(row, 'run_id'), connectionId: text(row, 'connection_id'), exchangeId: text(row, 'exchange_id'),
          kind: text(row, 'kind') as SyncRunKind, status: text(row, 'status') as SyncRunStatus,
          startedAt: text(row, 'started_at'), finishedAt: nullableText(row, 'finished_at'),
          counts: {
            fetched: count(row.fetched_count), inserted: count(row.inserted_count),
            duplicates: count(row.duplicate_count)
          },
          failureReasonCode: failure as ReasonCode | null
        }
      })
    },

    close: () => { db.close() }
  })
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

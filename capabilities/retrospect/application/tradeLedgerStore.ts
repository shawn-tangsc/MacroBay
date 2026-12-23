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
  SyncRun, SyncRunKind, SyncRunStatus, Trade, TradeBackfillState, TradeExecutionLink,
  TradeIncomeLink, TradeVersion, UnassignedIncomeEntry
} from '../contracts/tradeLedger'
import { digest } from '../domain/tradeDecimal'
import {
  assertScopedId, count, nullableText, parseJson, parseTradeSnapshot, rowToExecution, rowToIncome,
  rowToOrder, rowToRawRecord, text, tradeIdentity, type Row
} from './tradeLedgerRows'
import { ensureTradeLedgerSchema } from './tradeLedgerSchema'

const REASON_SET = new Set<string>(REASON_CODES)

export type ApplyReconstructionInput = Readonly<{
  connectionId: string
  exchangeId: string
  /** 按市场的窗口；derivative 窗口内替换/窗口外保留，spot 全量重建该连接全部现货交易。 */
  windows: Readonly<{ spot: string | null; derivative: string | null }>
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
  readBackfillStates: (connectionId: string, marketKind?: TradeBackfillState['marketKind']) => readonly TradeBackfillState[]
  writeBackfillState: (state: TradeBackfillState) => void
  /** 只删超期 sync_runs（超过 90 天或每连接超过 200 条），不碰账本/复盘/版本/元数据。 */
  pruneSyncRuns: (nowIso: string, maxAgeDays?: number, perConnectionMax?: number) => number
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

    upsertExecutions: (records) => {
      for (const record of records) assertScopedId('execution', record.connectionId, record.exchangeId, record.executionId)
      return insertCount(records, `INSERT OR IGNORE INTO executions (
      execution_id, connection_id, exchange_id, exchange_record_id, raw_record_key, account_scope,
      market_kind, native_instrument_id, instrument_id, quote_asset, side, position_side,
      base_quantity, native_quantity, native_quantity_unit, contract_size, price, quote_quantity,
      fee, fee_asset, fee_type, realized_pnl,
      realized_pnl_asset, occurred_at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    (record: ExecutionRecord) => [
      record.executionId, record.connectionId, record.exchangeId, record.exchangeRecordId, record.rawRecordKey,
      record.accountScope, record.marketKind, record.nativeInstrumentId, record.instrumentId, record.quoteAsset,
      record.side, record.positionSide, record.baseQuantity, record.nativeQuantity,
      record.nativeQuantityUnit, record.contractSize, record.price, record.quoteQuantity, record.fee,
      record.feeAsset, record.feeType, record.realizedPnl, record.realizedPnlAsset, record.occurredAt, record.source
    ])
    },

    listExecutions: (connectionId) => {
      const rows = db.prepare('SELECT * FROM executions WHERE connection_id = ? ORDER BY occurred_at, execution_id')
        .all(connectionId) as Row[]
      return rows.map(rowToExecution)
    },

    upsertOrders: (records) => {
      for (const record of records) assertScopedId('order', record.connectionId, record.exchangeId, record.orderId)
      return insertCount(records, `INSERT OR IGNORE INTO orders (
      order_id, connection_id, exchange_id, exchange_record_id, raw_record_key, account_scope,
      market_kind, native_instrument_id, instrument_id, side, order_type, status,
      base_quantity, filled_quantity, price, occurred_at, updated_at, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    (record: OrderRecord) => [
      record.orderId, record.connectionId, record.exchangeId, record.exchangeRecordId, record.rawRecordKey,
      record.accountScope, record.marketKind, record.nativeInstrumentId, record.instrumentId, record.side,
      record.orderType, record.status, record.baseQuantity, record.filledQuantity, record.price,
      record.occurredAt, record.updatedAt, record.source
    ])
    },

    listOrders: (connectionId) => {
      const rows = db.prepare('SELECT * FROM orders WHERE connection_id = ? ORDER BY occurred_at, order_id')
        .all(connectionId) as Row[]
      return rows.map(rowToOrder)
    },

    upsertIncomeEntries: (records) => {
      for (const record of records) assertScopedId('income', record.connectionId, record.exchangeId, record.incomeId)
      return insertCount(records, `INSERT OR IGNORE INTO income_entries (
      income_id, connection_id, exchange_id, exchange_record_id, raw_record_key, account_scope,
      market_kind, native_instrument_id, instrument_id, position_side, entry_type, raw_type,
      amount, asset, occurred_at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    (record: IncomeRecord) => [
      record.incomeId, record.connectionId, record.exchangeId, record.exchangeRecordId, record.rawRecordKey,
      record.accountScope, record.marketKind, record.nativeInstrumentId, record.instrumentId,
      record.positionSide, record.entryType, record.rawType, record.amount, record.asset,
      record.occurredAt, record.source
    ])
    },

    listIncomeEntries: (connectionId) => {
      const rows = db.prepare('SELECT * FROM income_entries WHERE connection_id = ? ORDER BY occurred_at, income_id')
        .all(connectionId) as Row[]
      return rows.map(rowToIncome)
    },

    applyReconstruction: (input) => {
      const { connectionId, exchangeId, windows, result, appliedAt } = input
      db.exec('BEGIN IMMEDIATE')
      try {
        const existing = db.prepare(`SELECT trade_id, market_kind, last_execution_at FROM trades
          WHERE connection_id = ? AND exchange_id = ?`).all(connectionId, exchangeId) as Row[]
        const resultIds = new Set(result.trades.map((trade) => trade.tradeId))
        const affected: Array<{ tradeId: string; marketKind: 'spot' | 'derivative' }> = []
        for (const row of existing) {
          const tradeId = text(row, 'trade_id')
          const marketKind = text(row, 'market_kind') === 'spot' ? 'spot' as const : 'derivative' as const
          if (marketKind === 'spot') {
            // 现货全量重建该连接全部现货交易。
            affected.push({ tradeId, marketKind })
            continue
          }
          const windowStart = windows.derivative
          if (windowStart === null || resultIds.has(tradeId)
            || (stringOrNull(row.last_execution_at) ?? '') >= windowStart) {
            affected.push({ tradeId, marketKind })
          }
        }
        const resetIncomeIds = new Set<string>()
        const collectReset = (marketKind: 'spot' | 'derivative', windowStart: string | null): void => {
          const rows = (windowStart === null
            ? db.prepare(`SELECT income_id FROM income_entries
              WHERE connection_id = ? AND exchange_id = ? AND market_kind = ?`)
              .all(connectionId, exchangeId, marketKind)
            : db.prepare(`SELECT income_id FROM income_entries
              WHERE connection_id = ? AND exchange_id = ? AND market_kind = ? AND occurred_at >= ?`)
              .all(connectionId, exchangeId, marketKind, windowStart)) as Row[]
          for (const row of rows) resetIncomeIds.add(text(row, 'income_id'))
          if (windowStart === null) {
            db.prepare(`UPDATE income_entries SET assignment_status = ?, assigned_trade_id = NULL, reason_code = NULL
              WHERE connection_id = ? AND exchange_id = ? AND market_kind = ?`)
              .run('unassigned', connectionId, exchangeId, marketKind)
          } else {
            db.prepare(`UPDATE income_entries SET assignment_status = ?, assigned_trade_id = NULL, reason_code = NULL
              WHERE connection_id = ? AND exchange_id = ? AND market_kind = ? AND occurred_at >= ?`)
              .run('unassigned', connectionId, exchangeId, marketKind, windowStart)
          }
        }
        collectReset('spot', null)
        collectReset('derivative', windows.derivative == null ? null : windows.derivative)
        for (const item of affected) {
          const { tradeId, marketKind } = item
          const windowStart = marketKind === 'spot' ? null : windows.derivative
          if (marketKind === 'derivative' && windowStart !== null && resultIds.has(tradeId)) {
            // 交易仍在本轮结果里：只替换窗口内链接，窗口外的历史链接保留。
            db.prepare('DELETE FROM trade_execution_links WHERE trade_id = ? AND occurred_at >= ?')
              .run(tradeId, windowStart)
            db.prepare(`DELETE FROM trade_income_links WHERE trade_id = ? AND income_id IN (
              SELECT income_id FROM income_entries
              WHERE connection_id = ? AND exchange_id = ? AND occurred_at >= ?)`)
              .run(tradeId, connectionId, exchangeId, windowStart)
          } else {
            db.prepare('DELETE FROM trade_execution_links WHERE trade_id = ?').run(tradeId)
            db.prepare('DELETE FROM trade_income_links WHERE trade_id = ?').run(tradeId)
          }
          db.prepare('DELETE FROM trades WHERE trade_id = ?').run(tradeId)
        }
        const versionStmt = db.prepare('SELECT version, snapshot_json FROM trade_versions WHERE trade_id = ? ORDER BY version DESC LIMIT 1')
        const insertVersion = db.prepare('INSERT OR IGNORE INTO trade_versions (version_id, trade_id, version, created_at, snapshot_json) VALUES (?, ?, ?, ?, ?)')
        const upsertTrade = db.prepare(`INSERT INTO trades (
          trade_id, connection_id, exchange_id, market_kind, status, opened_at, closed_at, last_execution_at,
          version, latest_version_id, trade_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(trade_id) DO UPDATE SET
            connection_id = excluded.connection_id, exchange_id = excluded.exchange_id,
            market_kind = excluded.market_kind,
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
            stored.tradeId, stored.connectionId, stored.exchangeId, stored.marketKind, stored.status, stored.openedAt,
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
        const checkStmt = db.prepare(`SELECT assignment_status, reason_code FROM income_entries
          WHERE connection_id = ? AND exchange_id = ? AND income_id = ?`)
        for (const incomeId of resetIncomeIds) {
          const row = checkStmt.get(connectionId, exchangeId, incomeId) as Row | undefined
          if (row === undefined) continue
          const status = stringOrNull(row.assignment_status)
          const reason = stringOrNull(row.reason_code)
          if (status === 'assigned') continue
          if (status === 'unassigned' && reason !== null && REASON_SET.has(reason)) continue
          throw new Error('trade-ledger-assignment-incomplete')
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
      const rows = db.prepare(`SELECT l.trade_id, l.income_id, l.entry_type, l.amount, l.asset,
        i.occurred_at AS occurred_at FROM trade_income_links l
        LEFT JOIN income_entries i ON i.income_id = l.income_id
        WHERE l.trade_id = ?`).all(tradeId) as Row[]
      return rows.map((row) => ({
        tradeId: text(row, 'trade_id'), incomeId: text(row, 'income_id'),
        entryType: text(row, 'entry_type') as TradeIncomeLink['entryType'],
        amount: nullableText(row, 'amount'), asset: nullableText(row, 'asset'),
        occurredAt: nullableText(row, 'occurred_at')
      }))
    },

    readUnassignedIncome: (connectionId) => {
      const rows = db.prepare(`SELECT income_id, connection_id, exchange_id, account_scope, market_kind,
        entry_type, amount, asset, occurred_at, instrument_id, native_instrument_id, reason_code FROM income_entries
        WHERE connection_id = ? AND assignment_status = 'unassigned' AND reason_code IS NOT NULL
        ORDER BY occurred_at, income_id`).all(connectionId) as Row[]
      return rows.map((row) => {
        const reasonCode = text(row, 'reason_code')
        if (!REASON_SET.has(reasonCode)) throw new Error('trade-ledger-corrupt')
        const amount = nullableText(row, 'amount')
        const marketKind = text(row, 'market_kind')
        if (marketKind !== 'spot' && marketKind !== 'derivative') throw new Error('trade-ledger-corrupt')
        return {
          id: text(row, 'income_id'), connectionId: text(row, 'connection_id'), exchangeId: text(row, 'exchange_id'),
          accountScope: text(row, 'account_scope'), marketKind,
          entryType: text(row, 'entry_type') as UnassignedIncomeEntry['entryType'],
          amount, asset: nullableText(row, 'asset'), occurredAt: text(row, 'occurred_at'),
          instrumentId: nullableText(row, 'instrument_id'), nativeInstrumentId: nullableText(row, 'native_instrument_id'),
          reasonCode: reasonCode as ReasonCode, availability: amount === null ? 'unavailable' : 'available'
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

    readBackfillStates: (connectionId, marketKind) => {
      const rows = (marketKind === undefined
        ? db.prepare('SELECT * FROM trade_backfill_state WHERE connection_id = ? ORDER BY market_kind, symbol_key').all(connectionId)
        : db.prepare('SELECT * FROM trade_backfill_state WHERE connection_id = ? AND market_kind = ? ORDER BY symbol_key').all(connectionId, marketKind)) as Row[]
      return rows.map((row) => {
        const marketKind = text(row, 'market_kind')
        if (marketKind !== 'spot' && marketKind !== 'derivative') throw new Error('trade-ledger-corrupt')
        return {
          connectionId: text(row, 'connection_id'), exchangeId: text(row, 'exchange_id'),
          marketKind,
          symbolKey: text(row, 'symbol_key'), earliestTradeId: nullableText(row, 'earliest_trade_id'),
          earliestAt: nullableText(row, 'earliest_at'), resumeTradeId: nullableText(row, 'resume_trade_id'),
          completedAt: nullableText(row, 'completed_at'), updatedAt: text(row, 'updated_at')
        }
      })
    },

    writeBackfillState: (state) => {
      db.prepare(`INSERT INTO trade_backfill_state (
        connection_id, exchange_id, market_kind, symbol_key, earliest_trade_id, earliest_at,
        resume_trade_id, completed_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(connection_id, exchange_id, market_kind, symbol_key) DO UPDATE SET
          earliest_trade_id = excluded.earliest_trade_id, earliest_at = excluded.earliest_at,
          resume_trade_id = excluded.resume_trade_id,
          completed_at = excluded.completed_at, updated_at = excluded.updated_at`)
        .run(state.connectionId, state.exchangeId, state.marketKind, state.symbolKey,
          state.earliestTradeId, state.earliestAt, state.resumeTradeId, state.completedAt, state.updatedAt)
    },

    pruneSyncRuns: (nowIso, maxAgeDays = 90, perConnectionMax = 200) => {
      const nowMs = Date.parse(nowIso)
      let deleted = 0
      db.exec('BEGIN IMMEDIATE')
      try {
        if (Number.isFinite(nowMs)) {
          const cutoff = new Date(nowMs - maxAgeDays * 24 * 60 * 60 * 1_000).toISOString()
          const result = db.prepare('DELETE FROM sync_runs WHERE started_at < ?').run(cutoff)
          deleted += count(result.changes)
        }
        const connections = db.prepare('SELECT DISTINCT connection_id, exchange_id FROM sync_runs').all() as Row[]
        for (const row of connections) {
          const keep = db.prepare(`SELECT run_id FROM sync_runs WHERE connection_id = ? AND exchange_id = ?
            ORDER BY started_at DESC, run_id DESC LIMIT ?`)
            .all(text(row, 'connection_id'), text(row, 'exchange_id'), perConnectionMax) as Row[]
          const keepIds = keep.map((item) => text(item, 'run_id'))
          const all = db.prepare('SELECT run_id FROM sync_runs WHERE connection_id = ? AND exchange_id = ?')
            .all(text(row, 'connection_id'), text(row, 'exchange_id')) as Row[]
          for (const item of all) {
            const id = text(item, 'run_id')
            if (keepIds.includes(id)) continue
            const result = db.prepare('DELETE FROM sync_runs WHERE run_id = ?').run(id)
            deleted += count(result.changes)
          }
        }
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
      return deleted
    },

    close: () => { db.close() }
  })
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

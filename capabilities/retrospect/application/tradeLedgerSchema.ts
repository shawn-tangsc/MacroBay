/**
 * `retrospect.sqlite` 交易账本表与 schema 版本（技术设计 §6.1，含 2026-12-23 市场分轨 v3）。
 *
 * v1 = 持仓快照 + 标的缓存；v2 追加交易账本表；v3 追加 trades.market_kind（旧行按 executions 回填）、
 * executions 的原始数量列、trade_backfill_state；v4 为 trade_backfill_state 增 resume_trade_id。迁移原地、单事务、幂等、不删表；读侧拒绝未来版本。
 */
import type { DatabaseSync } from 'node:sqlite'

import type { TradeMarketKind } from '../contracts/tradeLedger'

export const RETROSPECT_SCHEMA_VERSION = 4
export const RETROSPECT_MIN_SCHEMA_VERSION = 1

const TRADE_LEDGER_TABLES = [
  `CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS raw_records (
    connection_id TEXT NOT NULL,
    exchange_id TEXT NOT NULL,
    record_type TEXT NOT NULL,
    record_key TEXT NOT NULL,
    exchange_record_id TEXT,
    occurred_at TEXT,
    fetched_at TEXT NOT NULL,
    source TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    PRIMARY KEY (connection_id, exchange_id, record_type, record_key)
  )`,
  `CREATE TABLE IF NOT EXISTS executions (
    execution_id TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL,
    exchange_id TEXT NOT NULL,
    exchange_record_id TEXT,
    raw_record_key TEXT NOT NULL,
    account_scope TEXT NOT NULL,
    market_kind TEXT NOT NULL,
    native_instrument_id TEXT NOT NULL,
    instrument_id TEXT,
    quote_asset TEXT,
    side TEXT NOT NULL,
    position_side TEXT NOT NULL,
    base_quantity TEXT,
    native_quantity TEXT,
    native_quantity_unit TEXT,
    contract_size TEXT,
    price TEXT,
    quote_quantity TEXT,
    fee TEXT,
    fee_asset TEXT,
    fee_type TEXT NOT NULL,
    realized_pnl TEXT,
    realized_pnl_asset TEXT,
    occurred_at TEXT NOT NULL,
    source TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS orders (
    order_id TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL,
    exchange_id TEXT NOT NULL,
    exchange_record_id TEXT,
    raw_record_key TEXT NOT NULL,
    account_scope TEXT NOT NULL,
    market_kind TEXT NOT NULL,
    native_instrument_id TEXT NOT NULL,
    instrument_id TEXT,
    side TEXT NOT NULL,
    order_type TEXT,
    status TEXT NOT NULL,
    base_quantity TEXT,
    filled_quantity TEXT,
    price TEXT,
    occurred_at TEXT NOT NULL,
    updated_at TEXT,
    source TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS income_entries (
    income_id TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL,
    exchange_id TEXT NOT NULL,
    exchange_record_id TEXT,
    raw_record_key TEXT NOT NULL,
    account_scope TEXT NOT NULL,
    market_kind TEXT NOT NULL,
    native_instrument_id TEXT,
    instrument_id TEXT,
    position_side TEXT NOT NULL,
    entry_type TEXT NOT NULL,
    raw_type TEXT,
    amount TEXT,
    asset TEXT,
    occurred_at TEXT NOT NULL,
    source TEXT NOT NULL,
    assignment_status TEXT NOT NULL DEFAULT 'unassigned',
    assigned_trade_id TEXT,
    reason_code TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS trades (
    trade_id TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL,
    exchange_id TEXT NOT NULL,
    market_kind TEXT NOT NULL,
    status TEXT NOT NULL,
    opened_at TEXT NOT NULL,
    closed_at TEXT,
    last_execution_at TEXT NOT NULL,
    version INTEGER NOT NULL,
    latest_version_id TEXT NOT NULL,
    trade_json TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS trade_versions (
    version_id TEXT PRIMARY KEY,
    trade_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    UNIQUE (trade_id, version)
  )`,
  `CREATE TABLE IF NOT EXISTS trade_execution_links (
    trade_id TEXT NOT NULL,
    execution_id TEXT NOT NULL,
    role TEXT NOT NULL,
    base_quantity TEXT,
    price TEXT,
    occurred_at TEXT NOT NULL,
    PRIMARY KEY (trade_id, execution_id, role)
  )`,
  `CREATE TABLE IF NOT EXISTS trade_income_links (
    trade_id TEXT NOT NULL,
    income_id TEXT NOT NULL,
    entry_type TEXT NOT NULL,
    amount TEXT,
    asset TEXT,
    PRIMARY KEY (trade_id, income_id, entry_type)
  )`,
  `CREATE TABLE IF NOT EXISTS sync_cursors (
    connection_id TEXT NOT NULL,
    exchange_id TEXT NOT NULL,
    stream TEXT NOT NULL,
    cursor TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (connection_id, exchange_id, stream)
  )`,
  `CREATE TABLE IF NOT EXISTS sync_runs (
    run_id TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL,
    exchange_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    fetched_count INTEGER NOT NULL DEFAULT 0,
    inserted_count INTEGER NOT NULL DEFAULT 0,
    duplicate_count INTEGER NOT NULL DEFAULT 0,
    failure_reason_code TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS trade_backfill_state (
    connection_id TEXT NOT NULL,
    exchange_id TEXT NOT NULL,
    market_kind TEXT NOT NULL,
    symbol_key TEXT NOT NULL,
    earliest_trade_id TEXT,
    earliest_at TEXT,
    resume_trade_id TEXT,
    completed_at TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (connection_id, exchange_id, market_kind, symbol_key)
  )`,
]

const TRADE_LEDGER_INDEXES = [
  `CREATE INDEX IF NOT EXISTS idx_executions_connection ON executions (connection_id, exchange_id, occurred_at)`,
  `CREATE INDEX IF NOT EXISTS idx_income_connection ON income_entries (connection_id, exchange_id, occurred_at)`,
  `CREATE INDEX IF NOT EXISTS idx_trades_connection ON trades (connection_id, exchange_id, market_kind, opened_at)`,
  `CREATE INDEX IF NOT EXISTS idx_sync_runs_connection ON sync_runs (connection_id, exchange_id, started_at)`
]

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: unknown }>
  return rows.some((row) => row.name === column)
}

function addColumnIfMissing(db: DatabaseSync, table: string, column: string, definition: string): void {
  if (!hasColumn(db, table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
}

function upgradeSnapshotJson(
  raw: unknown, marketKind: TradeMarketKind
): string | null {
  if (typeof raw !== 'string') return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
  const record = parsed as Record<string, unknown>
  let changed = false
  if (record.marketKind === undefined) {
    record.marketKind = marketKind
    changed = true
  }
  if (typeof record.realizedPnl === 'object' && record.realizedPnl !== null) {
    const realized = record.realizedPnl as Record<string, unknown>
    if (realized.otherIncome === undefined) {
      realized.otherIncome = null
      changed = true
    }
  }
  return changed ? JSON.stringify(record) : null
}

function migrateV3(db: DatabaseSync, now: string): void {
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const statement of TRADE_LEDGER_TABLES) db.exec(statement)
    addColumnIfMissing(db, 'trade_backfill_state', 'resume_trade_id', 'TEXT')
    addColumnIfMissing(db, 'executions', 'native_quantity', 'TEXT')
    addColumnIfMissing(db, 'executions', 'native_quantity_unit', 'TEXT')
    addColumnIfMissing(db, 'executions', 'contract_size', 'TEXT')
    if (!hasColumn(db, 'trades', 'market_kind')) {
      db.exec("ALTER TABLE trades ADD COLUMN market_kind TEXT NOT NULL DEFAULT 'derivative'")
    }
    for (const statement of TRADE_LEDGER_INDEXES) db.exec(statement)
    // 旧 v2 交易按关联 executions.market_kind 回填（无关联的旧行保持默认 derivative，不删行）。
    db.exec(`UPDATE trades SET market_kind = COALESCE((
      SELECT e.market_kind FROM executions e
      JOIN trade_execution_links l ON l.execution_id = e.execution_id
      WHERE l.trade_id = trades.trade_id LIMIT 1
    ), 'derivative')`)

    const tradeRows = db.prepare('SELECT trade_id, market_kind, trade_json FROM trades').all() as Array<Record<string, unknown>>
    const updateTradeJson = db.prepare('UPDATE trades SET trade_json = ? WHERE trade_id = ?')
    const marketByTrade = new Map<string, TradeMarketKind>()
    for (const row of tradeRows) {
      if (typeof row.trade_id !== 'string') continue
      const marketKind: TradeMarketKind = row.market_kind === 'spot' ? 'spot' : 'derivative'
      marketByTrade.set(row.trade_id, marketKind)
      const upgraded = upgradeSnapshotJson(row.trade_json, marketKind)
      if (upgraded !== null) updateTradeJson.run(upgraded, row.trade_id)
    }
    const versionRows = db.prepare('SELECT version_id, trade_id, snapshot_json FROM trade_versions').all() as Array<Record<string, unknown>>
    const updateVersionJson = db.prepare('UPDATE trade_versions SET snapshot_json = ? WHERE version_id = ?')
    for (const row of versionRows) {
      if (typeof row.version_id !== 'string' || typeof row.trade_id !== 'string') continue
      const marketKind = marketByTrade.get(row.trade_id) ?? 'derivative'
      const upgraded = upgradeSnapshotJson(row.snapshot_json, marketKind)
      if (upgraded !== null) updateVersionJson.run(upgraded, row.version_id)
    }
    db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)')
      .run(RETROSPECT_MIN_SCHEMA_VERSION, now)
    db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(2, now)
    db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(3, now)
    db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)')
      .run(RETROSPECT_SCHEMA_VERSION, now)
    db.exec(`PRAGMA user_version=${RETROSPECT_SCHEMA_VERSION}`)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** 打开后调用：检查版本并原地迁移交易账本表。调用方负责关闭数据库。 */
export function ensureTradeLedgerSchema(db: DatabaseSync, now: string): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined
  const version = Number(row?.user_version ?? 0)
  if (version > RETROSPECT_SCHEMA_VERSION) throw new Error('storage-schema-unavailable')
  if (version >= RETROSPECT_SCHEMA_VERSION) return
  migrateV3(db, now)
}

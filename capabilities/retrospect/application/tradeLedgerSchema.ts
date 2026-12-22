/**
 * `retrospect.sqlite` 交易账本表与 schema 版本（技术设计 §6.1，B3-1）。
 *
 * schema v1 = 持仓快照 + 标的缓存；v2 追加交易账本表。迁移原地、单事务、幂等、不删表；
 * 读侧拒绝未来版本。
 */
import type { DatabaseSync } from 'node:sqlite'

export const RETROSPECT_SCHEMA_VERSION = 2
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
  `CREATE INDEX IF NOT EXISTS idx_executions_connection ON executions (connection_id, exchange_id, occurred_at)`,
  `CREATE INDEX IF NOT EXISTS idx_income_connection ON income_entries (connection_id, exchange_id, occurred_at)`,
  `CREATE INDEX IF NOT EXISTS idx_trades_connection ON trades (connection_id, exchange_id, opened_at)`,
  `CREATE INDEX IF NOT EXISTS idx_sync_runs_connection ON sync_runs (connection_id, exchange_id, started_at)`
]

/** 打开后调用：检查版本并原地迁移交易账本表。调用方负责关闭数据库。 */
export function ensureTradeLedgerSchema(db: DatabaseSync, now: string): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined
  const version = Number(row?.user_version ?? 0)
  if (version > RETROSPECT_SCHEMA_VERSION) throw new Error('storage-schema-unavailable')
  if (version >= RETROSPECT_SCHEMA_VERSION) return
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const statement of TRADE_LEDGER_TABLES) db.exec(statement)
    db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)')
      .run(RETROSPECT_MIN_SCHEMA_VERSION, now)
    db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)')
      .run(RETROSPECT_SCHEMA_VERSION, now)
    db.exec(`PRAGMA user_version=${RETROSPECT_SCHEMA_VERSION}`)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

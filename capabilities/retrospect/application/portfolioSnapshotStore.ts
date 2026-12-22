/**
 * `portfolio_snapshots` 存储（技术设计 §6.1）：每连接只保留最新一份，落在能力自有 SQLite 库。
 * - 读侧拒绝未来 schema 版本（fail-closed），当前 schemaVersion = 1；
 * - 损坏/形状不合法的行报错，不静默当空；不跨连接覆盖。
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { RETROSPECT_SCHEMA_VERSION } from './tradeLedgerSchema'

import { ACCOUNT_SNAPSHOT_STATUS_VALUES, type AccountSnapshot } from '../contracts/portfolioSnapshot'
import { AVAILABILITY_VALUES } from '../contracts/states'
import { isMoney } from '../domain/money'

export const PORTFOLIO_SNAPSHOT_SCHEMA_VERSION = 1

export type PortfolioSnapshotStore = Readonly<{
  read: (connectionId: string) => AccountSnapshot | null
  readAll: () => readonly AccountSnapshot[]
  write: (snapshot: AccountSnapshot) => void
  close: () => void
}>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isMoneyOrNull(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && isMoney(value))
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isAvailability(value: unknown): boolean {
  return typeof value === 'string' && (AVAILABILITY_VALUES as readonly string[]).includes(value)
}

function validBalance(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (typeof value.asset !== 'string' || value.asset.trim() === '') return false
  if (!isNullableString(value.nativeInstrumentId)) return false
  if (!isMoneyOrNull(value.free) || !isMoneyOrNull(value.locked) || !isMoneyOrNull(value.total)) return false
  if (!isAvailability(value.valuationAvailability)) return false
  if (value.valuation === null) return true
  if (!isRecord(value.valuation)) return false
  return typeof value.valuation.currency === 'string' && typeof value.valuation.price === 'string' && isMoney(value.valuation.price)
    && typeof value.valuation.value === 'string' && isMoney(value.valuation.value)
    && typeof value.valuation.priceObservedAt === 'string'
    && typeof value.valuation.source === 'string'
}

function validPosition(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (!isNullableString(value.instrumentId)) return false
  if (typeof value.nativeInstrumentId !== 'string' || value.nativeInstrumentId.trim() === '') return false
  if (value.positionSide !== null && value.positionSide !== 'long' && value.positionSide !== 'short') return false
  if (!isMoneyOrNull(value.quantity) || !isMoneyOrNull(value.nativeQuantity)) return false
  if (value.quantityUnit !== null && value.quantityUnit !== 'base' && value.quantityUnit !== 'contract') return false
  if (value.nativeQuantityUnit !== null && value.nativeQuantityUnit !== 'contract' && value.nativeQuantityUnit !== 'base') return false
  if (!isNullableString(value.baseAsset) || !isNullableString(value.quoteAsset) || !isNullableString(value.settlementAsset)) return false
  if (!isNullableString(value.marginAsset) || !isMoneyOrNull(value.contractSize)) return false
  for (const field of [
    'entryPrice', 'markPrice', 'liquidationPrice', 'notional', 'initialMargin', 'unrealizedPnl', 'leverage'
  ] as const) {
    if (!isMoneyOrNull(value[field])) return false
  }
  if (!isAvailability(value.availability)) return false
  return isStringArray(value.missingReasons)
}

function validSummary(value: unknown): boolean {
  if (value === null || value === undefined) return true
  if (!isRecord(value)) return false
  return isNullableString(value.equityAsset) && isMoneyOrNull(value.equity) && isMoneyOrNull(value.unrealizedPnl)
}

function validAccount(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (typeof value.accountScope !== 'string' || value.accountScope.trim() === '') return false
  if (value.wallet !== undefined && typeof value.wallet !== 'string') return false
  if (value.kind !== 'balances' && value.kind !== 'positions' && value.kind !== 'summary') return false
  if (value.status !== 'ok' && value.status !== 'unavailable') return false
  if (!isStringArray(value.missingReasons)) return false
  if (value.kind === 'balances') {
    if (value.balances !== undefined && (!Array.isArray(value.balances) || !value.balances.every(validBalance))) return false
    if (value.status === 'ok' && !Array.isArray(value.balances)) return false
  }
  if (value.kind === 'positions') {
    if (value.positions !== undefined && (!Array.isArray(value.positions) || !value.positions.every(validPosition))) return false
    if (value.status === 'ok' && !Array.isArray(value.positions)) return false
  }
  if (value.kind === 'summary') {
    if (!validSummary(value.summary)) return false
    if (value.status === 'ok' && value.summary === undefined) return false
  }
  return true
}

function parseSnapshot(value: unknown): AccountSnapshot {
  if (!isRecord(value)) throw new Error('snapshot-corrupt')
  if (
    typeof value.snapshotId !== 'string' || typeof value.connectionId !== 'string'
    || typeof value.exchangeId !== 'string' || typeof value.observedAt !== 'string'
    || typeof value.fetchedAt !== 'string'
    || typeof value.status !== 'string'
    || !(ACCOUNT_SNAPSHOT_STATUS_VALUES as readonly string[]).includes(value.status)
    || !Array.isArray(value.accounts) || !value.accounts.every(validAccount)
    || !isStringArray(value.missingReasons)
  ) {
    throw new Error('snapshot-corrupt')
  }
  return Object.freeze(value as unknown as AccountSnapshot)
}

export function createPortfolioSnapshotStore(filePath: string): PortfolioSnapshotStore {
  mkdirSync(dirname(filePath), { recursive: true })
  const db = openSqliteDatabase(filePath)
  try {
    const row = db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined
    const version = Number(row?.user_version ?? 0)
    if (version > RETROSPECT_SCHEMA_VERSION) throw new Error('storage-schema-unavailable')
    db.exec(`CREATE TABLE IF NOT EXISTS portfolio_snapshots (
      connection_id TEXT PRIMARY KEY,
      exchange_id TEXT NOT NULL,
      observed_at TEXT NOT NULL,
      fetched_at TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('complete','partial','unavailable')),
      snapshot_json TEXT NOT NULL
    )`)
    if (version < PORTFOLIO_SNAPSHOT_SCHEMA_VERSION) db.exec(`PRAGMA user_version=${PORTFOLIO_SNAPSHOT_SCHEMA_VERSION}`)
  } catch (error) {
    db.close()
    throw error
  }

  const readStmt = db.prepare('SELECT snapshot_json FROM portfolio_snapshots WHERE connection_id = ?')
  const readAllStmt = db.prepare('SELECT snapshot_json FROM portfolio_snapshots ORDER BY connection_id')
  const upsertStmt = db.prepare(`INSERT INTO portfolio_snapshots
    (connection_id, exchange_id, observed_at, fetched_at, status, snapshot_json)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(connection_id) DO UPDATE SET
      exchange_id = excluded.exchange_id,
      observed_at = excluded.observed_at,
      fetched_at = excluded.fetched_at,
      status = excluded.status,
      snapshot_json = excluded.snapshot_json`)

  return Object.freeze({
    read: (connectionId: string): AccountSnapshot | null => {
      const row = readStmt.get(connectionId) as { snapshot_json?: unknown } | undefined
      if (row?.snapshot_json === undefined) return null
      if (typeof row.snapshot_json !== 'string') throw new Error('snapshot-corrupt')
      let parsed: unknown
      try {
        parsed = JSON.parse(row.snapshot_json)
      } catch {
        throw new Error('snapshot-corrupt')
      }
      const snapshot = parseSnapshot(parsed)
      if (snapshot.connectionId !== connectionId) throw new Error('snapshot-corrupt')
      return snapshot
    },
    readAll: (): readonly AccountSnapshot[] => {
      const rows = readAllStmt.all() as Array<{ snapshot_json?: unknown }>
      return Object.freeze(rows.map((row) => {
        if (typeof row.snapshot_json !== 'string') throw new Error('snapshot-corrupt')
        let parsed: unknown
        try {
          parsed = JSON.parse(row.snapshot_json)
        } catch {
          throw new Error('snapshot-corrupt')
        }
        return parseSnapshot(parsed)
      }))
    },
    write: (snapshot: AccountSnapshot): void => {
      parseSnapshot(snapshot)
      upsertStmt.run(
        snapshot.connectionId,
        snapshot.exchangeId,
        snapshot.observedAt,
        snapshot.fetchedAt,
        snapshot.status,
        JSON.stringify(snapshot)
      )
    },
    close: (): void => { db.close() }
  })
}

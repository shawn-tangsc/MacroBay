/**
 * `portfolio_snapshots` 存储（技术设计 §6.1）：每连接只保留最新一份，落在能力自有 SQLite 库。
 * - 读侧拒绝未来 schema 版本（fail-closed），当前 schemaVersion = 1；
 * - 损坏/形状不合法的行报错，不静默当空；不跨连接覆盖。
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { ACCOUNT_SNAPSHOT_STATUS_VALUES, type AccountSnapshot } from '../contracts/portfolioSnapshot'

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

function parseSnapshot(value: unknown): AccountSnapshot {
  if (!isRecord(value)) throw new Error('snapshot-corrupt')
  if (
    typeof value.snapshotId !== 'string' || typeof value.connectionId !== 'string'
    || typeof value.exchangeId !== 'string' || typeof value.observedAt !== 'string'
    || typeof value.fetchedAt !== 'string'
    || typeof value.status !== 'string'
    || !(ACCOUNT_SNAPSHOT_STATUS_VALUES as readonly string[]).includes(value.status)
    || !Array.isArray(value.accounts) || !Array.isArray(value.missingReasons)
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
    if (version > PORTFOLIO_SNAPSHOT_SCHEMA_VERSION) throw new Error('storage-schema-unavailable')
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

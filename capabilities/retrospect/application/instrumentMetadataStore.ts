/**
 * `instrument_metadata` 缓存存储（技术设计 §6.1）：每交易所/市场最新一份，TTL 24 小时由上层判。
 * 未来 schema 拒读；损坏行报错；不碰别的交易所的行。
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { RETROSPECT_SCHEMA_VERSION } from './tradeLedgerSchema'

import type { InstrumentMeta } from '../contracts/exchangeDefinition'

export const INSTRUMENT_METADATA_SCHEMA_VERSION = 1

export type StoredInstrumentMetadata = Readonly<{
  instruments: readonly InstrumentMeta[]
  fetchedAt: string | null
}>

export type InstrumentMetadataStore = Readonly<{
  read: (exchangeId: string) => StoredInstrumentMetadata
  replace: (exchangeId: string, instruments: readonly InstrumentMeta[], fetchedAt: string) => void
  close: () => void
}>

export function createInstrumentMetadataStore(filePath: string): InstrumentMetadataStore {
  mkdirSync(dirname(filePath), { recursive: true })
  const db = openSqliteDatabase(filePath)
  try {
    const row = db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined
    const version = Number(row?.user_version ?? 0)
    if (version > RETROSPECT_SCHEMA_VERSION) throw new Error('storage-schema-unavailable')
    db.exec(`CREATE TABLE IF NOT EXISTS instrument_metadata (
      exchange_id TEXT NOT NULL,
      native_instrument_id TEXT NOT NULL,
      market_kind TEXT NOT NULL CHECK(market_kind IN ('spot','derivative')),
      base_asset TEXT NOT NULL,
      quote_asset TEXT NOT NULL,
      settlement_asset TEXT,
      contract_size TEXT,
      fetched_at TEXT NOT NULL,
      PRIMARY KEY (exchange_id, native_instrument_id, market_kind)
    )`)
    if (version < INSTRUMENT_METADATA_SCHEMA_VERSION) db.exec(`PRAGMA user_version=${INSTRUMENT_METADATA_SCHEMA_VERSION}`)
  } catch (error) {
    db.close()
    throw error
  }

  const readStmt = db.prepare(`SELECT native_instrument_id, market_kind, base_asset, quote_asset,
    settlement_asset, contract_size, fetched_at FROM instrument_metadata WHERE exchange_id = ?`)
  const deleteStmt = db.prepare('DELETE FROM instrument_metadata WHERE exchange_id = ?')
  const insertStmt = db.prepare(`INSERT INTO instrument_metadata
    (exchange_id, native_instrument_id, market_kind, base_asset, quote_asset, settlement_asset, contract_size, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)

  return Object.freeze({
    read: (exchangeId: string): StoredInstrumentMetadata => {
      const rows = readStmt.all(exchangeId) as Array<Record<string, unknown>>
      let fetchedAt: string | null = null
      const instruments: InstrumentMeta[] = []
      for (const row of rows) {
        const marketKind = row.market_kind === 'derivative' ? 'derivative' : row.market_kind === 'spot' ? 'spot' : null
        if (
          marketKind === null || typeof row.native_instrument_id !== 'string' || typeof row.base_asset !== 'string'
          || typeof row.quote_asset !== 'string' || typeof row.fetched_at !== 'string'
        ) throw new Error('instrument-metadata-corrupt')
        if (fetchedAt === null || row.fetched_at > fetchedAt) fetchedAt = row.fetched_at
        instruments.push(Object.freeze({
          exchangeId,
          nativeInstrumentId: row.native_instrument_id,
          marketKind,
          baseAsset: row.base_asset,
          quoteAsset: row.quote_asset,
          settlementAsset: typeof row.settlement_asset === 'string' && row.settlement_asset !== '' ? row.settlement_asset : null,
          contractSize: typeof row.contract_size === 'string' && row.contract_size !== '' ? row.contract_size : null
        }))
      }
      return Object.freeze({ instruments: Object.freeze(instruments), fetchedAt })
    },
    replace: (exchangeId: string, instruments: readonly InstrumentMeta[], fetchedAt: string): void => {
      db.exec('BEGIN IMMEDIATE')
      try {
        deleteStmt.run(exchangeId)
        for (const item of instruments) {
          insertStmt.run(
            exchangeId,
            item.nativeInstrumentId,
            item.marketKind,
            item.baseAsset,
            item.quoteAsset,
            item.settlementAsset,
            item.contractSize,
            fetchedAt
          )
        }
        db.exec('COMMIT')
      } catch (error) {
        try { db.exec('ROLLBACK') } catch { /* preserve original failure */ }
        throw error
      }
    },
    close: (): void => { db.close() }
  })
}

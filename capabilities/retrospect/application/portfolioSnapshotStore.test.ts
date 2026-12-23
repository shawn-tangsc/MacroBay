import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import type { AccountSnapshot } from '../contracts/portfolioSnapshot'
import { createPortfolioSnapshotStore } from './portfolioSnapshotStore'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function snapshotOf(connectionId: string, exchangeId: string, overrides: Readonly<Partial<AccountSnapshot>> = {}): AccountSnapshot {
  return {
    snapshotId: `s-${connectionId}`,
    connectionId,
    exchangeId,
    observedAt: '2026-12-23T02:00:00.000Z',
    fetchedAt: '2026-12-23T02:00:00.000Z',
    status: 'complete',
    accounts: [],
    missingReasons: [],
    ...overrides
  }
}

describe('portfolio_snapshots 存储（B2-2）', () => {
  it('按连接只保留最新一份，互不覆盖；读回形状与写入一致', () => {
    const dir = mkdtempSync(join(tmpdir(), 'retrospect-store-'))
    dirs.push(dir)
    const store = createPortfolioSnapshotStore(join(dir, 'retrospect.sqlite'))
    const binance = snapshotOf('binance-primary', 'binance')
    const okx = snapshotOf('okx-primary', 'okx', { status: 'partial', missingReasons: ['wallet-unavailable'] })
    store.write(binance)
    store.write(okx)
    expect(store.read('binance-primary')).toEqual(binance)
    expect(store.read('okx-primary')).toEqual(okx)
    expect(store.readAll()).toEqual([binance, okx])
    const newer = snapshotOf('binance-primary', 'binance', { observedAt: '2026-12-23T02:01:00.000Z' })
    store.write(newer)
    expect(store.read('binance-primary')).toEqual(newer)
    expect(store.read('okx-primary')).toEqual(okx)
    expect(store.read('missing-connection')).toBeNull()
    store.close()
  })

  it('未来 schema 版本拒读；损坏的 JSON 报错而不是当空', () => {
    const dir = mkdtempSync(join(tmpdir(), 'retrospect-store-'))
    dirs.push(dir)
    const file = join(dir, 'retrospect.sqlite')
    const store = createPortfolioSnapshotStore(file)
    store.write(snapshotOf('binance-primary', 'binance'))
    store.close()

    const db = openSqliteDatabase(file)
    db.exec("UPDATE portfolio_snapshots SET snapshot_json = '{bad' WHERE connection_id = 'binance-primary'")
    db.close()
    const reopened = createPortfolioSnapshotStore(file)
    expect(() => reopened.read('binance-primary')).toThrow('snapshot-corrupt')
    reopened.close()

    const future = openSqliteDatabase(file)
    future.exec('PRAGMA user_version = 4')
    future.close()
    expect(() => createPortfolioSnapshotStore(file)).toThrow('storage-schema-unavailable')
  })

  it('嵌套快照形状不合法（账户 kind/status/balances 类型、持仓必需字段、missingReasons）报 snapshot-corrupt 不当空', () => {
    const dir = mkdtempSync(join(tmpdir(), 'retrospect-store-'))
    dirs.push(dir)
    const file = join(dir, 'retrospect.sqlite')
    const store = createPortfolioSnapshotStore(file)
    const snapshot = snapshotOf('binance-primary', 'binance')
    store.write(snapshot)
    store.close()
    const base = { ...snapshot }
    const badAccounts: unknown[] = [
      { accountScope: 'spot', kind: 'balances', status: 'ok', balances: 'x', missingReasons: [] },
      { accountScope: 'spot', kind: 'balances', status: 'ok', balances: [{ asset: 'BTC' }], missingReasons: [] },
      { accountScope: 'derivative', kind: 'positions', status: 'ok', positions: [{ nativeInstrumentId: 123 }], missingReasons: [] },
      { accountScope: 'spot', kind: 'balances', status: 'ok', balances: [] },
      { accountScope: 'spot', kind: 'unknown', status: 'ok', balances: [], missingReasons: [] }
    ]
    for (const account of badAccounts) {
      const db = openSqliteDatabase(file)
      db.prepare('UPDATE portfolio_snapshots SET snapshot_json = ? WHERE connection_id = ?')
        .run(JSON.stringify({ ...base, accounts: [account] }), 'binance-primary')
      db.close()
      const reopened = createPortfolioSnapshotStore(file)
      expect(() => reopened.read('binance-primary')).toThrow('snapshot-corrupt')
      reopened.close()
    }
  })
})

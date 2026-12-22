import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import type { ExecutionRecord, IncomeRecord, RawRecord } from '../contracts/tradeLedger'
import { reconstructTrades } from '../domain/tradeReconstruction'
import { createInstrumentMetadataStore } from './instrumentMetadataStore'
import { createPortfolioSnapshotStore } from './portfolioSnapshotStore'
import { createTradeLedgerStore } from './tradeLedgerStore'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function fileOf(): string {
  const dir = mkdtempSync(join(tmpdir(), 'retrospect-ledger-'))
  dirs.push(dir)
  return join(dir, 'retrospect.sqlite')
}

function execution(overrides: Partial<ExecutionRecord> = {}): ExecutionRecord {
  return {
    executionId: 'ex-1', connectionId: 'binance-primary', exchangeId: 'binance',
    exchangeRecordId: 'trade-1', rawRecordKey: 'trade-1',
    accountScope: 'derivative', marketKind: 'derivative', nativeInstrumentId: 'ETHUSDT',
    instrumentId: 'binance:ETHUSDT', quoteAsset: 'USDT', side: 'buy', positionSide: 'long',
    baseQuantity: '1', price: '100', quoteQuantity: null, fee: '1', feeAsset: 'USDT', feeType: 'taker',
    realizedPnl: null, realizedPnlAsset: null, occurredAt: '2026-12-01T00:00:00.000Z',
    source: 'rest-backfill', ...overrides
  }
}

function income(overrides: Partial<IncomeRecord> = {}): IncomeRecord {
  return {
    incomeId: 'in-1', connectionId: 'binance-primary', exchangeId: 'binance',
    exchangeRecordId: 'income-1', rawRecordKey: 'income-1',
    accountScope: 'derivative', marketKind: 'derivative', nativeInstrumentId: 'ETHUSDT',
    instrumentId: 'binance:ETHUSDT', positionSide: 'long', entryType: 'funding', rawType: 'FUNDING_FEE',
    amount: '-0.2', asset: 'USDT', occurredAt: '2026-12-01T01:00:00.000Z', source: 'rest-backfill',
    ...overrides
  }
}

describe('交易账本存储（B3-1）', () => {
  it('从 schema v1 原地迁移到 v2：旧快照与标的缓存保留可读，未来版本拒读，迁移幂等', () => {
    const file = fileOf()
    const snapshots = createPortfolioSnapshotStore(file)
    snapshots.write({
      snapshotId: 's-1', connectionId: 'binance-primary', exchangeId: 'binance',
      observedAt: '2026-12-20T00:00:00.000Z', fetchedAt: '2026-12-20T00:00:00.000Z',
      status: 'complete', accounts: [], missingReasons: []
    })
    snapshots.close()
    const metadata = createInstrumentMetadataStore(file)
    metadata.replace('binance', [{
      exchangeId: 'binance', nativeInstrumentId: 'ETHUSDT', marketKind: 'derivative',
      baseAsset: 'ETH', quoteAsset: 'USDT', settlementAsset: 'USDT', contractSize: '0.1'
    }], '2026-12-20T00:00:00.000Z')
    metadata.close()

    const ledger = createTradeLedgerStore(file)
    ledger.close()
    const versionRow = (() => {
      const db = openSqliteDatabase(file)
      const row = db.prepare('PRAGMA user_version').get() as { user_version?: number }
      const migrations = db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as Array<{ version: number }>
      db.close()
      return { version: Number(row.user_version), migrations: migrations.map((item) => item.version) }
    })()
    expect(versionRow.version).toBe(2)
    expect(versionRow.migrations).toContain(2)

    const reopenedSnapshots = createPortfolioSnapshotStore(file)
    expect(reopenedSnapshots.read('binance-primary')?.snapshotId).toBe('s-1')
    reopenedSnapshots.close()
    const reopenedMetadata = createInstrumentMetadataStore(file)
    expect(reopenedMetadata.read('binance').instruments).toHaveLength(1)
    reopenedMetadata.close()

    // 迁移幂等：再次打开不报错、不重复记录。
    const again = createTradeLedgerStore(file)
    again.close()

    const future = openSqliteDatabase(file)
    future.exec('PRAGMA user_version = 3')
    future.close()
    expect(() => createTradeLedgerStore(file)).toThrow('storage-schema-unavailable')
  })

  it('原始记录按 (connection,exchange,type,key) 去重，成交/收入按 id 去重，重复导入只计 duplicates', () => {
    const file = fileOf()
    const store = createTradeLedgerStore(file)
    const raw: RawRecord = {
      connectionId: 'binance-primary', exchangeId: 'binance', recordType: 'execution',
      recordKey: 'trade-1', exchangeRecordId: 'trade-1', occurredAt: '2026-12-01T00:00:00.000Z',
      fetchedAt: '2026-12-23T00:00:00.000Z', source: 'rest-backfill', payload: { id: 'trade-1' }
    }
    expect(store.appendRawRecords([raw])).toEqual({ inserted: 1, duplicates: 0 })
    expect(store.appendRawRecords([raw])).toEqual({ inserted: 0, duplicates: 1 })
    // 另一连接同 key 不去重
    expect(store.appendRawRecords([{ ...raw, connectionId: 'okx-primary', exchangeId: 'okx' }]))
      .toEqual({ inserted: 1, duplicates: 0 })
    expect(store.readRawRecords('binance-primary')).toHaveLength(1)

    expect(store.upsertExecutions([execution()])).toEqual({ inserted: 1, duplicates: 0 })
    expect(store.upsertExecutions([execution()])).toEqual({ inserted: 0, duplicates: 1 })
    expect(store.listExecutions('binance-primary')).toEqual([execution()])
    expect(store.upsertIncomeEntries([income()])).toEqual({ inserted: 1, duplicates: 0 })
    expect(store.upsertIncomeEntries([income()])).toEqual({ inserted: 0, duplicates: 1 })
    expect(store.listIncomeEntries('binance-primary')).toEqual([income()])
    store.close()
  })

  it('重建结果幂等落库：内容未变不涨版本，内容变化追加不可变版本；窗口外与另一连接不动', () => {
    const file = fileOf()
    const store = createTradeLedgerStore(file)
    const old = execution({
      executionId: 'old-1', exchangeRecordId: 'old-1', rawRecordKey: 'old-1',
      occurredAt: '2026-11-20T00:00:00.000Z', side: 'buy'
    })
    const oldClose = execution({
      executionId: 'old-2', exchangeRecordId: 'old-2', rawRecordKey: 'old-2',
      occurredAt: '2026-11-20T01:00:00.000Z', side: 'sell'
    })
    const oldResult = reconstructTrades({
      connectionId: 'binance-primary', exchangeId: 'binance', windowStart: '2026-11-20T00:00:00.000Z',
      executions: [old, oldClose], incomeEntries: [], now: '2026-12-23T00:00:00.000Z'
    })
    store.upsertExecutions([old, oldClose])
    store.applyReconstruction({
      connectionId: 'binance-primary', exchangeId: 'binance', windowStart: null,
      result: oldResult, appliedAt: '2026-12-23T00:00:00.000Z'
    })
    const other = execution({
      executionId: 'okx-1', connectionId: 'okx-primary', exchangeId: 'okx',
      exchangeRecordId: 'okx-1', rawRecordKey: 'okx-1', nativeInstrumentId: 'ETH-USDT-SWAP',
      instrumentId: 'okx:ETH-USDT-SWAP', occurredAt: '2026-12-01T00:00:00.000Z'
    })
    const otherResult = reconstructTrades({
      connectionId: 'okx-primary', exchangeId: 'okx', windowStart: '2026-12-01T00:00:00.000Z',
      executions: [other], incomeEntries: [], now: '2026-12-23T00:00:00.000Z'
    })
    store.upsertExecutions([other])
    store.applyReconstruction({
      connectionId: 'okx-primary', exchangeId: 'okx', windowStart: null,
      result: otherResult, appliedAt: '2026-12-23T00:00:00.000Z'
    })

    const open = execution()
    const funding = income()
    const unsupported = income({
      incomeId: 'in-other', exchangeRecordId: 'income-other', rawRecordKey: 'income-other',
      entryType: 'other', rawType: 'SOMETHING', occurredAt: '2026-12-01T01:30:00.000Z'
    })
    const first = reconstructTrades({
      connectionId: 'binance-primary', exchangeId: 'binance', windowStart: '2026-12-01T00:00:00.000Z',
      executions: [open], incomeEntries: [funding, unsupported], now: '2026-12-23T00:00:00.000Z'
    })
    store.upsertExecutions([open])
    store.upsertIncomeEntries([funding, unsupported])
    store.applyReconstruction({
      connectionId: 'binance-primary', exchangeId: 'binance', windowStart: '2026-12-01T00:00:00.000Z',
      result: first, appliedAt: '2026-12-23T00:00:00.000Z'
    })
    const openTradeId = first.trades[0]?.tradeId as string
    expect(store.readTrade(openTradeId)?.version).toBe(1)
    expect(store.readTrades('binance-primary')).toHaveLength(2)
    expect(store.readTrades('okx-primary')).toHaveLength(1)
    expect(store.readUnassignedIncome('binance-primary')).toEqual([{
      id: 'in-other', connectionId: 'binance-primary', exchangeId: 'binance', entryType: 'other',
      amount: '-0.2', asset: 'USDT', occurredAt: '2026-12-01T01:30:00.000Z',
      instrumentId: 'binance:ETHUSDT', nativeInstrumentId: 'ETHUSDT',
      reasonCode: 'unsupported-income-type', availability: 'available'
    }])
    expect(store.readIncomeLinks(openTradeId)).toHaveLength(1)
    expect(store.readExecutionLinks(openTradeId)).toHaveLength(1)

    // 同样的窗口重建：不涨版本、无重复行。
    store.applyReconstruction({
      connectionId: 'binance-primary', exchangeId: 'binance', windowStart: '2026-12-01T00:00:00.000Z',
      result: first, appliedAt: '2026-12-23T00:00:01.000Z'
    })
    expect(store.readTrade(openTradeId)?.version).toBe(1)
    expect(store.readTradeVersions(openTradeId)).toHaveLength(1)
    expect(store.readExecutionLinks(openTradeId)).toHaveLength(1)
    expect(store.readTrades('binance-primary')).toHaveLength(2)
    expect(store.readTrades('okx-primary')).toHaveLength(1)

    // 内容变化：追加版本 2，旧版本仍在。
    const add = execution({
      executionId: 'ex-2', exchangeRecordId: 'trade-2', rawRecordKey: 'trade-2',
      occurredAt: '2026-12-01T02:00:00.000Z'
    })
    const second = reconstructTrades({
      connectionId: 'binance-primary', exchangeId: 'binance', windowStart: '2026-12-01T00:00:00.000Z',
      executions: [open, add], incomeEntries: [funding], now: '2026-12-23T00:00:00.000Z'
    })
    store.upsertExecutions([add])
    store.applyReconstruction({
      connectionId: 'binance-primary', exchangeId: 'binance', windowStart: '2026-12-01T00:00:00.000Z',
      result: second, appliedAt: '2026-12-23T00:00:02.000Z'
    })
    expect(store.readTrade(openTradeId)?.version).toBe(2)
    expect(store.readTrade(openTradeId)?.quantities.opened).toBe('2')
    expect(store.readTradeVersions(openTradeId).map((version) => version.version)).toEqual([1, 2])
    expect(store.readExecutionLinks(openTradeId)).toHaveLength(2)
    expect(store.readTrades('binance-primary')).toHaveLength(2)
    store.close()
  })

  it('同步游标与运行记录往返；未归属收入带原因码读出', () => {
    const file = fileOf()
    const store = createTradeLedgerStore(file)
    store.writeCursor({
      connectionId: 'binance-primary', exchangeId: 'binance', stream: 'trades',
      cursor: 'trade-42', updatedAt: '2026-12-23T00:00:00.000Z'
    })
    expect(store.readCursor('binance-primary', 'binance', 'trades')).toEqual({
      connectionId: 'binance-primary', exchangeId: 'binance', stream: 'trades',
      cursor: 'trade-42', updatedAt: '2026-12-23T00:00:00.000Z'
    })
    expect(store.readCursor('binance-primary', 'binance', 'income')).toBeNull()
    store.startSyncRun({
      runId: 'run-1', connectionId: 'binance-primary', exchangeId: 'binance', kind: 'backfill',
      status: 'running', startedAt: '2026-12-23T00:00:00.000Z', finishedAt: null,
      counts: { fetched: 0, inserted: 0, duplicates: 0 }, failureReasonCode: null
    })
    store.finishSyncRun('run-1', 'failed', { fetched: 3, inserted: 1, duplicates: 2 },
      '2026-12-23T00:01:00.000Z', 'rate-limited')
    store.startSyncRun({
      runId: 'run-2', connectionId: 'okx-primary', exchangeId: 'okx', kind: 'incremental',
      status: 'running', startedAt: '2026-12-23T00:02:00.000Z', finishedAt: null,
      counts: { fetched: 0, inserted: 0, duplicates: 0 }, failureReasonCode: null
    })
    expect(store.listSyncRuns('binance-primary')).toEqual([{
      runId: 'run-1', connectionId: 'binance-primary', exchangeId: 'binance', kind: 'backfill',
      status: 'failed', startedAt: '2026-12-23T00:00:00.000Z', finishedAt: '2026-12-23T00:01:00.000Z',
      counts: { fetched: 3, inserted: 1, duplicates: 2 }, failureReasonCode: 'rate-limited'
    }])

    const orphan = execution({
      executionId: 'ex-orphan', exchangeRecordId: 'trade-orphan', rawRecordKey: 'trade-orphan',
      side: 'sell', occurredAt: '2026-12-02T00:00:00.000Z'
    })
    const result = reconstructTrades({
      connectionId: 'binance-primary', exchangeId: 'binance', windowStart: '2026-12-01T00:00:00.000Z',
      executions: [orphan], incomeEntries: [], now: '2026-12-23T00:00:00.000Z'
    })
    store.upsertExecutions([orphan])
    store.applyReconstruction({
      connectionId: 'binance-primary', exchangeId: 'binance', windowStart: '2026-12-01T00:00:00.000Z',
      result, appliedAt: '2026-12-23T00:00:00.000Z'
    })
    expect(store.readTrades('binance-primary')[0]?.status).toBe('needs-review')
    store.close()
  })
})

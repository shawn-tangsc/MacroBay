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
    executionId: 'binance-primary:binance:ex-1', connectionId: 'binance-primary', exchangeId: 'binance',
    exchangeRecordId: 'trade-1', rawRecordKey: 'trade-1',
    accountScope: 'derivative', marketKind: 'derivative', nativeInstrumentId: 'ETHUSDT',
    instrumentId: 'binance:ETHUSDT', quoteAsset: 'USDT', side: 'buy', positionSide: 'long',
    baseQuantity: '1', nativeQuantity: null, nativeQuantityUnit: null, contractSize: null,
    price: '100', quoteQuantity: null, fee: '1', feeAsset: 'USDT', feeType: 'taker',
    realizedPnl: null, realizedPnlAsset: null, occurredAt: '2026-12-01T00:00:00.000Z',
    source: 'rest-backfill', ...overrides
  }
}

function income(overrides: Partial<IncomeRecord> = {}): IncomeRecord {
  return {
    incomeId: 'binance-primary:binance:in-1', connectionId: 'binance-primary', exchangeId: 'binance',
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
    expect(versionRow.version).toBe(4)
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
    future.exec('PRAGMA user_version = 5')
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
      executionId: 'binance-primary:binance:old-1', exchangeRecordId: 'old-1', rawRecordKey: 'old-1',
      occurredAt: '2026-11-20T00:00:00.000Z', side: 'buy'
    })
    const oldClose = execution({
      executionId: 'binance-primary:binance:old-2', exchangeRecordId: 'old-2', rawRecordKey: 'old-2',
      occurredAt: '2026-11-20T01:00:00.000Z', side: 'sell'
    })
    const oldResult = reconstructTrades({
      connectionId: 'binance-primary', exchangeId: 'binance', windows: { spot: null, derivative: '2026-11-20T00:00:00.000Z' },
      executions: [old, oldClose], incomeEntries: [], now: '2026-12-23T00:00:00.000Z'
    })
    store.upsertExecutions([old, oldClose])
    store.applyReconstruction({
      connectionId: 'binance-primary', exchangeId: 'binance', windows: { spot: null, derivative: null },
      result: oldResult, appliedAt: '2026-12-23T00:00:00.000Z'
    })
    const other = execution({
      executionId: 'okx-primary:okx:okx-1', connectionId: 'okx-primary', exchangeId: 'okx',
      exchangeRecordId: 'okx-1', rawRecordKey: 'okx-1', nativeInstrumentId: 'ETH-USDT-SWAP',
      instrumentId: 'okx:ETH-USDT-SWAP', occurredAt: '2026-12-01T00:00:00.000Z'
    })
    const otherResult = reconstructTrades({
      connectionId: 'okx-primary', exchangeId: 'okx', windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      executions: [other], incomeEntries: [], now: '2026-12-23T00:00:00.000Z'
    })
    store.upsertExecutions([other])
    store.applyReconstruction({
      connectionId: 'okx-primary', exchangeId: 'okx', windows: { spot: null, derivative: null },
      result: otherResult, appliedAt: '2026-12-23T00:00:00.000Z'
    })

    const open = execution()
    const funding = income()
    const unsupported = income({
      incomeId: 'binance-primary:binance:in-other', exchangeRecordId: 'income-other', rawRecordKey: 'income-other',
      entryType: 'other', rawType: 'SOMETHING', occurredAt: '2026-12-01T01:30:00.000Z'
    })
    const first = reconstructTrades({
      connectionId: 'binance-primary', exchangeId: 'binance', windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      executions: [open], incomeEntries: [funding, unsupported], now: '2026-12-23T00:00:00.000Z'
    })
    store.upsertExecutions([open])
    store.upsertIncomeEntries([funding, unsupported])
    store.applyReconstruction({
      connectionId: 'binance-primary', exchangeId: 'binance', windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      result: first, appliedAt: '2026-12-23T00:00:00.000Z'
    })
    const openTradeId = first.trades[0]?.tradeId as string
    expect(store.readTrade(openTradeId)?.version).toBe(1)
    expect(store.readTrades('binance-primary')).toHaveLength(2)
    expect(store.readTrades('okx-primary')).toHaveLength(1)
    expect(store.readUnassignedIncome('binance-primary')).toEqual([{
      id: 'binance-primary:binance:in-other', connectionId: 'binance-primary', exchangeId: 'binance',
      accountScope: 'derivative', marketKind: 'derivative', entryType: 'other',
      amount: '-0.2', asset: 'USDT', occurredAt: '2026-12-01T01:30:00.000Z',
      instrumentId: 'binance:ETHUSDT', nativeInstrumentId: 'ETHUSDT',
      reasonCode: 'unsupported-income-type', availability: 'available'
    }])
    expect(store.readIncomeLinks(openTradeId)).toHaveLength(1)
    expect(store.readExecutionLinks(openTradeId)).toHaveLength(1)

    // 同样的窗口重建：不涨版本、无重复行。
    store.applyReconstruction({
      connectionId: 'binance-primary', exchangeId: 'binance', windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      result: first, appliedAt: '2026-12-23T00:00:01.000Z'
    })
    expect(store.readTrade(openTradeId)?.version).toBe(1)
    expect(store.readTradeVersions(openTradeId)).toHaveLength(1)
    expect(store.readExecutionLinks(openTradeId)).toHaveLength(1)
    expect(store.readTrades('binance-primary')).toHaveLength(2)
    expect(store.readTrades('okx-primary')).toHaveLength(1)

    // 内容变化：追加版本 2，旧版本仍在。
    const add = execution({
      executionId: 'binance-primary:binance:ex-2', exchangeRecordId: 'trade-2', rawRecordKey: 'trade-2',
      occurredAt: '2026-12-01T02:00:00.000Z'
    })
    const second = reconstructTrades({
      connectionId: 'binance-primary', exchangeId: 'binance', windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      executions: [open, add], incomeEntries: [funding, unsupported], now: '2026-12-23T00:00:00.000Z'
    })
    store.upsertExecutions([add])
    store.applyReconstruction({
      connectionId: 'binance-primary', exchangeId: 'binance', windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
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
      executionId: 'binance-primary:binance:ex-orphan', exchangeRecordId: 'trade-orphan', rawRecordKey: 'trade-orphan',
      side: 'sell', occurredAt: '2026-12-02T00:00:00.000Z'
    })
    const result = reconstructTrades({
      connectionId: 'binance-primary', exchangeId: 'binance', windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      executions: [orphan], incomeEntries: [], now: '2026-12-23T00:00:00.000Z'
    })
    store.upsertExecutions([orphan])
    store.applyReconstruction({
      connectionId: 'binance-primary', exchangeId: 'binance', windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      result, appliedAt: '2026-12-23T00:00:00.000Z'
    })
    expect(store.readTrades('binance-primary')[0]?.status).toBe('needs-review')
    store.close()
  })

  it('跨连接同原生 id 的记录不互相覆盖；未带连接+交易所前缀的 id 被拒', () => {
    const file = fileOf()
    const store = createTradeLedgerStore(file)
    const binance = execution({ executionId: 'binance-primary:binance:same', exchangeRecordId: 'same', rawRecordKey: 'same' })
    const okx = execution({
      executionId: 'okx-primary:okx:same', connectionId: 'okx-primary', exchangeId: 'okx',
      exchangeRecordId: 'same', rawRecordKey: 'same', nativeInstrumentId: 'ETH-USDT-SWAP', instrumentId: 'okx:ETH-USDT-SWAP'
    })
    expect(store.upsertExecutions([binance, okx])).toEqual({ inserted: 2, duplicates: 0 })
    expect(store.listExecutions('binance-primary').map((item) => item.executionId)).toEqual([binance.executionId])
    expect(store.listExecutions('okx-primary').map((item) => item.executionId)).toEqual([okx.executionId])
    expect(() => store.upsertExecutions([execution({ executionId: 'unscoped-id' })])).toThrow('trade-ledger-id-invalid')
    store.close()
  })

  it('窗口重建只替换覆盖到的交易：窗口外已平仓与进行中交易保留，窗口内已有交易被替换', () => {
    const file = fileOf()
    const store = createTradeLedgerStore(file)
    const oldOpen = execution({
      executionId: 'binance-primary:binance:old-open', exchangeRecordId: 'old-open', rawRecordKey: 'old-open',
      nativeInstrumentId: 'AAA', instrumentId: 'binance:AAA', occurredAt: '2026-12-05T00:00:00.000Z'
    })
    const oldClosedBuy = execution({
      executionId: 'binance-primary:binance:old-closed-buy', exchangeRecordId: 'old-closed-buy', rawRecordKey: 'old-closed-buy',
      nativeInstrumentId: 'BBB', instrumentId: 'binance:BBB', occurredAt: '2026-12-01T00:00:00.000Z'
    })
    const oldClosedSell = execution({
      executionId: 'binance-primary:binance:old-closed-sell', exchangeRecordId: 'old-closed-sell', rawRecordKey: 'old-closed-sell',
      nativeInstrumentId: 'BBB', instrumentId: 'binance:BBB', side: 'sell', occurredAt: '2026-12-02T00:00:00.000Z'
    })
    const inWindowBuy = execution({
      executionId: 'binance-primary:binance:in-window-buy', exchangeRecordId: 'in-window-buy', rawRecordKey: 'in-window-buy',
      nativeInstrumentId: 'CCC', instrumentId: 'binance:CCC', occurredAt: '2026-12-15T00:00:00.000Z'
    })
    const inWindowSell = execution({
      executionId: 'binance-primary:binance:in-window-sell', exchangeRecordId: 'in-window-sell', rawRecordKey: 'in-window-sell',
      nativeInstrumentId: 'CCC', instrumentId: 'binance:CCC', side: 'sell', occurredAt: '2026-12-16T00:00:00.000Z'
    })
    const initial = reconstructTrades({
      connectionId: 'binance-primary', exchangeId: 'binance', windows: { spot: null, derivative: '2026-11-01T00:00:00.000Z' },
      executions: [oldOpen, oldClosedBuy, oldClosedSell, inWindowBuy, inWindowSell], incomeEntries: [],
      now: '2026-12-23T00:00:00.000Z'
    })
    store.upsertExecutions([oldOpen, oldClosedBuy, oldClosedSell, inWindowBuy, inWindowSell])
    store.applyReconstruction({
      connectionId: 'binance-primary', exchangeId: 'binance', windows: { spot: null, derivative: null },
      result: initial, appliedAt: '2026-12-23T00:00:00.000Z'
    })
    expect(store.readTrades('binance-primary')).toHaveLength(3)
    const retainedIds = initial.trades.filter((trade) => trade.nativeInstrumentId !== 'CCC')
      .map((trade) => trade.tradeId)

    const fresh = execution({
      executionId: 'binance-primary:binance:fresh', exchangeRecordId: 'fresh', rawRecordKey: 'fresh',
      nativeInstrumentId: 'DDD', instrumentId: 'binance:DDD', occurredAt: '2026-12-11T00:00:00.000Z'
    })
    const next = reconstructTrades({
      connectionId: 'binance-primary', exchangeId: 'binance', windows: { spot: null, derivative: '2026-12-10T00:00:00.000Z' },
      executions: [fresh], incomeEntries: [], now: '2026-12-23T00:00:00.000Z'
    })
    store.upsertExecutions([fresh])
    store.applyReconstruction({
      connectionId: 'binance-primary', exchangeId: 'binance', windows: { spot: null, derivative: '2026-12-10T00:00:00.000Z' },
      result: next, appliedAt: '2026-12-23T00:00:00.000Z'
    })
    const after = store.readTrades('binance-primary')
    expect(after.map((trade) => trade.nativeInstrumentId).sort()).toEqual(['AAA', 'BBB', 'DDD'])
    for (const id of retainedIds) expect(after.some((trade) => trade.tradeId === id)).toBe(true)
    expect(after.find((trade) => trade.nativeInstrumentId === 'AAA')?.closedAt).toBeNull()
    store.close()
  })

  it('窗口内收入必须全部得到 assigned 或 unassigned+原因码，否则事务回滚并报错', () => {
    const file = fileOf()
    const store = createTradeLedgerStore(file)
    const income1 = income()
    store.upsertIncomeEntries([income1])
    const result = reconstructTrades({
      connectionId: 'binance-primary', exchangeId: 'binance', windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      executions: [], incomeEntries: [], now: '2026-12-23T00:00:00.000Z'
    })
    expect(() => store.applyReconstruction({
      connectionId: 'binance-primary', exchangeId: 'binance', windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      result, appliedAt: '2026-12-23T00:00:00.000Z'
    })).toThrow('trade-ledger-assignment-incomplete')
    expect(store.readUnassignedIncome('binance-primary')).toEqual([])
    store.close()
  })

  it('读侧校验：嵌套盈亏形状/闭集枚举/金额字符串坏行报 trade-ledger-corrupt，不当空', () => {
    const file = fileOf()
    const store = createTradeLedgerStore(file)
    const open = execution()
    const result = reconstructTrades({
      connectionId: 'binance-primary', exchangeId: 'binance', windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      executions: [open], incomeEntries: [], now: '2026-12-23T00:00:00.000Z'
    })
    store.upsertExecutions([open])
    store.applyReconstruction({
      connectionId: 'binance-primary', exchangeId: 'binance', windows: { spot: null, derivative: null },
      result, appliedAt: '2026-12-23T00:00:00.000Z'
    })
    const tradeId = result.trades[0]?.tradeId as string
    const db = openSqliteDatabase(file)
    const row = db.prepare('SELECT trade_json FROM trades WHERE trade_id = ?').get(tradeId) as { trade_json: string }
    const corrupted = JSON.parse(row.trade_json) as { realizedPnl: { availability: string } }
    corrupted.realizedPnl.availability = 'weird'
    db.prepare('UPDATE trades SET trade_json = ? WHERE trade_id = ?').run(JSON.stringify(corrupted), tradeId)
    db.close()
    expect(() => store.readTrade(tradeId)).toThrow('trade-ledger-corrupt')
    expect(() => store.readTrades('binance-primary')).toThrow('trade-ledger-corrupt')

    const dbv = openSqliteDatabase(file)
    dbv.prepare('UPDATE trade_versions SET snapshot_json = ? WHERE trade_id = ?')
      .run(JSON.stringify({ bad: true }), tradeId)
    dbv.close()
    expect(() => store.readTradeVersions(tradeId)).toThrow('trade-ledger-corrupt')

    const db2 = openSqliteDatabase(file)
    db2.prepare("UPDATE executions SET side = 'hold' WHERE execution_id = ?").run(open.executionId)
    db2.close()
    expect(() => store.listExecutions('binance-primary')).toThrow('trade-ledger-corrupt')

    const db3 = openSqliteDatabase(file)
    db3.prepare("UPDATE executions SET side = 'buy', fee = 'not-a-number' WHERE execution_id = ?").run(open.executionId)
    db3.close()
    expect(() => store.listExecutions('binance-primary')).toThrow('trade-ledger-corrupt')

    const db4 = openSqliteDatabase(file)
    db4.prepare(`INSERT INTO trade_backfill_state (connection_id, exchange_id, market_kind, symbol_key,
      earliest_trade_id, earliest_at, resume_trade_id, completed_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run('binance-primary', 'binance', 'weird', 'BTCUSDT',
      null, null, null, null, '2026-12-23T00:00:00.000Z')
    db4.close()
    expect(() => store.readBackfillStates('binance-primary')).toThrow('trade-ledger-corrupt')
    store.close()
  })

  it('schema v2→v3：旧 v2 交易按 executions.market_kind 回填、旧快照补 marketKind/otherIncome，行不丢且仍可读', () => {
    const file = fileOf()
    const db = openSqliteDatabase(file)
    db.exec(`CREATE TABLE trades (
      trade_id TEXT PRIMARY KEY, connection_id TEXT NOT NULL, exchange_id TEXT NOT NULL,
      status TEXT NOT NULL, opened_at TEXT NOT NULL, closed_at TEXT, last_execution_at TEXT NOT NULL,
      version INTEGER NOT NULL, latest_version_id TEXT NOT NULL, trade_json TEXT NOT NULL)`)
    db.exec(`CREATE TABLE trade_versions (
      version_id TEXT PRIMARY KEY, trade_id TEXT NOT NULL, version INTEGER NOT NULL,
      created_at TEXT NOT NULL, snapshot_json TEXT NOT NULL, UNIQUE (trade_id, version))`)
    db.exec(`CREATE TABLE executions (
      execution_id TEXT PRIMARY KEY, connection_id TEXT NOT NULL, exchange_id TEXT NOT NULL,
      exchange_record_id TEXT, raw_record_key TEXT NOT NULL, account_scope TEXT NOT NULL,
      market_kind TEXT NOT NULL, native_instrument_id TEXT NOT NULL, instrument_id TEXT, quote_asset TEXT,
      side TEXT NOT NULL, position_side TEXT NOT NULL, base_quantity TEXT, price TEXT, quote_quantity TEXT,
      fee TEXT, fee_asset TEXT, fee_type TEXT NOT NULL, realized_pnl TEXT, realized_pnl_asset TEXT,
      occurred_at TEXT NOT NULL, source TEXT NOT NULL)`)
    db.exec(`CREATE TABLE trade_execution_links (
      trade_id TEXT NOT NULL, execution_id TEXT NOT NULL, role TEXT NOT NULL,
      base_quantity TEXT, price TEXT, occurred_at TEXT NOT NULL,
      PRIMARY KEY (trade_id, execution_id, role))`)
    db.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)')
    const snapshot = {
      tradeId: 'tr_old', connectionId: 'binance-primary', exchangeId: 'binance',
      accountScope: 'spot', instrumentId: 'binance:BTCUSDT', nativeInstrumentId: 'BTCUSDT',
      positionSide: 'long', direction: 'long', status: 'open', openedAt: '2026-12-01T00:00:00.000Z',
      closedAt: null, firstExecutionAt: '2026-12-01T00:00:00.000Z', lastExecutionAt: '2026-12-01T00:00:00.000Z',
      quantities: { opened: '1', closed: '0', remaining: '1' }, entryPrice: '100', exitPrice: null,
      realizedPnl: { asset: 'USDT', gross: '0', fees: '1', funding: '0', net: '-1', availability: 'available', source: 'reconstructed' },
      unrealizedPnl: { asset: 'USDT', amount: null, markPrice: null, observedAt: null, availability: 'unavailable', source: null },
      reliability: 'incomplete', reconstructionStatus: 'ok', reasonCodes: ['missing-field'],
      version: 1, latestVersionId: 'tv_old'
    }
    db.prepare(`INSERT INTO executions (execution_id, connection_id, exchange_id, exchange_record_id, raw_record_key,
      account_scope, market_kind, native_instrument_id, instrument_id, quote_asset, side, position_side,
      base_quantity, price, quote_quantity, fee, fee_asset, fee_type, realized_pnl, realized_pnl_asset,
      occurred_at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('binance-primary:binance:e1', 'binance-primary', 'binance', 'e1', 'e1', 'spot', 'spot',
        'BTCUSDT', 'binance:BTCUSDT', 'USDT', 'buy', 'long', '1', '100', null, '1', 'USDT', 'taker',
        null, null, '2026-12-01T00:00:00.000Z', 'rest-backfill')
    db.prepare('INSERT INTO trade_execution_links (trade_id, execution_id, role, base_quantity, price, occurred_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('tr_old', 'binance-primary:binance:e1', 'open', '1', '100', '2026-12-01T00:00:00.000Z')
    db.prepare('INSERT INTO trades (trade_id, connection_id, exchange_id, status, opened_at, closed_at, last_execution_at, version, latest_version_id, trade_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('tr_old', 'binance-primary', 'binance', 'open', '2026-12-01T00:00:00.000Z', null,
        '2026-12-01T00:00:00.000Z', 1, 'tv_old', JSON.stringify(snapshot))
    db.prepare('INSERT INTO trade_versions (version_id, trade_id, version, created_at, snapshot_json) VALUES (?, ?, ?, ?, ?)')
      .run('tv_old', 'tr_old', 1, '2026-12-01T00:00:00.000Z', JSON.stringify(snapshot))
    db.exec('PRAGMA user_version = 2')
    db.close()

    const store = createTradeLedgerStore(file)
    expect(store.readTrades('binance-primary')).toHaveLength(1)
    expect(store.readTrades('binance-primary')[0]?.marketKind).toBe('spot')
    expect(store.readTrades('binance-primary')[0]?.realizedPnl.otherIncome).toBeNull()
    expect(store.readTradeVersions('tr_old')[0]?.snapshot.marketKind).toBe('spot')
    expect(store.listExecutions('binance-primary')[0]).toMatchObject({
      executionId: 'binance-primary:binance:e1', nativeQuantity: null, nativeQuantityUnit: null, contractSize: null
    })
    const check = openSqliteDatabase(file)
    const row = check.prepare('PRAGMA user_version').get() as { user_version?: number }
    check.close()
    expect(Number(row.user_version)).toBe(4)
    store.close()
  })

  it('未归属收入缺字段读回 availability=unavailable（missing 只留给确实没有）', () => {
    const store = createTradeLedgerStore(fileOf())
    const missing = income({
      incomeId: 'binance-primary:binance:in-missing', exchangeRecordId: 'in-missing',
      rawRecordKey: 'in-missing', entryType: 'other', rawType: 'ODD', amount: null, asset: null,
      occurredAt: '2026-12-01T01:00:00.000Z'
    })
    store.upsertIncomeEntries([missing])
    const result = reconstructTrades({
      connectionId: 'binance-primary', exchangeId: 'binance',
      windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      executions: [], incomeEntries: [missing], now: '2026-12-23T00:00:00.000Z'
    })
    store.applyReconstruction({
      connectionId: 'binance-primary', exchangeId: 'binance',
      windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      result, appliedAt: '2026-12-23T00:00:00.000Z'
    })
    expect(store.readUnassignedIncome('binance-primary')).toMatchObject([{
      id: 'binance-primary:binance:in-missing', reasonCode: 'unsupported-income-type',
      amount: null, availability: 'unavailable'
    }])
    store.close()
  })

  it('retention-prune：只删超过 90 天或每连接超过 200 条的 sync_runs，保留最近 200 条', () => {
    const store = createTradeLedgerStore(fileOf())
    const old = '2026-08-01T00:00:00.000Z'
    store.startSyncRun({
      runId: 'run-old', connectionId: 'binance-primary', exchangeId: 'binance', kind: 'backfill',
      status: 'succeeded', startedAt: old, finishedAt: old,
      counts: { fetched: 0, inserted: 0, duplicates: 0 }, failureReasonCode: null
    })
    for (let index = 0; index < 205; index += 1) {
      const startedAt = new Date(Date.parse('2026-12-01T00:00:00.000Z') + index * 60_000).toISOString()
      store.startSyncRun({
        runId: `run-${String(index).padStart(3, '0')}`, connectionId: 'binance-primary', exchangeId: 'binance',
        kind: 'incremental', status: 'succeeded', startedAt, finishedAt: startedAt,
        counts: { fetched: 0, inserted: 0, duplicates: 0 }, failureReasonCode: null
      })
    }
    // 另一条连接一条旧记录不应被这次清理误删（按连接保留 200 条）
    store.startSyncRun({
      runId: 'run-okx', connectionId: 'okx-primary', exchangeId: 'okx', kind: 'incremental',
      status: 'succeeded', startedAt: '2026-12-20T00:00:00.000Z', finishedAt: '2026-12-20T00:00:00.000Z',
      counts: { fetched: 0, inserted: 0, duplicates: 0 }, failureReasonCode: null
    })
    store.upsertExecutions([execution()])
    const deleted = store.pruneSyncRuns('2026-12-23T00:00:00.000Z', 90, 200)
    expect(deleted).toBe(6)
    expect(store.listSyncRuns('binance-primary')).toHaveLength(200)
    expect(store.listSyncRuns('binance-primary').some((run) => run.runId === 'run-old')).toBe(false)
    expect(store.listSyncRuns('okx-primary').map((run) => run.runId)).toEqual(['run-okx'])
    // 账本/成交不受影响：prune 前写入的成交仍在
    expect(store.listExecutions('binance-primary')).toHaveLength(1)
    store.close()
  })
})

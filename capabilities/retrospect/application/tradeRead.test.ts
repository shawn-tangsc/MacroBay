import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { ExecutionRecord, IncomeRecord } from '../contracts/tradeLedger'
import { reconstructTrades } from '../domain/tradeReconstruction'
import { createInstrumentMetadataStore } from './instrumentMetadataStore'
import { createTradeLedgerStore } from './tradeLedgerStore'
import { createTradeService } from './tradeService'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function execution(overrides: Partial<ExecutionRecord> = {}): ExecutionRecord {
  return {
    executionId: 'binance-primary:binance:execution:e1', connectionId: 'binance-primary', exchangeId: 'binance',
    exchangeRecordId: 'e1', rawRecordKey: 'e1', accountScope: 'spot', marketKind: 'spot',
    nativeInstrumentId: 'BTCUSDT', instrumentId: 'binance:BTCUSDT', quoteAsset: 'USDT',
    side: 'buy', positionSide: 'long', baseQuantity: '1', nativeQuantity: null,
    nativeQuantityUnit: null, contractSize: null, price: '100', quoteQuantity: null,
    fee: '1', feeAsset: 'USDT', feeType: 'taker', realizedPnl: null, realizedPnlAsset: null,
    occurredAt: '2026-10-08T00:00:00.000Z', source: 'rest-backfill', ...overrides
  }
}

function income(overrides: Partial<IncomeRecord> = {}): IncomeRecord {
  return {
    incomeId: 'binance-primary:binance:income:i1', connectionId: 'binance-primary', exchangeId: 'binance',
    exchangeRecordId: 'i1', rawRecordKey: 'i1', accountScope: 'spot', marketKind: 'spot',
    nativeInstrumentId: null, instrumentId: null, positionSide: 'both', entryType: 'other', rawType: 'ODD',
    amount: '1', asset: 'USDT', occurredAt: '2026-10-08T01:00:00.000Z', source: 'rest-backfill', ...overrides
  }
}

function enabledConnectionDocument(): unknown {
  return {
    schemaVersion: 1,
    syncDefaults: { policy: 'balanced' },
    connections: [
      {
        connectionId: 'binance-primary', exchangeId: 'binance', displayName: 'Binance',
        enabled: true, tradeSyncEnabled: true,
        credentialRef: { ownerType: 'platform', ownerId: 'retrospect', namespace: 'exchange-credentials' },
        syncPolicy: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z'
      },
      {
        connectionId: 'okx-primary', exchangeId: 'okx', displayName: 'OKX',
        enabled: true, tradeSyncEnabled: true,
        credentialRef: { ownerType: 'platform', ownerId: 'retrospect', namespace: 'exchange-credentials' },
        syncPolicy: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z'
      }
    ]
  }
}

describe('交易读口（B3-3a）', () => {
  it('listTrades 按连接/市场过滤并按 openedAt 倒序；historyCoverage 从账本最早成交+适配器窗口派生；详情含版本/链接/未归属', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'retrospect-read-'))
    dirs.push(dir)
    const file = join(dir, 'retrospect.sqlite')
    const seed = createTradeLedgerStore(file)
    const spot = execution()
    const derivative = execution({
      executionId: 'binance-primary:binance:execution:e2', exchangeRecordId: 'e2', rawRecordKey: 'e2',
      accountScope: 'derivative', marketKind: 'derivative', nativeInstrumentId: 'ETHUSDT',
      instrumentId: 'binance:ETHUSDT', positionSide: 'long', price: '200', occurredAt: '2026-12-20T00:00:00.000Z'
    })
    const badIncome = income()
    const okxOnlyIncome = income({
      incomeId: 'okx-primary:okx:income:oi1', connectionId: 'okx-primary', exchangeId: 'okx',
      exchangeRecordId: 'oi1', rawRecordKey: 'oi1', accountScope: 'derivative', marketKind: 'derivative',
      entryType: 'other', rawType: 'ODD', occurredAt: '2026-12-19T00:00:00.000Z'
    })
    seed.upsertExecutions([spot, derivative])
    seed.upsertIncomeEntries([badIncome, okxOnlyIncome])
    const result = reconstructTrades({
      connectionId: 'binance-primary', exchangeId: 'binance',
      windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      executions: [spot, derivative], incomeEntries: [badIncome], now: '2026-12-23T00:00:00.000Z'
    })
    seed.applyReconstruction({
      connectionId: 'binance-primary', exchangeId: 'binance',
      windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      result, appliedAt: '2026-12-23T00:00:00.000Z'
    })
    const okxResult = reconstructTrades({
      connectionId: 'okx-primary', exchangeId: 'okx',
      windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      executions: [], incomeEntries: [okxOnlyIncome], now: '2026-12-23T00:00:00.000Z'
    })
    seed.applyReconstruction({
      connectionId: 'okx-primary', exchangeId: 'okx',
      windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      result: okxResult, appliedAt: '2026-12-23T00:00:00.000Z'
    })
    seed.writeBackfillState({
      connectionId: 'binance-primary', exchangeId: 'binance', marketKind: 'spot', symbolKey: 'BTCUSDT',
      earliestTradeId: 'e1', earliestAt: '2026-10-08T00:00:00.000Z', resumeTradeId: null,
      completedAt: '2026-12-23T00:00:00.000Z', updatedAt: '2026-12-23T00:00:00.000Z'
    })
    seed.close()

    const service = createTradeService({
      dataDir: dir,
      now: () => '2026-12-23T00:00:00.000Z',
      fetchImpl: (async () => { throw new Error('no network') }) as unknown as typeof fetch,
      connectionStore: {
        read: async () => enabledConnectionDocument(),
        write: async () => undefined
      } as never,
      credentialStore: { readFields: async () => ({ ok: false as const, errorCode: 'invalid-credentials' as const }) } as never,
      writeHealth: async () => undefined
    })
    const instruments = createInstrumentMetadataStore(join(dir, 'retrospect.sqlite'))
    instruments.replace('binance', [
      {
        exchangeId: 'binance', nativeInstrumentId: 'BTCUSDT', marketKind: 'spot', baseAsset: 'BTC',
        quoteAsset: 'USDT', settlementAsset: null, contractSize: null
      },
      {
        exchangeId: 'binance', nativeInstrumentId: 'ETHUSDT', marketKind: 'derivative', baseAsset: 'ETH',
        quoteAsset: 'USDT', settlementAsset: 'USDT', contractSize: null
      }
    ], '2026-12-23T00:00:00.000Z')
    instruments.close()
    try {
      const all = await service.listTrades()
      expect(all.trades.map((trade) => trade.marketKind)).toEqual(['derivative', 'spot'])
      const spotList = await service.listTrades({ marketKind: 'spot' })
      expect(spotList.trades).toHaveLength(1)
      expect(spotList.trades[0]?.marketKind).toBe('spot')
      expect(spotList.baseAssets).toContainEqual({
        connectionId: 'binance-primary', exchangeId: 'binance', marketKind: 'spot',
        nativeInstrumentId: 'BTCUSDT', baseAsset: 'BTC'
      })
      const derivativeList = await service.listTrades({ marketKind: 'derivative' })
      expect(derivativeList.trades.map((trade) => trade.marketKind)).toEqual(['derivative'])
      expect(spotList.unassignedIncome).toMatchObject([{ reasonCode: 'unsupported-income-type', availability: 'available', marketKind: 'spot' }])
      // 只有未归属收入、没有任何交易的连接也必须出现在列表（不能从 trades 推导连接集合）
      expect(all.unassignedIncome.map((entry) => entry.connectionId).sort()).toEqual(['binance-primary', 'okx-primary'])
      expect(derivativeList.trades.every((trade) => trade.marketKind === 'derivative')).toBe(true)
      expect(derivativeList.unassignedIncome.map((entry) => entry.connectionId)).toEqual(['okx-primary'])
      expect(derivativeList.unassignedIncome[0]).toMatchObject({ marketKind: 'derivative', accountScope: 'derivative' })
      expect(spotList.unassignedIncome.every((entry) => entry.connectionId === 'binance-primary')).toBe(true)
      expect(spotList.historyCoverage.find((entry) => entry.connectionId === 'binance-primary')).toEqual({
        connectionId: 'binance-primary', exchangeId: 'binance', marketKind: 'spot',
        earliestAvailableAt: '2026-10-08T00:00:00.000Z', documentedFloorAt: null,
        boundaryKind: 'earliest-returned', olderHistoryUnavailable: false,
        scopeNote: 'known-spot-symbols', missingReasons: []
      })
      const okxCoverage = all.historyCoverage.find((entry) => entry.connectionId === 'okx-primary')!
      expect(okxCoverage).toMatchObject({
        boundaryKind: 'documented-floor', olderHistoryUnavailable: true,
        scopeNote: 'all-spot-symbols'
      })
      expect(okxCoverage.missingReasons).toEqual(['history-window-truncated', 'not-yet-synced'])
      expect(okxCoverage.documentedFloorAt).not.toBeNull()
      const spotTrade = spotList.trades[0]!
      const detail = await service.getTradeDetail(spotTrade.tradeId)
      expect(detail.trade?.tradeId).toBe(spotTrade.tradeId)
      expect(detail.baseAsset).toBe('BTC')
      expect(detail.versions).toHaveLength(1)
      expect(detail.executionLinks).toHaveLength(1)
      expect(detail.incomeLinks).toHaveLength(0)
      expect(detail.executions).toHaveLength(1)
      expect(detail.executions[0]).toMatchObject({
        side: 'buy', baseQuantity: '1', price: '100', fee: '1', feeAsset: 'USDT',
        nativeQuantity: null, nativeQuantityUnit: null, occurredAt: '2026-10-08T00:00:00.000Z'
      })
      expect(detail.unassignedIncome).toHaveLength(1)
      expect(detail.historyCoverage).toHaveLength(1)
      const missing = await service.getTradeDetail('not-a-trade')
      expect(missing.trade).toBeNull()
      expect(missing.versions).toEqual([])
    } finally {
      service.close()
    }
  })
})

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { ExchangeDefinition, InstrumentMeta } from '../contracts/exchangeDefinition'
import type { ExecutionRecord } from '../contracts/tradeLedger'
import { reconstructTrades } from '../domain/tradeReconstruction'
import { fetchTradeData } from './tradeFetch'
import { binanceExchangeDefinition } from '../sources/exchanges/binance'
import { okxExchangeDefinition } from '../sources/exchanges/okx'
import { createInstrumentMetadataStore } from './instrumentMetadataStore'
import { createTradeLedgerStore } from './tradeLedgerStore'
import { createTradeService } from './tradeService'
import { shouldAdvanceBackfill, syncConnectionTradeData } from './tradeSyncService'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
function fileOf(): string {
  const dir = mkdtempSync(join(tmpdir(), 'retrospect-sync-'))
  dirs.push(dir)
  return join(dir, 'retrospect.sqlite')
}

function fakeResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body)
  } as unknown as Response
}

const NOW_1 = '2026-12-23T00:00:00.000Z'
const NOW_2 = '2026-12-23T01:00:00.000Z'
const NOW_3 = '2026-12-23T02:00:00.000Z'
const DAY_MS = 24 * 60 * 60 * 1_000

const BINANCE_INSTRUMENTS: readonly InstrumentMeta[] = [
  { exchangeId: 'binance', nativeInstrumentId: 'BTCUSDT', marketKind: 'spot', baseAsset: 'BTC', quoteAsset: 'USDT', settlementAsset: null, contractSize: null },
  { exchangeId: 'binance', nativeInstrumentId: 'ETHUSDT', marketKind: 'derivative', baseAsset: 'ETH', quoteAsset: 'USDT', settlementAsset: 'USDT', contractSize: null },
  { exchangeId: 'binance', nativeInstrumentId: 'SOLUSDT', marketKind: 'derivative', baseAsset: 'SOL', quoteAsset: 'USDT', settlementAsset: 'USDT', contractSize: null }
]

const OKX_INSTRUMENTS: readonly InstrumentMeta[] = [
  { exchangeId: 'okx', nativeInstrumentId: 'ETH-USDT', marketKind: 'spot', baseAsset: 'ETH', quoteAsset: 'USDT', settlementAsset: null, contractSize: null },
  { exchangeId: 'okx', nativeInstrumentId: 'ETH-USDT-SWAP', marketKind: 'derivative', baseAsset: 'ETH', quoteAsset: 'USDT', settlementAsset: 'USDT', contractSize: '0.1' },
  { exchangeId: 'okx', nativeInstrumentId: 'SOL-USDT-SWAP', marketKind: 'derivative', baseAsset: 'SOL', quoteAsset: 'USDT', settlementAsset: 'USDT', contractSize: '1' }
]

type Call = { url: URL }

function binanceFetch(options: Readonly<{ failIncome?: boolean; extraIncome?: boolean }> = {}): { fetchImpl: typeof fetch; calls: Call[] } {
  const calls: Call[] = []
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
    calls.push({ url })
    const windowStart = url.searchParams.has('startTime') ? Number(url.searchParams.get('startTime')) : Number.NEGATIVE_INFINITY
    const windowEnd = url.searchParams.has('endTime') ? Number(url.searchParams.get('endTime')) : Number.POSITIVE_INFINITY
    const inWindow = (time: number): boolean => time >= windowStart && time <= windowEnd
    if (url.pathname === '/api/v3/myTrades') {
      return fakeResponse([{
        symbol: 'BTCUSDT', id: 11, orderId: 1, price: '30000', qty: '0.1', quoteQty: '3000',
        commission: '0.003', commissionAsset: 'USDT', time: Date.parse('2026-12-01T00:00:00.000Z'),
        isBuyer: true, isMaker: false
      }])
    }
    if (url.pathname === '/fapi/v1/userTrades') {
      if (url.searchParams.get('symbol') === 'ETHUSDT') {
        return fakeResponse([
          {
            symbol: 'ETHUSDT', id: 21, orderId: 2, side: 'BUY', price: '100', qty: '1', quoteQty: '100',
            realizedPnl: '0', marginAsset: 'USDT', commission: '1', commissionAsset: 'USDT',
            time: Date.parse('2026-12-01T00:00:00.000Z'), positionSide: 'LONG', maker: false
          },
          {
            symbol: 'ETHUSDT', id: 22, orderId: 3, side: 'SELL', price: '120', qty: '0.4', quoteQty: '48',
            realizedPnl: '8', marginAsset: 'USDT', commission: '0.5', commissionAsset: 'USDT',
            time: Date.parse('2026-12-01T02:00:00.000Z'), positionSide: 'LONG', maker: false
          }
        ].filter((item) => inWindow(item.time)))
      }
      if (url.searchParams.get('symbol') === 'SOLUSDT') {
        return fakeResponse([{
          symbol: 'SOLUSDT', id: 23, orderId: 4, side: 'SELL', price: '50', qty: '1',
          realizedPnl: '5', marginAsset: 'USDT', commission: '0.05', commissionAsset: 'USDT',
          time: Date.parse('2026-12-02T00:00:00.000Z'), positionSide: 'LONG', maker: false
        }].filter((item) => inWindow(item.time)))
      }
      return fakeResponse([])
    }
    if (url.pathname === '/fapi/v1/income') {
      if (options.failIncome === true) return fakeResponse({ code: -1001, msg: 'unavailable' }, 503)
      const incomes = [
        {
          symbol: 'ETHUSDT', incomeType: 'FUNDING_FEE', income: '-0.2', asset: 'USDT',
          time: Date.parse('2026-12-01T03:00:00.000Z'), tranId: 31
        },
        {
          symbol: '', incomeType: 'WELCOME_BONUS', income: '5', asset: 'USDT',
          time: Date.parse('2026-12-01T04:00:00.000Z'), tranId: 32
        },
        ...(options.extraIncome === true ? [{
          symbol: 'ETHUSDT', incomeType: 'FUNDING_FEE', income: '-0.05', asset: 'USDT',
          time: Date.parse('2026-12-22T20:00:00.000Z'), tranId: 40
        }] : [])
      ]
      return fakeResponse(incomes.filter((item) => inWindow(item.time)))
    }
    throw new Error(`unexpected request ${url.pathname}`)
  }) as unknown as typeof fetch
  return { fetchImpl, calls }
}

function okxFetch(): { fetchImpl: typeof fetch; calls: Call[] } {
  const calls: Call[] = []
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
    calls.push({ url })
    if (url.pathname === '/api/v5/trade/fills-history') {
      const instType = url.searchParams.get('instType')
      if (instType === 'SPOT') {
        return fakeResponse({ code: '0', data: [{
          side: 'buy', fillSz: '0.1', fillPx: '2000', fee: '-0.01', feeCcy: 'USDT', billId: 'b1',
          instType: 'SPOT', instId: 'ETH-USDT', posSide: 'net', tradeId: 't1', execType: 'T',
          ts: String(Date.parse('2026-12-01T00:00:00.000Z'))
        }] })
      }
      return fakeResponse({ code: '0', data: [
        {
          side: 'buy', fillSz: '10', fillPx: '100', fee: '-0.1', feeCcy: 'USDT', billId: 'b2',
          instType: 'SWAP', instId: 'ETH-USDT-SWAP', posSide: 'long', tradeId: 't2', execType: 'T',
          ts: String(Date.parse('2026-12-01T00:00:00.000Z'))
        },
        {
          side: 'sell', fillSz: '4', fillPx: '120', fee: '-0.04', feeCcy: 'USDT', billId: 'b3',
          instType: 'SWAP', instId: 'ETH-USDT-SWAP', posSide: 'long', tradeId: 't3', execType: 'T',
          ts: String(Date.parse('2026-12-01T02:00:00.000Z'))
        },
        {
          side: 'sell', fillSz: '1', fillPx: '50', fee: '-0.01', feeCcy: 'USDT', billId: 'b4',
          instType: 'SWAP', instId: 'SOL-USDT-SWAP', posSide: 'long', tradeId: 't4', execType: 'T',
          ts: String(Date.parse('2026-12-02T00:00:00.000Z'))
        }
      ] })
    }
    if (url.pathname === '/api/v5/account/bills-archive') {
      return fakeResponse({ code: '0', data: [
        {
          billId: 'i1', instType: 'SWAP', instId: 'ETH-USDT-SWAP', ccy: 'USDT', type: '8', subType: '173',
          amt: '-0.05', ts: String(Date.parse('2026-12-01T03:00:00.000Z'))
        },
        {
          billId: 'i2', ccy: 'USDT', type: '99', subType: '0', amt: '1',
          ts: String(Date.parse('2026-12-01T04:00:00.000Z'))
        }
      ] })
    }
    throw new Error(`unexpected request ${url.pathname}`)
  }) as unknown as typeof fetch
  return { fetchImpl, calls }
}

describe('交易同步服务（B3-2）', () => {
  it('币安 30 天回补：窗口参数、部分平仓、窗口跨越 needs-review、未归属收入、游标与运行记录', async () => {
    const ledger = createTradeLedgerStore(fileOf())
    const { fetchImpl, calls } = binanceFetch()
    const outcome = await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: binanceExchangeDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments: BINANCE_INSTRUMENTS, ledger,
      activeSymbols: { spot: ['BTCUSDT'], derivative: [] },
      fetchImpl, nowIso: NOW_1, mode: 'backfill'
    })
    expect(outcome.status).toBe('succeeded')
    expect(outcome.applied).toBe(true)
    expect(outcome.counts).toEqual({ fetched: 6, inserted: 6, duplicates: 0 })
    const nowMs = Date.parse(NOW_1)
    const windowStart = String(nowMs - 30 * DAY_MS)
    const spotFill = calls.find((call) => call.url.pathname === '/api/v3/myTrades')!
    expect(spotFill.url.searchParams.get('symbol')).toBe('BTCUSDT')
    expect(spotFill.url.searchParams.get('fromId')).toBe('0')
    expect(spotFill.url.searchParams.get('startTime')).toBeNull()
    expect(spotFill.url.searchParams.get('endTime')).toBeNull()
    expect(spotFill.url.searchParams.get('limit')).toBe('1000')
    expect(calls.some((call) => call.url.pathname === '/api/v3/myTrades'
      && call.url.searchParams.get('symbol') !== 'BTCUSDT')).toBe(false)
    const derivativeSpans = calls
      .filter((call) => call.url.pathname === '/fapi/v1/userTrades'
        && call.url.searchParams.has('startTime') && call.url.searchParams.has('endTime'))
      .map((call) => Number(call.url.searchParams.get('endTime')) - Number(call.url.searchParams.get('startTime')))
    expect(derivativeSpans.length).toBeGreaterThan(0)
    expect(derivativeSpans.every((span) => span < 7 * 24 * 60 * 60 * 1_000)).toBe(true)

    const trades = ledger.readTrades('binance-primary')
    expect(trades).toHaveLength(3)
    const eth = trades.find((trade) => trade.nativeInstrumentId === 'ETHUSDT')!
    expect(eth.status).toBe('open')
    expect(eth.quantities).toEqual({ opened: '1', closed: '0.4', remaining: '0.6' })
    expect(eth.realizedPnl).toMatchObject({ asset: 'USDT', gross: '8', fees: '1.5', funding: '-0.2', net: '6.3', availability: 'available' })
    expect(eth.unrealizedPnl).toMatchObject({ amount: null, availability: 'unavailable' })
    const spot = trades.find((trade) => trade.nativeInstrumentId === 'BTCUSDT')!
    expect(spot.status).toBe('open')
    expect(spot.quantities.opened).toBe('0.1')
    const sol = trades.find((trade) => trade.nativeInstrumentId === 'SOLUSDT')!
    expect(sol.status).toBe('needs-review')
    expect(sol.reasonCodes).toContain('history-window-truncated')
    expect(sol.realizedPnl.gross).toBeNull()

    expect(ledger.readUnassignedIncome('binance-primary')).toHaveLength(1)
    expect(ledger.readUnassignedIncome('binance-primary')[0]?.reasonCode).toBe('unsupported-income-type')
    expect(ledger.readRawRecords('binance-primary')).toHaveLength(6)
    expect(ledger.readCursor('binance-primary', 'binance', 'trades')?.cursor).toBe(NOW_1)
    expect(ledger.readCursor('binance-primary', 'binance', 'income')?.cursor).toBe(NOW_1)
    expect(ledger.listSyncRuns('binance-primary')).toMatchObject([
      { kind: 'backfill', status: 'succeeded', failureReasonCode: null }
    ])
    ledger.close()
  })

  it('重同步幂等且不涨版本、不动另一连接；失败不覆盖旧交易也不推进游标', async () => {
    const ledger = createTradeLedgerStore(fileOf())
    const first = binanceFetch()
    await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: binanceExchangeDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments: BINANCE_INSTRUMENTS, ledger,
      activeSymbols: { spot: ['BTCUSDT'], derivative: [] },
      fetchImpl: first.fetchImpl, nowIso: NOW_1, mode: 'backfill'
    })
    const eth = ledger.readTrades('binance-primary').find((trade) => trade.nativeInstrumentId === 'ETHUSDT')!
    const otherExecution: ExecutionRecord = {
      executionId: 'okx-primary:okx:okx-1', connectionId: 'okx-primary', exchangeId: 'okx', exchangeRecordId: 'x1',
      rawRecordKey: 'x1', accountScope: 'derivative', marketKind: 'derivative',
      nativeInstrumentId: 'ETH-USDT-SWAP', instrumentId: 'okx:ETH-USDT-SWAP', quoteAsset: 'USDT',
      side: 'buy', positionSide: 'long', baseQuantity: '1', nativeQuantity: null,
      nativeQuantityUnit: null, contractSize: null, price: '100', quoteQuantity: null,
      fee: '0.1', feeAsset: 'USDT', feeType: 'taker', realizedPnl: null, realizedPnlAsset: null,
      occurredAt: '2026-12-01T00:00:00.000Z', source: 'rest-backfill'
    }
    ledger.upsertExecutions([otherExecution])
    const otherResult = reconstructTrades({
      connectionId: 'okx-primary', exchangeId: 'okx', windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      executions: [otherExecution], incomeEntries: [], now: NOW_1
    })
    ledger.applyReconstruction({
      connectionId: 'okx-primary', exchangeId: 'okx', windows: { spot: null, derivative: null }, result: otherResult, appliedAt: NOW_1
    })

    const second = binanceFetch()
    const resynced = await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: binanceExchangeDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments: BINANCE_INSTRUMENTS, ledger,
      activeSymbols: { spot: ['BTCUSDT'], derivative: [] },
      fetchImpl: second.fetchImpl, nowIso: NOW_2, mode: 'resync'
    })
    expect(resynced.status).toBe('succeeded')
    expect(resynced.counts).toEqual({ fetched: 6, inserted: 0, duplicates: 6 })
    expect(ledger.readTrade(eth.tradeId)?.version).toBe(1)
    expect(ledger.readTradeVersions(eth.tradeId)).toHaveLength(1)
    expect(ledger.readTrades('binance-primary')).toHaveLength(3)
    expect(ledger.readTrades('okx-primary')).toHaveLength(1)
    expect(ledger.readCursor('binance-primary', 'binance', 'trades')?.cursor).toBe(NOW_2)

    const failing = binanceFetch({ failIncome: true })
    const failed = await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: binanceExchangeDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments: BINANCE_INSTRUMENTS, ledger,
      activeSymbols: { spot: ['BTCUSDT'], derivative: [] },
      fetchImpl: failing.fetchImpl, nowIso: NOW_3, mode: 'resync'
    })
    expect(failed.status).toBe('failed')
    expect(failed.applied).toBe(false)
    expect(failed.reasonCodes).toContain('exchange-unavailable')
    expect(ledger.readTrades('binance-primary')).toHaveLength(3)
    expect(ledger.readTrades('okx-primary')).toHaveLength(1)
    expect(ledger.readTrade(eth.tradeId)?.version).toBe(1)
    expect(ledger.readCursor('binance-primary', 'binance', 'trades')?.cursor).toBe(NOW_2)
    expect(ledger.listSyncRuns('binance-primary').at(-1)).toMatchObject({
      kind: 'resync', status: 'failed', failureReasonCode: 'exchange-unavailable'
    })
    ledger.close()
  })

  it('增量从上次游标开始（不是重新拉 30 天）；成功后游标前移', async () => {
    const ledger = createTradeLedgerStore(fileOf())
    const first = binanceFetch()
    await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: binanceExchangeDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments: BINANCE_INSTRUMENTS, ledger,
      activeSymbols: { spot: ['BTCUSDT'], derivative: [] },
      fetchImpl: first.fetchImpl, nowIso: NOW_1, mode: 'backfill'
    })
    const incremental = binanceFetch({ extraIncome: true })
    const outcome = await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: binanceExchangeDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments: BINANCE_INSTRUMENTS, ledger,
      activeSymbols: { spot: ['BTCUSDT'], derivative: [] },
      fetchImpl: incremental.fetchImpl, nowIso: NOW_2, mode: 'incremental'
    })
    expect(outcome.status).toBe('succeeded')
    expect(incremental.calls.every((call) => call.url.searchParams.get('startTime')
      === String(Date.parse(NOW_1) - 12 * 60 * 60 * 1_000))).toBe(true)
    expect(incremental.calls.every((call) => call.url.searchParams.get('endTime') === String(Date.parse(NOW_2)))).toBe(true)
    expect(ledger.readCursor('binance-primary', 'binance', 'trades')?.cursor).toBe(NOW_2)
    expect(ledger.readTrades('binance-primary')).toHaveLength(3)
    // 游标前 4 小时才到的资金费落在重叠回看窗口内，被再次抓到并归入 ETH 交易。
    const eth = ledger.readTrades('binance-primary').find((trade) => trade.nativeInstrumentId === 'ETHUSDT')!
    expect(eth.realizedPnl.funding).toBe('-0.25')
    expect(ledger.readIncomeLinks(eth.tradeId).some((link) => link.amount === '-0.05')).toBe(true)
    ledger.close()
  })

  it('OKX：成交历史与账单解析、张数×面值、资金费归因、未归属收入与窗口跨越', async () => {
    const ledger = createTradeLedgerStore(fileOf())
    const { fetchImpl, calls } = okxFetch()
    const outcome = await syncConnectionTradeData({
      connectionId: 'okx-primary', exchangeId: 'okx', definition: okxExchangeDefinition,
      credentials: { apiKey: 'k', apiSecret: 's', passphrase: 'p' }, instruments: OKX_INSTRUMENTS,
      ledger, fetchImpl, nowIso: NOW_1, mode: 'backfill'
    })
    expect(outcome.status).toBe('succeeded')
    const fillsCalls = calls.filter((call) => call.url.pathname === '/api/v5/trade/fills-history')
    expect(fillsCalls.map((call) => call.url.searchParams.get('instType')).sort()).toEqual(['SPOT', 'SWAP'])
    for (const call of fillsCalls) {
      expect(call.url.searchParams.get('limit')).toBe('100')
    }
    expect(fillsCalls.find((call) => call.url.searchParams.get('instType') === 'SPOT')?.url.searchParams.get('begin'))
      .toBe(String(Date.parse(NOW_1) - 90 * DAY_MS))
    expect(fillsCalls.find((call) => call.url.searchParams.get('instType') === 'SWAP')?.url.searchParams.get('begin'))
      .toBe(String(Date.parse(NOW_1) - 30 * DAY_MS))
    const trades = ledger.readTrades('okx-primary')
    expect(trades).toHaveLength(3)
    const eth = trades.find((trade) => trade.nativeInstrumentId === 'ETH-USDT-SWAP')!
    expect(eth.status).toBe('open')
    expect(eth.quantities).toEqual({ opened: '1', closed: '0.4', remaining: '0.6' })
    expect(eth.realizedPnl).toMatchObject({ gross: '8', fees: '0.14', funding: '-0.05', net: '7.81', availability: 'available' })
    const spot = trades.find((trade) => trade.nativeInstrumentId === 'ETH-USDT')!
    expect(spot.quantities.opened).toBe('0.1')
    const sol = trades.find((trade) => trade.nativeInstrumentId === 'SOL-USDT-SWAP')!
    expect(sol.status).toBe('needs-review')
    expect(sol.reasonCodes).toContain('history-window-truncated')
    expect(ledger.readUnassignedIncome('okx-primary')).toHaveLength(1)
    expect(ledger.readUnassignedIncome('okx-primary')[0]?.reasonCode).toBe('unsupported-income-type')
    // documented-floor 的 '*' 完成标记已写入；完成位齐全后不再重复 backfill
    const states = ledger.readBackfillStates('okx-primary')
    expect(states.find((state) => state.marketKind === 'spot' && state.symbolKey === '*')?.completedAt).toBe(NOW_1)
    expect(states.find((state) => state.marketKind === 'derivative' && state.symbolKey === '*')?.completedAt).toBe(NOW_1)
    expect(shouldAdvanceBackfill({
      definition: okxExchangeDefinition, instruments: OKX_INSTRUMENTS, activeSpot: [], states
    })).toBe(false)
    ledger.close()
  })

  it('每个请求的签名时间戳重新取当前时刻，长批次不会沿用固定 nowMs 超过 recvWindow', async () => {
    let tick = 1_000_000
    const stamps: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
      const stamp = url.searchParams.get('timestamp')
      if (stamp !== null) stamps.push(stamp)
      return fakeResponse([])
    }) as unknown as typeof fetch
    const result = await fetchTradeData({
      definition: binanceExchangeDefinition, connectionId: 'binance-primary', nowIso: NOW_1, nowMs: Date.parse(NOW_1),
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments: [BINANCE_INSTRUMENTS[0]!],
      windows: { spot: null, derivative: { startMs: Date.parse(NOW_1) - 30 * DAY_MS, endMs: Date.parse(NOW_1) } },
      spotSymbols: [{ symbol: 'BTCUSDT', window: null, initialCursor: '0' }],
      derivativeSymbols: [], source: 'rest-backfill', sleep: async () => undefined,
      fetchImpl, requestNowMs: () => { tick += 1_000; return tick }
    })
    expect(result.ok).toBe(true)
    expect(stamps.length).toBeGreaterThanOrEqual(2)
    expect(stamps[0]).toBe('1001000')
    expect(stamps[1]).toBe('1002000')
    expect(stamps[0]).not.toBe(String(Date.parse(NOW_1)))
  })

  it('不再活跃的旧现货断点行被标记完成并忽略，不再卡住覆盖/队列', async () => {
    const ledger = createTradeLedgerStore(fileOf())
    ledger.writeBackfillState({
      connectionId: 'binance-primary', exchangeId: 'binance', marketKind: 'spot', symbolKey: 'ETHARS',
      earliestTradeId: null, earliestAt: null, resumeTradeId: '0', completedAt: null, updatedAt: NOW_1
    })
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.includes('/api/v3/myTrades') || url.includes('/fapi/v1/userTrades') || url.includes('/fapi/v1/income')) {
        return fakeResponse([])
      }
      throw new Error(`unexpected ${url}`)
    }) as unknown as typeof fetch
    const outcome = await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: binanceExchangeDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments: BINANCE_INSTRUMENTS, ledger,
      activeSymbols: { spot: ['BTCUSDT'], derivative: [] },
      fetchImpl, nowIso: NOW_1, mode: 'backfill', sleep: async () => undefined
    })
    expect(outcome.status).toBe('succeeded')
    const stale = ledger.readBackfillStates('binance-primary', 'spot').find((state) => state.symbolKey === 'ETHARS')!
    expect(stale.completedAt).toBe(NOW_1)
    expect(ledger.readBackfillStates('binance-primary', 'spot').find((state) => state.symbolKey === 'BTCUSDT')?.completedAt)
      .toBe(NOW_1)
    ledger.close()
  })

  it('成交抓取失败原因具体化：-1121 记 unsupported-symbol（该标的跳过不拖垮整批），-1104 记 invalid-request', async () => {
    const instruments = [BINANCE_INSTRUMENTS[0]!]
    const callWith = (status: number, body: unknown, pathOnly?: string): typeof fetch => (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
      if (pathOnly !== undefined && url.pathname !== pathOnly) return fakeResponse([])
      return fakeResponse(body, status)
    }) as unknown as typeof fetch
    const base = {
      definition: binanceExchangeDefinition, connectionId: 'binance-primary', nowIso: NOW_1, nowMs: Date.parse(NOW_1),
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments,
      windows: { spot: null, derivative: { startMs: Date.parse(NOW_1) - 30 * DAY_MS, endMs: Date.parse(NOW_1) } },
      spotSymbols: [{ symbol: 'ETHARS', window: null, initialCursor: '0' }],
      derivativeSymbols: [], source: 'rest-backfill' as const, sleep: async () => undefined
    }
    const unsupported = await fetchTradeData({
      ...base, fetchImpl: callWith(400, { code: -1121, msg: 'Invalid symbol.' }, '/api/v3/myTrades')
    })
    expect(unsupported.ok).toBe(true)
    expect(unsupported.reasonCodes).toEqual([])
    expect(unsupported.skippedSymbols).toEqual([{ marketKind: 'spot', symbol: 'ETHARS', reason: 'unsupported-symbol' }])
    const invalid = await fetchTradeData({
      ...base, fetchImpl: callWith(400, { code: -1104, msg: 'Not all sent parameters were read.' }, '/api/v3/myTrades')
    })
    expect(invalid.ok).toBe(false)
    expect(invalid.reasonCodes).toEqual(['invalid-request'])
    expect(invalid.failures[0]).toEqual({
      endpointId: 'binance.spot-fills', symbol: 'ETHARS', exchangeCode: '-1104', reason: 'invalid-request'
    })
  })

  it('游标分页：满页后带 fromId 取下一页，后续页不再带窗口参数；三条成交全部入库', async () => {
    const ledger = createTradeLedgerStore(fileOf())
    const baseSpotFill = binanceExchangeDefinition.sync.endpoints.fills[0]!
    const pagedDefinition: ExchangeDefinition = {
      ...binanceExchangeDefinition,
      sync: {
        ...binanceExchangeDefinition.sync,
        endpoints: {
          fills: [{
            ...baseSpotFill,
            paging: { ...baseSpotFill.paging!, limit: 2 }
          }],
          income: []
        }
      }
    }
    const calls: Call[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
      calls.push({ url })
      const fromId = url.searchParams.get('fromId')
      const item = (id: number, time: string) => ({
        symbol: 'BTCUSDT', id, orderId: id, price: '30000', qty: '0.1', quoteQty: '3000',
        commission: '0.003', commissionAsset: 'USDT', time: Date.parse(time), isBuyer: true, isMaker: false
      })
      if (fromId === '0') return fakeResponse([item(1, '2026-12-01T00:00:00.000Z'), item(2, '2026-12-01T01:00:00.000Z')])
      if (fromId === '3') return fakeResponse([item(3, '2026-12-01T02:00:00.000Z')])
      return fakeResponse([])
    }) as unknown as typeof fetch
    const outcome = await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: pagedDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments: [BINANCE_INSTRUMENTS[0]!],
      activeSymbols: { spot: ['BTCUSDT'], derivative: [] },
      ledger, fetchImpl, nowIso: NOW_1, mode: 'backfill'
    })
    expect(outcome.status).toBe('succeeded')
    expect(calls).toHaveLength(2)
    expect(calls[0]?.url.searchParams.get('fromId')).toBe('0')
    expect(calls[0]?.url.searchParams.get('startTime')).toBeNull()
    expect(calls[1]?.url.searchParams.get('fromId')).toBe('3')
    expect(calls[1]?.url.searchParams.get('startTime')).toBeNull()
    expect(ledger.listExecutions('binance-primary')).toHaveLength(3)
    expect(ledger.readTrades('binance-primary')[0]?.quantities.opened).toBe('0.3')
    ledger.close()
  })

  it('停用/交易同步关闭/缺凭据时返回原因且零外部请求', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'retrospect-sync-gate-'))
    dirs.push(dir)
    const record = {
      connectionId: 'binance-primary', exchangeId: 'binance', displayName: 'Binance', enabled: true,
      credentialRef: { ownerType: 'platform' as const, ownerId: 'retrospect' as const, namespace: 'exchange-credentials' as const },
      syncPolicy: null, tradeSyncEnabled: false, createdAt: NOW_1, updatedAt: NOW_1
    }
    let current = record
    let fetchCalls = 0
    const service = createTradeService({
      dataDir: dir, now: () => NOW_1,
      fetchImpl: (async () => { fetchCalls += 1; return fakeResponse({}) }) as unknown as typeof fetch,
      connectionStore: { read: async () => ({ schemaVersion: 1, syncDefaults: { policy: 'balanced' as const }, connections: [current] }), write: async () => undefined } as never,
      credentialStore: { readFields: async () => ({ ok: false as const, errorCode: 'invalid-credentials' as const }) } as never,
      writeHealth: async () => undefined
    })
    expect(await service.syncConnectionTrades('binance-primary', 'resync')).toEqual({ ok: false, errorCode: 'not-enabled' })
    current = { ...record, tradeSyncEnabled: true }
    expect(await service.syncConnectionTrades('binance-primary', 'resync')).toEqual({ ok: false, errorCode: 'invalid-credentials' })
    current = { ...record, tradeSyncEnabled: true, enabled: false }
    expect(await service.syncConnectionTrades('binance-primary', 'resync')).toEqual({ ok: false, errorCode: 'not-enabled' })
    expect(fetchCalls).toBe(0)
    service.close()
  })

  it('增量空活跃集合：不扫描全量合约/现货标的（零 fill 请求），仍可读收入', async () => {
    const ledger = createTradeLedgerStore(fileOf())
    const calls: Call[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
      calls.push({ url })
      if (url.pathname === '/fapi/v1/income') return fakeResponse([])
      throw new Error(`unexpected fill request ${url.pathname}`)
    }) as unknown as typeof fetch
    const outcome = await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: binanceExchangeDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments: BINANCE_INSTRUMENTS, ledger,
      activeSymbols: { spot: [], derivative: [] },
      fetchImpl, nowIso: NOW_1, mode: 'incremental', sleep: async () => undefined
    })
    expect(outcome.status).toBe('succeeded')
    expect(calls.some((call) => call.url.pathname === '/api/v3/myTrades')).toBe(false)
    expect(calls.some((call) => call.url.pathname === '/fapi/v1/userTrades')).toBe(false)
    expect(calls.some((call) => call.url.pathname === '/fapi/v1/income')).toBe(true)
    ledger.close()
  })

  it('合约回补按 symbol 持久化断点续跑：超单轮预算后下一轮继续后续 symbol，不从头重复', async () => {
    const ledger = createTradeLedgerStore(fileOf())
    const instruments: InstrumentMeta[] = Array.from({ length: 12 }, (_, index) => ({
      exchangeId: 'binance', nativeInstrumentId: `SYM${index}USDT`, marketKind: 'derivative' as const,
      baseAsset: `S${index}`, quoteAsset: 'USDT', settlementAsset: 'USDT', contractSize: null
    }))
    const record = (): { fetchImpl: typeof fetch; symbols: string[] } => {
      const symbols: string[] = []
      const fetchImpl = (async (input: RequestInfo | URL) => {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
        if (url.pathname === '/fapi/v1/userTrades') {
          symbols.push(url.searchParams.get('symbol') ?? '')
          return fakeResponse([])
        }
        if (url.pathname === '/fapi/v1/income') return fakeResponse([])
        if (url.pathname === '/api/v3/myTrades') return fakeResponse([])
        throw new Error(`unexpected ${url.pathname}`)
      }) as unknown as typeof fetch
      return { fetchImpl, symbols }
    }
    const first = record()
    const one = await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: binanceExchangeDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments, ledger, activeSymbols: { spot: [], derivative: [] },
      fetchImpl: first.fetchImpl, nowIso: NOW_1, mode: 'backfill', sleep: async () => undefined
    })
    const sortedSymbols = instruments.map((instrument) => instrument.nativeInstrumentId).sort()
    const expectedFirst = sortedSymbols.slice(0, 10)
    const expectedSecond = sortedSymbols.slice(10)
    expect(one.status).toBe('succeeded')
    expect(new Set(first.symbols)).toEqual(new Set(expectedFirst))
    const second = record()
    const two = await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: binanceExchangeDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments, ledger, activeSymbols: { spot: [], derivative: [] },
      fetchImpl: second.fetchImpl, nowIso: NOW_2, mode: 'backfill', sleep: async () => undefined
    })
    expect(two.status).toBe('succeeded')
    expect(new Set(second.symbols)).toEqual(new Set(expectedSecond))
    expect(second.symbols).not.toContain(expectedFirst[0])
    ledger.close()
  })

  it('币安现货回补从 fromId=0 向最新取：本地已有近期成交时仍能补回更早成交，不从本地 max+1 只补新', async () => {
    const ledger = createTradeLedgerStore(fileOf())
    const baseSpotFill = binanceExchangeDefinition.sync.endpoints.fills[0]!
    const pagedDefinition: ExchangeDefinition = {
      ...binanceExchangeDefinition,
      sync: {
        ...binanceExchangeDefinition.sync,
        endpoints: { fills: [{ ...baseSpotFill, paging: { ...baseSpotFill.paging!, limit: 2 } }], income: [] }
      }
    }
    const seeded: ExecutionRecord = {
      executionId: 'binance-primary:binance:execution:100', connectionId: 'binance-primary', exchangeId: 'binance',
      exchangeRecordId: '100', rawRecordKey: '100', accountScope: 'spot', marketKind: 'spot',
      nativeInstrumentId: 'BTCUSDT', instrumentId: 'binance:BTCUSDT', quoteAsset: 'USDT', side: 'buy',
      positionSide: 'long', baseQuantity: '0.1', nativeQuantity: null, nativeQuantityUnit: null, contractSize: null,
      price: '30000', quoteQuantity: null, fee: '0.003', feeAsset: 'USDT', feeType: 'taker',
      realizedPnl: null, realizedPnlAsset: null, occurredAt: '2026-12-20T00:00:00.000Z', source: 'rest-backfill'
    }
    ledger.upsertExecutions([seeded])
    const calls: Call[] = []
    const item = (id: number, time: string) => ({
      symbol: 'BTCUSDT', id, orderId: id, price: '30000', qty: '0.1', quoteQty: '3000',
      commission: '0.003', commissionAsset: 'USDT', time: Date.parse(time), isBuyer: true, isMaker: false
    })
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
      calls.push({ url })
      const fromId = url.searchParams.get('fromId')
      if (fromId === '0') return fakeResponse([item(1, '2026-12-01T00:00:00.000Z'), item(100, '2026-12-20T00:00:00.000Z')])
      if (fromId === '101') return fakeResponse([])
      return fakeResponse([])
    }) as unknown as typeof fetch
    const outcome = await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: pagedDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments: [BINANCE_INSTRUMENTS[0]!], ledger,
      activeSymbols: { spot: ['BTCUSDT'], derivative: [] },
      fetchImpl, nowIso: NOW_1, mode: 'resync', sleep: async () => undefined
    })
    expect(outcome.status).toBe('succeeded')
    expect(calls[0]?.url.searchParams.get('fromId')).toBe('0')
    expect(calls.some((call) => call.url.searchParams.get('fromId') === '101')).toBe(true)
    expect(ledger.listExecutions('binance-primary').map((execution) => execution.exchangeRecordId).sort())
      .toEqual(['1', '100'])
    ledger.close()
  })

  it('长回补队列判断：合约部分 symbol 未完成 → 任务先走 backfill；做完后转 incremental；现货长回补同样按完成位', () => {
    const instruments: InstrumentMeta[] = Array.from({ length: 3 }, (_, index) => ({
      exchangeId: 'binance', nativeInstrumentId: `Q${index}USDT`, marketKind: 'derivative' as const,
      baseAsset: `Q${index}`, quoteAsset: 'USDT', settlementAsset: 'USDT', contractSize: null
    }))
    const state = (marketKind: 'spot' | 'derivative', symbolKey: string, completedAt: string | null) => ({
      connectionId: 'binance-primary', exchangeId: 'binance', marketKind, symbolKey,
      earliestTradeId: null, earliestAt: null, resumeTradeId: null, completedAt, updatedAt: NOW_1
    })
    const derivativeStates = instruments.map((item, index) =>
      state('derivative', item.nativeInstrumentId, index === 2 ? null : NOW_1))
    expect(shouldAdvanceBackfill({
      definition: binanceExchangeDefinition, instruments, activeSpot: [], states: derivativeStates
    })).toBe(true)
    expect(shouldAdvanceBackfill({
      definition: binanceExchangeDefinition, instruments, activeSpot: [],
      states: [...instruments.map((item) => state('derivative', item.nativeInstrumentId, NOW_1)), state('spot', '*', NOW_1)]
    })).toBe(false)
    // 币安现货：活跃 symbol 的断点未完成 → 继续 backfill；完成后 false
    const baseStates = [...instruments.map((item) => state('derivative', item.nativeInstrumentId, NOW_1)), state('spot', '*', NOW_1)]
    expect(shouldAdvanceBackfill({
      definition: binanceExchangeDefinition, instruments, activeSpot: ['BTCUSDT'], states: baseStates
    })).toBe(true)
    expect(shouldAdvanceBackfill({
      definition: binanceExchangeDefinition, instruments, activeSpot: ['BTCUSDT'],
      states: [...baseStates, state('spot', 'BTCUSDT', NOW_1)]
    })).toBe(false)
    // OKX 账户级 fills：documented-floor spot 与 derivative 都用单一 '*' 完成标记；
    // 仅按 symbol 写入的旧 derivative 行不足以判定完成。
    expect(shouldAdvanceBackfill({
      definition: okxExchangeDefinition, instruments: OKX_INSTRUMENTS, activeSpot: [], states: []
    })).toBe(true)
    const okxSpotDone = [{ ...state('spot', '*', NOW_1), exchangeId: 'okx' }]
    expect(shouldAdvanceBackfill({
      definition: okxExchangeDefinition, instruments: OKX_INSTRUMENTS, activeSpot: [], states: okxSpotDone
    })).toBe(true)
    expect(shouldAdvanceBackfill({
      definition: okxExchangeDefinition, instruments: OKX_INSTRUMENTS,
      activeSpot: [], states: [...okxSpotDone, { ...state('derivative', '*', NOW_1), exchangeId: 'okx' }]
    })).toBe(false)
    expect(shouldAdvanceBackfill({
      definition: okxExchangeDefinition, instruments: OKX_INSTRUMENTS,
      activeSpot: [], states: okxSpotDone.concat(OKX_INSTRUMENTS.filter((item) => item.marketKind === 'derivative')
        .map((item) => ({ ...state('derivative', item.nativeInstrumentId, NOW_1), exchangeId: 'okx' })))
    })).toBe(true)
  })

  it('币安现货跨轮续跑：首轮中途失败保存 resume_trade_id，下一轮从续跑游标继续（不从 0 重跑）', async () => {
    const ledger = createTradeLedgerStore(fileOf())
    const baseSpotFill = binanceExchangeDefinition.sync.endpoints.fills[0]!
    const pagedDefinition: ExchangeDefinition = {
      ...binanceExchangeDefinition,
      sync: {
        ...binanceExchangeDefinition.sync,
        endpoints: { fills: [{ ...baseSpotFill, paging: { ...baseSpotFill.paging!, limit: 2 } }], income: [] }
      }
    }
    const item = (id: number, time: string) => ({
      symbol: 'BTCUSDT', id, orderId: id, price: '30000', qty: '0.1', quoteQty: '3000',
      commission: '0.003', commissionAsset: 'USDT', time: Date.parse(time), isBuyer: true, isMaker: false
    })
    const calls: Call[] = []
    const firstFetch = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
      calls.push({ url })
      const fromId = url.searchParams.get('fromId')
      if (fromId === '0') return fakeResponse([item(1, '2026-12-01T00:00:00.000Z'), item(2, '2026-12-01T01:00:00.000Z')])
      return fakeResponse({ code: -1001, msg: 'unavailable' }, 503)
    }) as unknown as typeof fetch
    const failed = await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: pagedDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments: [BINANCE_INSTRUMENTS[0]!], ledger,
      activeSymbols: { spot: ['BTCUSDT'], derivative: [] },
      fetchImpl: firstFetch, nowIso: NOW_1, mode: 'resync', sleep: async () => undefined
    })
    expect(failed.status).toBe('failed')
    expect(ledger.listExecutions('binance-primary').map((execution) => execution.exchangeRecordId).sort())
      .toEqual(['1', '2'])
    const state = ledger.readBackfillStates('binance-primary', 'spot').find((entry) => entry.symbolKey === 'BTCUSDT')!
    expect(state.resumeTradeId).toBe('3')
    expect(state.completedAt).toBeNull()

    const secondCalls: Call[] = []
    const secondFetch = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
      secondCalls.push({ url })
      const fromId = url.searchParams.get('fromId')
      if (fromId === '3') return fakeResponse([item(3, '2026-12-01T02:00:00.000Z')])
      return fakeResponse([])
    }) as unknown as typeof fetch
    const second = await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: pagedDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments: [BINANCE_INSTRUMENTS[0]!], ledger,
      activeSymbols: { spot: ['BTCUSDT'], derivative: [] },
      fetchImpl: secondFetch, nowIso: NOW_2, mode: 'backfill', sleep: async () => undefined
    })
    expect(second.status).toBe('succeeded')
    expect(secondCalls[0]?.url.searchParams.get('fromId')).toBe('3')
    expect(secondCalls.some((call) => call.url.searchParams.get('fromId') === '0')).toBe(false)
    expect(ledger.listExecutions('binance-primary').map((execution) => execution.exchangeRecordId).sort())
      .toEqual(['1', '2', '3'])
    const done = ledger.readBackfillStates('binance-primary', 'spot').find((entry) => entry.symbolKey === 'BTCUSDT')!
    expect(done.completedAt).not.toBeNull()
    expect(done.resumeTradeId).toBeNull()
    ledger.close()
  })

  it('币安现货续跑游标按本轮进度：账本已有近期高 id（900/1000）时从 0 回补失败仍写 101，不从全量最大 id 跳段', async () => {
    const ledger = createTradeLedgerStore(fileOf())
    const baseSpotFill = binanceExchangeDefinition.sync.endpoints.fills[0]!
    const pagedDefinition: ExchangeDefinition = {
      ...binanceExchangeDefinition,
      sync: {
        ...binanceExchangeDefinition.sync,
        endpoints: { fills: [{ ...baseSpotFill, paging: { ...baseSpotFill.paging!, limit: 2 } }], income: [] }
      }
    }
    const makeExecution = (id: number, occurredAt: string): ExecutionRecord => ({
      executionId: `binance-primary:binance:execution:${id}`, connectionId: 'binance-primary', exchangeId: 'binance',
      exchangeRecordId: String(id), rawRecordKey: String(id), accountScope: 'spot', marketKind: 'spot',
      nativeInstrumentId: 'BTCUSDT', instrumentId: 'binance:BTCUSDT', quoteAsset: 'USDT', side: 'buy',
      positionSide: 'long', baseQuantity: '0.1', nativeQuantity: null, nativeQuantityUnit: null, contractSize: null,
      price: '30000', quoteQuantity: null, fee: '0.003', feeAsset: 'USDT', feeType: 'taker',
      realizedPnl: null, realizedPnlAsset: null, occurredAt, source: 'rest-backfill'
    })
    ledger.upsertExecutions([
      makeExecution(900, '2026-12-20T00:00:00.000Z'),
      makeExecution(1000, '2026-12-21T00:00:00.000Z')
    ])
    const item = (id: number) => ({
      symbol: 'BTCUSDT', id, orderId: id, price: '30000', qty: '0.1', quoteQty: '3000',
      commission: '0.003', commissionAsset: 'USDT', time: Date.parse('2026-12-01T00:00:00.000Z') + id * 60_000,
      isBuyer: true, isMaker: false
    })
    const firstCalls: Call[] = []
    const firstFetch = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
      firstCalls.push({ url })
      const fromId = url.searchParams.get('fromId')
      if (fromId === '0') {
        return fakeResponse(Array.from({ length: 100 }, (_, index) => item(index + 1)))
      }
      return fakeResponse({ code: -1001, msg: 'unavailable' }, 503)
    }) as unknown as typeof fetch
    const failed = await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: pagedDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments: [BINANCE_INSTRUMENTS[0]!], ledger,
      activeSymbols: { spot: ['BTCUSDT'], derivative: [] },
      fetchImpl: firstFetch, nowIso: NOW_1, mode: 'resync', sleep: async () => undefined
    })
    expect(failed.status).toBe('failed')
    expect(firstCalls.map((call) => call.url.searchParams.get('fromId'))).toEqual(['0', '101'])
    const state = ledger.readBackfillStates('binance-primary', 'spot').find((entry) => entry.symbolKey === 'BTCUSDT')!
    expect(state.resumeTradeId).toBe('101')
    expect(state.completedAt).toBeNull()

    const secondCalls: Call[] = []
    const secondFetch = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
      secondCalls.push({ url })
      return fakeResponse([])
    }) as unknown as typeof fetch
    const second = await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: pagedDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments: [BINANCE_INSTRUMENTS[0]!], ledger,
      activeSymbols: { spot: ['BTCUSDT'], derivative: [] },
      fetchImpl: secondFetch, nowIso: NOW_2, mode: 'backfill', sleep: async () => undefined
    })
    expect(second.status).toBe('succeeded')
    expect(secondCalls[0]?.url.searchParams.get('fromId')).toBe('101')
    const done = ledger.readBackfillStates('binance-primary', 'spot').find((entry) => entry.symbolKey === 'BTCUSDT')!
    expect(done.completedAt).not.toBeNull()
    expect(done.resumeTradeId).toBeNull()
    const ids = ledger.listExecutions('binance-primary').map((execution) => execution.exchangeRecordId)
    expect(ids).toContain('1')
    expect(ids).toContain('100')
    expect(ids).toContain('900')
    expect(ids).toContain('1000')
    ledger.close()
  })

  it('交易同步成功（不限模式）写 lastTradeSyncAt 与 tradeSyncComplete 到 health；resync 之外也更新', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'retrospect-sync-health-'))
    dirs.push(dir)
    let health: import('./healthStore').ConnectionHealthRecord | undefined
    const record = {
      connectionId: 'binance-primary', exchangeId: 'binance', displayName: 'Binance', enabled: true,
      credentialRef: { ownerType: 'platform' as const, ownerId: 'retrospect' as const, namespace: 'exchange-credentials' as const },
      syncPolicy: null, tradeSyncEnabled: true, createdAt: NOW_1, updatedAt: NOW_1
    }
    const service = createTradeService({
      dataDir: dir, now: () => NOW_1,
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
        if (url.includes('/fapi/v1/userTrades') || url.includes('/fapi/v1/income')
          || url.includes('/api/v3/myTrades')) return fakeResponse([])
        throw new Error(`unexpected ${url}`)
      }) as unknown as typeof fetch,
      connectionStore: {
        read: async () => ({ schemaVersion: 1, syncDefaults: { policy: 'balanced' as const }, connections: [record] }),
        write: async () => undefined
      } as never,
      credentialStore: { readFields: async () => ({ ok: true as const, fields: { apiKey: 'k', apiSecret: 's' } }) } as never,
      writeHealth: async (_connectionId, mutate) => { health = mutate(health) }
    })
    const instruments = createInstrumentMetadataStore(join(dir, 'retrospect.sqlite'))
    instruments.replace('binance', BINANCE_INSTRUMENTS, NOW_1)
    instruments.close()
    try {
      const outcome = await service.syncConnectionTrades('binance-primary', 'incremental')
      expect(outcome).toEqual({ ok: true })
      expect(health?.lastTradeSyncAt).toBe(NOW_1)
      expect(health?.tradeSyncComplete).toBe(true)
      expect(health?.lastResyncAt).toBeNull()
      expect(health?.lastError).toBeNull()
    } finally {
      service.close()
    }
  })

  it('tradeService 失败日志带 endpoint/symbol/exchangeCode 且 health.lastError 为具名 invalid-request', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'retrospect-sync-fail-log-'))
    dirs.push(dir)
    let health: import('./healthStore').ConnectionHealthRecord | undefined
    const logs: Array<Record<string, unknown>> = []
    const record = {
      connectionId: 'binance-primary', exchangeId: 'binance', displayName: 'Binance', enabled: true,
      credentialRef: { ownerType: 'platform' as const, ownerId: 'retrospect' as const, namespace: 'exchange-credentials' as const },
      syncPolicy: null, tradeSyncEnabled: true, createdAt: NOW_1, updatedAt: NOW_1
    }
    const service = createTradeService({
      dataDir: dir, now: () => NOW_1,
      log: (level, event, fields) => { logs.push({ level, event, ...(fields ?? {}) }) },
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
        if (url.includes('/fapi/v1/userTrades')) return fakeResponse({ code: -1104, msg: 'Not all sent parameters were read.' }, 400)
        if (url.includes('/api/v3/myTrades') || url.includes('/fapi/v1/income')) return fakeResponse([])
        throw new Error(`unexpected ${url}`)
      }) as unknown as typeof fetch,
      connectionStore: {
        read: async () => ({ schemaVersion: 1, syncDefaults: { policy: 'balanced' as const }, connections: [record] }),
        write: async () => undefined
      } as never,
      credentialStore: { readFields: async () => ({ ok: true as const, fields: { apiKey: 'k', apiSecret: 's' } }) } as never,
      writeHealth: async (_connectionId, mutate) => { health = mutate(health) }
    })
    const instruments = createInstrumentMetadataStore(join(dir, 'retrospect.sqlite'))
    instruments.replace('binance', BINANCE_INSTRUMENTS, NOW_1)
    instruments.close()
    try {
      const outcome = await service.syncConnectionTrades('binance-primary', 'backfill')
      expect(outcome.ok).toBe(false)
      expect(health?.lastError?.code).toBe('invalid-request')
      const failedLog = logs.find((entry) => entry.event === 'retrospect.trades.sync-failed')
      expect(failedLog).toMatchObject({
        reason: 'invalid-request', endpoint: 'binance.derivative-fills', symbol: 'ETHUSDT', exchangeCode: '-1104'
      })
      expect(JSON.stringify(logs)).not.toMatch(/apiKey|apiSecret|secret-value|signature/u)
    } finally {
      service.close()
    }
  })

  it('币安现货无活跃/已知 symbol：回补写 symbol_key=* 完成标记，覆盖判断不再长期停在未同步', async () => {
    const ledger = createTradeLedgerStore(fileOf())
    const baseSpotFill = binanceExchangeDefinition.sync.endpoints.fills[0]!
    const spotOnlyDefinition: ExchangeDefinition = {
      ...binanceExchangeDefinition,
      sync: {
        ...binanceExchangeDefinition.sync,
        endpoints: { fills: [baseSpotFill], income: [] }
      }
    }
    const fetchImpl = (async () => { throw new Error('should not request') }) as unknown as typeof fetch
    const outcome = await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: spotOnlyDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments: [BINANCE_INSTRUMENTS[0]!], ledger,
      activeSymbols: { spot: [], derivative: [] },
      fetchImpl, nowIso: NOW_1, mode: 'backfill', sleep: async () => undefined
    })
    expect(outcome.status).toBe('succeeded')
    const states = ledger.readBackfillStates('binance-primary', 'spot')
    expect(states).toMatchObject([{ symbolKey: '*', completedAt: NOW_1, resumeTradeId: null }])
    expect(shouldAdvanceBackfill({
      definition: spotOnlyDefinition, instruments: [BINANCE_INSTRUMENTS[0]!], activeSpot: [], states
    })).toBe(false)
    ledger.close()
  })

  it('合约回补队列：当前持仓/流/收入已知 symbol 优先，批次保持 10 个/轮', async () => {
    const ledger = createTradeLedgerStore(fileOf())
    const instruments: InstrumentMeta[] = Array.from({ length: 12 }, (_, index) => ({
      exchangeId: 'binance', nativeInstrumentId: `SYM${String(index).padStart(2, '0')}USDT`,
      marketKind: 'derivative' as const, baseAsset: `S${index}`, quoteAsset: 'USDT',
      settlementAsset: 'USDT', contractSize: null
    }))
    ledger.upsertIncomeEntries([{
      incomeId: 'binance-primary:binance:income:inc-10', connectionId: 'binance-primary', exchangeId: 'binance',
      exchangeRecordId: 'inc-10', rawRecordKey: 'inc-10', accountScope: 'derivative', marketKind: 'derivative',
      nativeInstrumentId: 'SYM10USDT', instrumentId: 'binance:SYM10USDT', positionSide: 'long',
      entryType: 'funding', rawType: null, amount: '-0.5', asset: 'USDT',
      occurredAt: '2026-12-20T00:00:00.000Z', source: 'rest-backfill'
    }])
    const symbols: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
      if (url.pathname === '/fapi/v1/userTrades') {
        symbols.push(url.searchParams.get('symbol') ?? '')
        return fakeResponse([])
      }
      if (url.pathname === '/fapi/v1/income' || url.pathname === '/api/v3/myTrades') return fakeResponse([])
      throw new Error(`unexpected ${url.pathname}`)
    }) as unknown as typeof fetch
    const outcome = await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: binanceExchangeDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments, ledger,
      activeSymbols: { spot: [], derivative: ['SYM11USDT'] },
      fetchImpl, nowIso: NOW_1, mode: 'backfill', sleep: async () => undefined
    })
    expect(outcome.status).toBe('succeeded')
    expect(symbols[0]).toBe('SYM10USDT')
    expect(symbols).toContain('SYM11USDT')
    expect(new Set(symbols)).toEqual(new Set([
      'SYM00USDT', 'SYM01USDT', 'SYM02USDT', 'SYM03USDT', 'SYM04USDT',
      'SYM05USDT', 'SYM06USDT', 'SYM07USDT', 'SYM10USDT', 'SYM11USDT'
    ]))
    ledger.close()
  })

  it('收入账单按自身游标推进：首次回补抓完整 30 天，后续回补只从 incomeCursor−12h 起；成交窗口不变', async () => {
    const ledger = createTradeLedgerStore(fileOf())
    const first = binanceFetch()
    await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: binanceExchangeDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments: BINANCE_INSTRUMENTS, ledger,
      activeSymbols: { spot: ['BTCUSDT'], derivative: [] },
      fetchImpl: first.fetchImpl, nowIso: NOW_1, mode: 'backfill'
    })
    const firstIncome = first.calls.find((call) => call.url.pathname === '/fapi/v1/income')!
    expect(firstIncome.url.searchParams.get('startTime')).toBe(String(Date.parse(NOW_1) - 30 * DAY_MS))

    const second = binanceFetch()
    const outcome = await syncConnectionTradeData({
      connectionId: 'binance-primary', exchangeId: 'binance', definition: binanceExchangeDefinition,
      credentials: { apiKey: 'k', apiSecret: 's' }, instruments: BINANCE_INSTRUMENTS, ledger,
      activeSymbols: { spot: ['BTCUSDT'], derivative: [] },
      fetchImpl: second.fetchImpl, nowIso: NOW_3, mode: 'backfill'
    })
    expect(outcome.status).toBe('succeeded')
    const incomeCall = second.calls.find((call) => call.url.pathname === '/fapi/v1/income')!
    expect(incomeCall.url.searchParams.get('startTime'))
      .toBe(String(Date.parse(NOW_1) - 12 * 60 * 60 * 1_000))
    const fillCall = second.calls.find((call) => call.url.pathname === '/fapi/v1/userTrades'
      && call.url.searchParams.get('symbol') === 'ETHUSDT')!
    expect(fillCall.url.searchParams.get('startTime')).toBe(String(Date.parse(NOW_3) - 30 * DAY_MS))
    expect(ledger.readCursor('binance-primary', 'binance', 'income')?.cursor).toBe(NOW_3)
    ledger.close()
  })

  it('未归属收入读侧排除待回补 symbol：只有该 symbol 回补完成后仍无匹配才返回', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'retrospect-sync-unassigned-'))
    dirs.push(dir)
    const record = {
      connectionId: 'binance-primary', exchangeId: 'binance', displayName: 'Binance', enabled: true,
      credentialRef: { ownerType: 'platform' as const, ownerId: 'retrospect' as const, namespace: 'exchange-credentials' as const },
      syncPolicy: null, tradeSyncEnabled: true, createdAt: NOW_1, updatedAt: NOW_1
    }
    const service = createTradeService({
      dataDir: dir, now: () => NOW_1,
      fetchImpl: (async () => { throw new Error('should not request') }) as unknown as typeof fetch,
      connectionStore: {
        read: async () => ({ schemaVersion: 1, syncDefaults: { policy: 'balanced' as const }, connections: [record] }),
        write: async () => undefined
      } as never,
      credentialStore: { readFields: async () => ({ ok: false as const, errorCode: 'missing-field' as const }) } as never,
      writeHealth: async () => undefined
    })
    const ledger = createTradeLedgerStore(join(dir, 'retrospect.sqlite'))
    const income = (id: string, symbol: string) => ({
      incomeId: `binance-primary:binance:income:${id}`, connectionId: 'binance-primary', exchangeId: 'binance',
      exchangeRecordId: id, rawRecordKey: id, accountScope: 'derivative', marketKind: 'derivative' as const,
      nativeInstrumentId: symbol, instrumentId: `binance:${symbol}`, positionSide: 'long' as const,
      entryType: 'funding' as const, rawType: null, amount: '-0.5', asset: 'USDT',
      occurredAt: '2026-12-20T00:00:00.000Z', source: 'rest-backfill' as const
    })
    ledger.upsertIncomeEntries([income('i1', 'ETHUSDT'), income('i2', 'SOLUSDT')])
    const execution: ExecutionRecord = {
      executionId: 'binance-primary:binance:execution:spot-1', connectionId: 'binance-primary', exchangeId: 'binance',
      exchangeRecordId: 'spot-1', rawRecordKey: 'spot-1', accountScope: 'spot', marketKind: 'spot',
      nativeInstrumentId: 'BTCUSDT', instrumentId: 'binance:BTCUSDT', quoteAsset: 'USDT', side: 'buy',
      positionSide: 'long', baseQuantity: '0.1', nativeQuantity: null, nativeQuantityUnit: null, contractSize: null,
      price: '30000', quoteQuantity: '3000', fee: '0.003', feeAsset: 'USDT', feeType: 'taker',
      realizedPnl: null, realizedPnlAsset: null, occurredAt: '2026-12-20T00:00:00.000Z', source: 'rest-backfill'
    }
    ledger.upsertExecutions([execution])
    const windows = { spot: null, derivative: '2026-11-23T00:00:00.000Z' }
    const reconstruction = reconstructTrades({
      connectionId: 'binance-primary', exchangeId: 'binance', windows,
      executions: ledger.listExecutions('binance-primary'),
      incomeEntries: ledger.listIncomeEntries('binance-primary'), now: NOW_1
    })
    ledger.applyReconstruction({
      connectionId: 'binance-primary', exchangeId: 'binance', windows, result: reconstruction, appliedAt: NOW_1
    })
    ledger.writeBackfillState({
      connectionId: 'binance-primary', exchangeId: 'binance', marketKind: 'derivative', symbolKey: 'SOLUSDT',
      earliestTradeId: null, earliestAt: null, resumeTradeId: null, completedAt: NOW_1, updatedAt: NOW_1
    })
    try {
      expect(ledger.readUnassignedIncome('binance-primary')).toHaveLength(2)
      const list = await service.listTrades({})
      expect(list.unassignedIncome.map((entry) => entry.nativeInstrumentId)).toEqual(['SOLUSDT'])
      const trade = list.trades[0]!
      const detail = await service.getTradeDetail(trade.tradeId)
      expect(detail.unassignedIncome.map((entry) => entry.nativeInstrumentId)).toEqual(['SOLUSDT'])
    } finally {
      service.close()
      ledger.close()
    }
  })
})

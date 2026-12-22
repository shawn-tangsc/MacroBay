import { describe, expect, it } from 'vitest'

import type {
  ExecutionRecord, IncomeRecord, ReconstructionInput
} from '../contracts/tradeLedger'
import { reconstructTrades } from './tradeReconstruction'

let seq = 0
function execution(overrides: Partial<ExecutionRecord> = {}): ExecutionRecord {
  seq += 1
  return {
    executionId: `ex-${seq}`,
    connectionId: 'binance-primary',
    exchangeId: 'binance',
    exchangeRecordId: `trade-${seq}`,
    rawRecordKey: `trade-${seq}`,
    accountScope: 'derivative',
    marketKind: 'derivative',
    nativeInstrumentId: 'ETHUSDT',
    instrumentId: 'binance:ETHUSDT',
    quoteAsset: 'USDT',
    side: 'buy',
    positionSide: 'long',
    baseQuantity: '1',
    price: '100',
    quoteQuantity: null,
    fee: '1',
    feeAsset: 'USDT',
    feeType: 'taker',
    realizedPnl: null,
    realizedPnlAsset: null,
    occurredAt: '2026-12-01T00:00:00.000Z',
    source: 'rest-backfill',
    ...overrides
  }
}

function income(overrides: Partial<IncomeRecord> = {}): IncomeRecord {
  seq += 1
  return {
    incomeId: `in-${seq}`,
    connectionId: 'binance-primary',
    exchangeId: 'binance',
    exchangeRecordId: `income-${seq}`,
    rawRecordKey: `income-${seq}`,
    accountScope: 'derivative',
    marketKind: 'derivative',
    nativeInstrumentId: 'ETHUSDT',
    instrumentId: 'binance:ETHUSDT',
    positionSide: 'long',
    entryType: 'funding',
    rawType: 'FUNDING_FEE',
    amount: '-0.2',
    asset: 'USDT',
    occurredAt: '2026-12-01T01:00:00.000Z',
    source: 'rest-backfill',
    ...overrides
  }
}

function input(overrides: Partial<ReconstructionInput> = {}): ReconstructionInput {
  return {
    connectionId: 'binance-primary',
    exchangeId: 'binance',
    windowStart: '2026-12-01T00:00:00.000Z',
    executions: [],
    incomeEntries: [],
    now: '2026-12-23T00:00:00.000Z',
    ...overrides
  }
}

describe('单连接内交易重建（B3-1）', () => {
  it('开仓、部分平仓同时有已实现与未实现，最后平仓：手续费/资金费分列，已实现净额分开算', () => {
    const open = execution({ occurredAt: '2026-12-01T00:00:00.000Z' })
    const partial = execution({
      side: 'sell', baseQuantity: '0.4', price: '120', fee: '0.5',
      occurredAt: '2026-12-01T02:00:00.000Z'
    })
    const funding = income({ occurredAt: '2026-12-01T03:00:00.000Z' })
    const partialResult = reconstructTrades(input({
      executions: [partial, open],
      incomeEntries: [funding],
      marks: [{
        accountScope: 'derivative', marketKind: 'derivative', nativeInstrumentId: 'ETHUSDT',
        instrumentId: 'binance:ETHUSDT', price: '130', observedAt: '2026-12-01T04:00:00.000Z'
      }]
    }))
    expect(partialResult.trades).toHaveLength(1)
    const running = partialResult.trades[0]
    expect(running?.status).toBe('open')
    expect(running?.closedAt).toBeNull()
    expect(running?.quantities).toEqual({ opened: '1', closed: '0.4', remaining: '0.6' })
    expect(running?.realizedPnl).toMatchObject({
      asset: 'USDT', gross: '8', fees: '1.5', funding: '-0.2', net: '6.3', availability: 'available'
    })
    expect(running?.unrealizedPnl).toMatchObject({
      asset: 'USDT', amount: '18', markPrice: '130', availability: 'available', source: 'computed-from-mark'
    })
    expect(partialResult.executionLinks.map((link) => link.role)).toEqual(['open', 'reduce'])
    expect(partialResult.incomeLinks).toEqual([{
      tradeId: running?.tradeId, incomeId: funding.incomeId, entryType: 'funding', amount: '-0.2', asset: 'USDT'
    }])

    const close = execution({
      side: 'sell', baseQuantity: '0.6', price: '90', fee: '0.3',
      occurredAt: '2026-12-01T05:00:00.000Z'
    })
    const closedResult = reconstructTrades(input({
      executions: [open, partial, close],
      incomeEntries: [funding]
    }))
    const closed = closedResult.trades[0]
    expect(closed?.status).toBe('closed')
    expect(closed?.closedAt).toBe('2026-12-01T05:00:00.000Z')
    expect(closed?.quantities).toEqual({ opened: '1', closed: '1', remaining: '0' })
    expect(closed?.realizedPnl).toMatchObject({
      gross: '2', fees: '1.8', funding: '-0.2', net: '0', availability: 'available', source: 'reconstructed'
    })
    expect(closed?.unrealizedPnl).toMatchObject({
      amount: null, markPrice: null, availability: 'not-applicable', source: null
    })
  })

  it('同一标的双向持仓各算各的交易，不互相抵消；另一连接/交易所不合并', () => {
    const long = execution({ positionSide: 'long', side: 'buy', occurredAt: '2026-12-01T00:00:00.000Z' })
    const short = execution({ positionSide: 'short', side: 'sell', occurredAt: '2026-12-01T00:01:00.000Z' })
    const other = execution({ exchangeId: 'okx', connectionId: 'okx-primary', positionSide: 'long', side: 'buy' })
    const result = reconstructTrades(input({ executions: [long, short, other] }))
    expect(result.trades).toHaveLength(3)
    expect(new Set(result.trades.map((trade) => trade.tradeId)).size).toBe(3)
    expect(result.trades.every((trade) => trade.status === 'open')).toBe(true)
  })

  it('窗口跨越：没有开仓成交只有减仓成交 → needs-review + history-window-truncated，不给盈亏结论', () => {
    const orphan = execution({ side: 'sell', positionSide: 'long', occurredAt: '2026-12-02T00:00:00.000Z' })
    const result = reconstructTrades(input({ executions: [orphan] }))
    expect(result.trades).toHaveLength(1)
    const trade = result.trades[0]
    expect(trade?.status).toBe('needs-review')
    expect(trade?.reconstructionStatus).toBe('needs-review')
    expect(trade?.reliability).toBe('needs-review')
    expect(trade?.reasonCodes).toContain('history-window-truncated')
    expect(trade?.realizedPnl).toMatchObject({ gross: null, fees: null, funding: null, net: null })
    expect(trade?.unrealizedPnl).toMatchObject({ amount: null, availability: 'not-applicable' })
    expect(result.reasonCodes).toContain('history-window-truncated')
  })

  it('收入归因：唯一匹配归给交易；无匹配、重复候选、未支持类型进未归属单列，不丢不跨所', () => {
    const open = execution({ occurredAt: '2026-12-01T00:00:00.000Z' })
    const close = execution({ side: 'sell', occurredAt: '2026-12-01T05:00:00.000Z' })
    const reopen = execution({ occurredAt: '2026-12-01T05:00:00.000Z' })
    const end = execution({ side: 'sell', occurredAt: '2026-12-01T09:00:00.000Z' })
    const matched = income({ occurredAt: '2026-12-01T03:00:00.000Z' })
    const boundary = income({ occurredAt: '2026-12-01T05:00:00.000Z' })
    const before = income({ occurredAt: '2026-11-30T23:00:00.000Z' })
    const otherType = income({ entryType: 'other', rawType: 'SOMETHING', occurredAt: '2026-12-01T02:00:00.000Z' })
    const otherExchange = income({ exchangeId: 'okx', connectionId: 'okx-primary', occurredAt: '2026-12-01T03:00:00.000Z' })
    const result = reconstructTrades(input({
      executions: [open, close, reopen, end],
      incomeEntries: [matched, boundary, before, otherType, otherExchange]
    }))
    expect(result.incomeLinks.map((link) => link.incomeId)).toEqual([matched.incomeId])
    const unassigned = new Map(result.unassignedIncome.map((entry) => [entry.id, entry]))
    expect(unassigned.get(boundary.incomeId)?.reasonCode).toBe('multiple-candidate-trades')
    expect(unassigned.get(before.incomeId)?.reasonCode).toBe('no-matching-trade')
    expect(unassigned.get(otherType.incomeId)?.reasonCode).toBe('unsupported-income-type')
    expect(unassigned.get(otherExchange.incomeId)?.reasonCode).toBe('no-matching-trade')
    expect(result.assignments.find((item) => item.incomeId === matched.incomeId)).toMatchObject({
      assignmentStatus: 'assigned', reasonCode: null
    })
    expect(result.assignments).toHaveLength(5)
  })

  it('净持仓模式反手：一笔成交拆成平旧仓与开新仓两段', () => {
    const open = execution({
      positionSide: 'both', side: 'buy', baseQuantity: '1', price: '100', occurredAt: '2026-12-01T00:00:00.000Z'
    })
    const reverse = execution({
      positionSide: 'both', side: 'sell', baseQuantity: '1.5', price: '110', occurredAt: '2026-12-01T01:00:00.000Z'
    })
    const result = reconstructTrades(input({ executions: [open, reverse] }))
    expect(result.trades).toHaveLength(2)
    const closed = result.trades.find((trade) => trade.status === 'closed')
    const opened = result.trades.find((trade) => trade.status === 'open')
    expect(closed?.direction).toBe('net-long')
    expect(closed?.quantities).toEqual({ opened: '1', closed: '1', remaining: '0' })
    expect(closed?.realizedPnl.gross).toBe('10')
    expect(opened?.direction).toBe('net-short')
    expect(opened?.quantities).toEqual({ opened: '0.5', closed: '0', remaining: '0.5' })
    expect(result.executionLinks.filter((link) => link.executionId === reverse.executionId).map((link) => link.role))
      .toEqual(['reverse-close', 'reverse-open'])
  })

  it('手续费缺失写 null + missing，不补 0，交易标 incomplete；成交缺数量/价格 → needs-review', () => {
    const open = execution({ fee: null, feeAsset: null, occurredAt: '2026-12-01T00:00:00.000Z' })
    const close = execution({ side: 'sell', fee: null, feeAsset: null, occurredAt: '2026-12-01T01:00:00.000Z' })
    const result = reconstructTrades(input({ executions: [open, close] }))
    const trade = result.trades[0]
    expect(trade?.status).toBe('closed')
    expect(trade?.realizedPnl).toMatchObject({ gross: '0', fees: null, availability: 'missing' })
    expect(trade?.realizedPnl.net).toBeNull()
    expect(trade?.reasonCodes).toContain('missing-field')
    expect(trade?.reliability).toBe('incomplete')

    const broken = execution({ baseQuantity: null, occurredAt: '2026-12-02T00:00:00.000Z' })
    const brokenResult = reconstructTrades(input({ executions: [broken] }))
    expect(brokenResult.trades[0]?.status).toBe('needs-review')
    expect(brokenResult.trades[0]?.reasonCodes).toContain('missing-field')
    expect(brokenResult.trades[0]?.quantities).toEqual({ opened: null, closed: null, remaining: null })
  })

  it('同一成交顺序不同、输入重复都得到相同的交易与版本 id（幂等）', () => {
    const open = execution({ occurredAt: '2026-12-01T00:00:00.000Z' })
    const close = execution({ side: 'sell', occurredAt: '2026-12-01T01:00:00.000Z' })
    const first = reconstructTrades(input({ executions: [open, close, open] }))
    const second = reconstructTrades(input({ executions: [close, open] }))
    expect(first.trades[0]?.tradeId).toBe(second.trades[0]?.tradeId)
    expect(first.versions[0]?.versionId).toBe(second.versions[0]?.versionId)
    expect(first.trades).toHaveLength(1)
  })
})

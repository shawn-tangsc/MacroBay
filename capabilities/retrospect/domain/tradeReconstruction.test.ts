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
    nativeQuantity: null,
    nativeQuantityUnit: null,
    contractSize: null,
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
    windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
    executions: [],
    incomeEntries: [],
    now: '2026-12-23T00:00:00.000Z',
    ...overrides
  }
}

describe('单连接内交易重建（B3-1 审核补记）', () => {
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
      asset: 'USDT', gross: '8', fees: '1.5', funding: '-0.2', otherIncome: '0', net: '6.3',
      availability: 'available', source: 'reconstructed'
    })
    expect(running?.unrealizedPnl).toMatchObject({
      asset: 'USDT', amount: '18', markPrice: '130', availability: 'available', source: 'computed-from-mark'
    })
    expect(partialResult.executionLinks.map((link) => link.role)).toEqual(['open', 'reduce'])
    expect(partialResult.incomeLinks).toEqual([{
      tradeId: running?.tradeId, incomeId: funding.incomeId, entryType: 'funding', amount: '-0.2', asset: 'USDT',
      occurredAt: funding.occurredAt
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
      gross: '2', fees: '1.8', funding: '-0.2', otherIncome: '0', net: '0', availability: 'available'
    })
    expect(closed?.unrealizedPnl).toMatchObject({
      amount: null, markPrice: null, availability: 'not-applicable', source: null
    })
  })

  it('盈亏资产取成交的计价资产，不取手续费资产；不同资产不相加、不换算，原资产费用留在执行记录', () => {
    const open = execution({ fee: '0.02', feeAsset: 'BNB', occurredAt: '2026-12-01T00:00:00.000Z' })
    const close = execution({
      side: 'sell', price: '110', fee: '0.01', feeAsset: 'BNB', occurredAt: '2026-12-01T01:00:00.000Z'
    })
    const result = reconstructTrades(input({ executions: [open, close] }))
    const trade = result.trades[0]
    expect(trade?.realizedPnl).toEqual({
      asset: 'USDT', gross: '10', fees: null, funding: '0', otherIncome: '0', net: null,
      availability: 'unavailable', source: 'reconstructed'
    })
    expect(trade?.reasonCodes).toContain('mixed-settlement-unit')
    expect(trade?.reliability).toBe('incomplete')
    expect(result.executionLinks.map((link) => link.executionId)).toEqual([open.executionId, close.executionId])
  })

  it('盈亏资产缺失或生命周期内计价资产不一致 → 不给盈亏数字；手续费资产缺失标 missing-field', () => {
    const missingAsset = reconstructTrades(input({
      executions: [
        execution({ quoteAsset: null, feeAsset: null, occurredAt: '2026-12-01T00:00:00.000Z' })
      ]
    }))
    expect(missingAsset.trades[0]?.realizedPnl).toEqual({
      asset: null, gross: null, fees: null, funding: null, otherIncome: null, net: null,
      availability: 'unavailable', source: 'reconstructed'
    })
    expect(missingAsset.trades[0]?.reasonCodes).toContain('missing-field')
    expect(missingAsset.trades[0]?.status).toBe('open')

    const mixed = reconstructTrades(input({
      executions: [
        execution({ quoteAsset: 'USDT', occurredAt: '2026-12-01T00:00:00.000Z' }),
        execution({ quoteAsset: 'USDC', occurredAt: '2026-12-01T01:00:00.000Z' })
      ]
    }))
    expect(mixed.trades[0]?.realizedPnl.asset).toBeNull()
    expect(mixed.trades[0]?.realizedPnl.gross).toBeNull()
    expect(mixed.trades[0]?.reasonCodes).toContain('mixed-settlement-unit')

    const feeMissing = reconstructTrades(input({
      executions: [
        execution({ fee: null, feeAsset: null, occurredAt: '2026-12-01T00:00:00.000Z' })
      ]
    }))
    expect(feeMissing.trades[0]?.realizedPnl).toMatchObject({
      asset: 'USDT', gross: '0', fees: null, funding: '0', otherIncome: '0', net: null,
      availability: 'unavailable'
    })
    expect(feeMissing.trades[0]?.reasonCodes).toContain('missing-field')
  })

  it('进行中尚未减仓：已实现毛盈亏是确实的 0，仍汇总手续费/资金费/其他收入并算净额；无 mark 的未实现是 unavailable', () => {
    const open = execution({ fee: '1', occurredAt: '2026-12-01T00:00:00.000Z' })
    const funding = income({ occurredAt: '2026-12-01T01:00:00.000Z' })
    const rebate = income({ entryType: 'rebate', rawType: 'REBATE', amount: '0.3', occurredAt: '2026-12-01T02:00:00.000Z' })
    const result = reconstructTrades(input({ executions: [open], incomeEntries: [funding, rebate] }))
    const trade = result.trades[0]
    expect(trade?.status).toBe('open')
    expect(trade?.realizedPnl).toMatchObject({
      asset: 'USDT', gross: '0', fees: '1', funding: '-0.2', otherIncome: '0.3', net: '-0.9',
      availability: 'available'
    })
    expect(trade?.unrealizedPnl).toMatchObject({
      asset: 'USDT', amount: null, availability: 'unavailable', source: null
    })
    expect(trade?.reasonCodes).toContain('missing-field')
  })

  it('归属的 rebate/commission 进 otherIncome；realized-pnl 类不重复计入；其他资产不进净额', () => {
    const open = execution({ fee: '1', occurredAt: '2026-12-01T00:00:00.000Z' })
    const close = execution({
      side: 'sell', price: '110', fee: '1', occurredAt: '2026-12-01T02:00:00.000Z'
    })
    const rebate = income({ entryType: 'rebate', amount: '0.3', occurredAt: '2026-12-01T01:00:00.000Z' })
    const commission = income({ entryType: 'commission', amount: '0.2', occurredAt: '2026-12-01T01:30:00.000Z' })
    const reported = income({ entryType: 'realized-pnl', amount: '5', occurredAt: '2026-12-01T02:00:00.000Z' })
    const result = reconstructTrades(input({
      executions: [open, close], incomeEntries: [rebate, commission, reported]
    }))
    expect(result.trades[0]?.realizedPnl).toMatchObject({
      asset: 'USDT', gross: '10', fees: '2', funding: '0', otherIncome: '0.5', net: '8.5',
      availability: 'available'
    })
    expect(result.incomeLinks).toHaveLength(3)
    expect(result.assignments.every((item) => item.assignmentStatus === 'assigned')).toBe(true)

    const foreign = reconstructTrades(input({
      executions: [open, close],
      incomeEntries: [income({ entryType: 'rebate', amount: '0.3', asset: 'BNB', occurredAt: '2026-12-01T01:00:00.000Z' })]
    }))
    expect(foreign.trades[0]?.realizedPnl).toMatchObject({
      gross: '10', fees: '2', funding: '0', otherIncome: null, net: null, availability: 'unavailable'
    })
    expect(foreign.trades[0]?.reasonCodes).toContain('mixed-settlement-unit')
  })

  it('收入归因：唯一匹配归给交易；无匹配、重复候选、未支持类型进未归属单列，不丢不跨所；重复候选命中交易 needs-review', () => {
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
    expect(unassigned.has(before.incomeId)).toBe(false)
    expect(result.assignments).toHaveLength(4)
    expect(unassigned.get(boundary.incomeId)?.reasonCode).toBe('multiple-candidate-trades')
    expect(unassigned.get(otherType.incomeId)?.reasonCode).toBe('unsupported-income-type')
    expect(unassigned.get(otherExchange.incomeId)?.reasonCode).toBe('no-matching-trade')
    expect(result.assignments.find((item) => item.incomeId === matched.incomeId)).toMatchObject({
      assignmentStatus: 'assigned', reasonCode: null
    })
    const boundaryTrades = result.trades.filter((trade) =>
      trade.reasonCodes.includes('multiple-candidate-trades'))
    expect(boundaryTrades).toHaveLength(2)
    for (const trade of boundaryTrades) {
      expect(trade.status).toBe('needs-review')
      expect(trade.realizedPnl.gross).toBeNull()
      expect(trade.realizedPnl.availability).toBe('unavailable')
    }
  })

  it('未归属收入按账户范围/市场类型/标的/方向命中；现货与合约共用原生 symbol 不跨账户误伤', () => {
    const spot = execution({
      accountScope: 'spot', marketKind: 'spot', nativeInstrumentId: 'BTCUSDT',
      instrumentId: 'binance:BTCUSDT', positionSide: 'long', feeAsset: 'USDT',
      occurredAt: '2026-12-01T00:00:00.000Z'
    })
    const derivative = execution({
      nativeInstrumentId: 'BTCUSDT', instrumentId: 'binance:BTCUSDT',
      positionSide: 'long', occurredAt: '2026-12-01T00:00:00.000Z'
    })
    const badIncome = income({
      accountScope: 'derivative', marketKind: 'derivative', nativeInstrumentId: 'BTCUSDT',
      instrumentId: 'binance:BTCUSDT', positionSide: 'long', entryType: 'other', rawType: 'ODD',
      occurredAt: '2026-12-01T01:00:00.000Z'
    })
    const result = reconstructTrades(input({ executions: [spot, derivative], incomeEntries: [badIncome] }))
    const spotTrade = result.trades.find((trade) => trade.accountScope === 'spot')!
    const derivativeTrade = result.trades.find((trade) => trade.accountScope === 'derivative')!
    expect(spotTrade.status).toBe('open')
    expect(spotTrade.reasonCodes).not.toContain('unsupported-income-type')
    expect(derivativeTrade.status).toBe('needs-review')
    expect(derivativeTrade.reasonCodes).toContain('unsupported-income-type')
    expect(derivativeTrade.realizedPnl).toMatchObject({
      gross: null, fees: null, funding: null, otherIncome: null, net: null, availability: 'unavailable'
    })
    expect(derivativeTrade.unrealizedPnl.availability).toBe('unavailable')
  })

  it('现货强制长仓：没有买入的卖出是窗口跨越 needs-review，不建空仓；超卖不新建空仓并标 missing-execution', () => {
    const sellOnly = execution({
      accountScope: 'spot', marketKind: 'spot', nativeInstrumentId: 'BTCUSDT',
      instrumentId: 'binance:BTCUSDT', positionSide: 'both', side: 'sell',
      occurredAt: '2026-12-02T00:00:00.000Z'
    })
    const orphanResult = reconstructTrades(input({ executions: [sellOnly] }))
    expect(orphanResult.trades).toHaveLength(1)
    expect(orphanResult.trades[0]?.status).toBe('needs-review')
    expect(orphanResult.trades[0]?.direction).toBe('long')
    expect(orphanResult.trades[0]?.positionSide).toBe('long')
    expect(orphanResult.trades[0]?.reasonCodes).toContain('history-window-truncated')

    const buy = execution({
      accountScope: 'spot', marketKind: 'spot', nativeInstrumentId: 'BTCUSDT',
      instrumentId: 'binance:BTCUSDT', positionSide: 'both', side: 'buy', baseQuantity: '1',
      occurredAt: '2026-12-01T00:00:00.000Z'
    })
    const oversell = execution({
      accountScope: 'spot', marketKind: 'spot', nativeInstrumentId: 'BTCUSDT',
      instrumentId: 'binance:BTCUSDT', positionSide: 'both', side: 'sell', baseQuantity: '1.5',
      occurredAt: '2026-12-01T02:00:00.000Z'
    })
    const overResult = reconstructTrades(input({ executions: [buy, oversell] }))
    expect(overResult.trades).toHaveLength(1)
    expect(overResult.trades[0]?.status).toBe('needs-review')
    expect(overResult.trades[0]?.direction).toBe('long')
    expect(overResult.trades[0]?.reasonCodes).toContain('missing-execution')
    expect(overResult.trades[0]?.realizedPnl.gross).toBeNull()
  })

  it('单向合约无持仓却收到非零已实现盈亏 → 窗口跨越 needs-review，不伪造反向开仓', () => {
    const lateClose = execution({
      positionSide: 'both', side: 'sell', realizedPnl: '5', realizedPnlAsset: 'USDT',
      occurredAt: '2026-12-02T00:00:00.000Z'
    })
    const result = reconstructTrades(input({ executions: [lateClose] }))
    expect(result.trades).toHaveLength(1)
    expect(result.trades[0]?.status).toBe('needs-review')
    expect(result.trades[0]?.direction).toBe('net-long')
    expect(result.trades[0]?.reasonCodes).toContain('history-window-truncated')
    expect(result.trades[0]?.realizedPnl.gross).toBeNull()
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

  it('净持仓模式合约反手：一笔成交拆成平旧仓与开新仓两段', () => {
    const open = execution({
      positionSide: 'both', side: 'buy', baseQuantity: '1', price: '100', occurredAt: '2026-12-01T00:00:00.000Z'
    })
    const reverse = execution({
      positionSide: 'both', side: 'sell', baseQuantity: '1.5', price: '110', occurredAt: '2026-12-01T01:00:00.000Z'
    })
    const result = reconstructTrades(input({
      executions: [open, reverse],
      marks: [{
        accountScope: 'derivative', marketKind: 'derivative', nativeInstrumentId: 'ETHUSDT',
        instrumentId: 'binance:ETHUSDT', price: '105', observedAt: '2026-12-01T02:00:00.000Z'
      }]
    }))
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

  it('windowStart 生效：窗口前已平仓历史不进入重建；窗口前开仓仍开/窗口内平仓标 history-window-truncated；窗内新交易正常', () => {
    const closedBefore = [
      execution({ nativeInstrumentId: 'AAA', instrumentId: 'binance:AAA', occurredAt: '2026-12-01T00:00:00.000Z' }),
      execution({ nativeInstrumentId: 'AAA', instrumentId: 'binance:AAA', side: 'sell', occurredAt: '2026-12-02T00:00:00.000Z' })
    ]
    const stillOpen = [execution({ nativeInstrumentId: 'BBB', instrumentId: 'binance:BBB', occurredAt: '2026-12-05T00:00:00.000Z' })]
    const closedInWindow = [
      execution({ nativeInstrumentId: 'CCC', instrumentId: 'binance:CCC', occurredAt: '2026-12-05T00:00:00.000Z' }),
      execution({ nativeInstrumentId: 'CCC', instrumentId: 'binance:CCC', side: 'sell', occurredAt: '2026-12-12T00:00:00.000Z' })
    ]
    const openedInWindow = [execution({ nativeInstrumentId: 'DDD', instrumentId: 'binance:DDD', occurredAt: '2026-12-11T00:00:00.000Z' })]
    const result = reconstructTrades(input({
      windows: { spot: null, derivative: '2026-12-10T00:00:00.000Z' },
      executions: [...closedBefore, ...stillOpen, ...closedInWindow, ...openedInWindow]
    }))
    expect(result.trades.map((trade) => trade.nativeInstrumentId).sort()).toEqual(['BBB', 'CCC', 'DDD'])
    for (const symbol of ['BBB', 'CCC']) {
      const trade = result.trades.find((item) => item.nativeInstrumentId === symbol)!
      expect(trade.status).toBe('needs-review')
      expect(trade.reasonCodes).toContain('history-window-truncated')
      expect(trade.realizedPnl.gross).toBeNull()
      expect(trade.realizedPnl.availability).toBe('unavailable')
      expect(trade.unrealizedPnl.availability).toBe('unavailable')
    }
    const normal = result.trades.find((item) => item.nativeInstrumentId === 'DDD')!
    expect(normal.status).toBe('open')
    expect(normal.reasonCodes).not.toContain('history-window-truncated')
  })

  it('成交缺数量/价格或未知方向 → needs-review；输入顺序不同/重复得到相同 trade/version id', () => {
    const broken = execution({ baseQuantity: null })
    const brokenResult = reconstructTrades(input({ executions: [broken] }))
    expect(brokenResult.trades[0]?.status).toBe('needs-review')
    expect(brokenResult.trades[0]?.reasonCodes).toContain('missing-field')
    expect(brokenResult.trades[0]?.quantities).toEqual({ opened: null, closed: null, remaining: null })

    const open = execution({ occurredAt: '2026-12-01T00:00:00.000Z' })
    const close = execution({ side: 'sell', occurredAt: '2026-12-01T01:00:00.000Z' })
    const first = reconstructTrades(input({ executions: [open, close, open] }))
    const second = reconstructTrades(input({ executions: [close, open] }))
    expect(first.trades[0]?.tradeId).toBe(second.trades[0]?.tradeId)
    expect(first.versions[0]?.versionId).toBe(second.versions[0]?.versionId)
    expect(first.trades).toHaveLength(1)
  })

  it('未归属收入按方向兼容：方向不符不误伤；金额/资产缺失且落在窗口内 → 交易 needs-review、盈亏 unavailable', () => {
    const open = execution({ fee: '1', occurredAt: '2026-12-01T00:00:00.000Z' })
    const wrongSide = income({
      positionSide: 'short', amount: null, asset: null, occurredAt: '2026-12-01T01:00:00.000Z'
    })
    const rightSide = income({
      positionSide: 'long', amount: null, asset: null, occurredAt: '2026-12-01T02:00:00.000Z'
    })
    const onlyWrong = reconstructTrades(input({ executions: [open], incomeEntries: [wrongSide] }))
    expect(onlyWrong.trades[0]?.status).toBe('open')
    expect(onlyWrong.trades[0]?.realizedPnl.availability).toBe('available')
    expect(onlyWrong.unassignedIncome[0]).toMatchObject({ reasonCode: 'missing-field', availability: 'unavailable' })

    const both = reconstructTrades(input({ executions: [open], incomeEntries: [wrongSide, rightSide] }))
    expect(both.trades[0]?.status).toBe('needs-review')
    expect(both.trades[0]?.reasonCodes).toContain('missing-field')
    expect(both.trades[0]?.realizedPnl).toMatchObject({
      gross: null, fees: null, funding: null, otherIncome: null, net: null, availability: 'unavailable'
    })
    expect(both.trades[0]?.unrealizedPnl.availability).toBe('unavailable')
  })

  it('现货不复用 30 天窗口：窗口前买入仍正常（不标 history-window-truncated），未实现恒 not-applicable；Trade 必带 marketKind', () => {
    const buy = execution({
      accountScope: 'spot', marketKind: 'spot', nativeInstrumentId: 'BTCUSDT',
      instrumentId: 'binance:BTCUSDT', positionSide: 'long', baseQuantity: '1', price: '100',
      occurredAt: '2026-10-08T00:00:00.000Z'
    })
    const result = reconstructTrades(input({
      windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      executions: [buy],
      marks: [{
        accountScope: 'spot', marketKind: 'spot', nativeInstrumentId: 'BTCUSDT',
        instrumentId: 'binance:BTCUSDT', price: '200', observedAt: '2026-12-23T00:00:00.000Z'
      }]
    }))
    const trade = result.trades[0]!
    expect(trade.marketKind).toBe('spot')
    expect(trade.status).toBe('open')
    expect(trade.reasonCodes).not.toContain('history-window-truncated')
    expect(trade.realizedPnl).toMatchObject({ asset: 'USDT', gross: '0', fees: '1', net: '-1', availability: 'available' })
    expect(trade.unrealizedPnl).toMatchObject({
      asset: null, amount: null, markPrice: null, observedAt: null, availability: 'not-applicable', source: null
    })
    expect(trade.reasonCodes).not.toContain('missing-field')
  })

  it('合约窗口前开仓在窗口内平仓：仍标 needs-review 且 Pre-window 规则只作用于合约', () => {
    const open = execution({ occurredAt: '2026-11-20T00:00:00.000Z' })
    const close = execution({ side: 'sell', occurredAt: '2026-12-05T00:00:00.000Z' })
    const result = reconstructTrades(input({
      windows: { spot: null, derivative: '2026-12-01T00:00:00.000Z' },
      executions: [open, close]
    }))
    expect(result.trades[0]?.marketKind).toBe('derivative')
    expect(result.trades[0]?.status).toBe('needs-review')
    expect(result.trades[0]?.reasonCodes).toContain('history-window-truncated')
    expect(result.trades[0]?.realizedPnl.gross).toBeNull()
  })
})

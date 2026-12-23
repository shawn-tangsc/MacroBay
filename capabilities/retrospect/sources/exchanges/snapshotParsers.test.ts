import { describe, expect, it } from 'vitest'

import type { ExchangeDefinition, InstrumentMeta, SnapshotParseContext } from '../../contracts/exchangeDefinition'
import { binanceExchangeDefinition } from './binance'
import { okxExchangeDefinition } from './okx'

const BINANCE_INSTRUMENTS: readonly InstrumentMeta[] = [
  { exchangeId: 'binance', nativeInstrumentId: 'BTCUSDT', marketKind: 'spot', baseAsset: 'BTC', quoteAsset: 'USDT', settlementAsset: null, contractSize: null },
  { exchangeId: 'binance', nativeInstrumentId: 'ETHUSDT', marketKind: 'derivative', baseAsset: 'ETH', quoteAsset: 'USDT', settlementAsset: 'USDT', contractSize: '1' }
]

const OKX_INSTRUMENTS: readonly InstrumentMeta[] = [
  { exchangeId: 'okx', nativeInstrumentId: 'BTC-USDT', marketKind: 'spot', baseAsset: 'BTC', quoteAsset: 'USDT', settlementAsset: null, contractSize: null },
  { exchangeId: 'okx', nativeInstrumentId: 'ETH-USDT-SWAP', marketKind: 'derivative', baseAsset: 'ETH', quoteAsset: 'USDT', settlementAsset: 'USDT', contractSize: '0.1' }
]

function sourceOf(definition: ExchangeDefinition, input: Readonly<{ kind: string; accountScope: string; wallet?: string }>) {
  const source = definition.snapshot.find((item) =>
    item.kind === input.kind && item.accountScope === input.accountScope && item.wallet === input.wallet)
  if (source === undefined) throw new Error(`missing source ${input.accountScope}/${input.kind}/${input.wallet ?? ''}`)
  return source
}

function contextOf(definition: ExchangeDefinition, instruments: readonly InstrumentMeta[], source: {
  accountScope: string; wallet?: string
}): SnapshotParseContext {
  return {
    exchangeId: definition.exchangeId,
    accountScope: source.accountScope,
    ...(source.wallet === undefined ? {} : { wallet: source.wallet }),
    instruments
  }
}

describe('两所账户快照解析（B2-2）', () => {
  it('币安现货：free+locked 求和、零余额跳过、按元数据给现货符号；缺字段不给 0', () => {
    const source = sourceOf(binanceExchangeDefinition, { kind: 'balances', accountScope: 'spot' })
    const parsed = source.parse({
      balances: [
        { asset: 'BTC', free: '0.20000000', locked: '0.04542000' },
        { asset: 'ETH', free: '0', locked: '0.00000000' },
        { asset: 'DOGE', free: '1.5' }
      ]
    }, contextOf(binanceExchangeDefinition, BINANCE_INSTRUMENTS, source))
    expect(parsed.status).toBe('ok')
    expect(parsed.balances?.map((item) => item.asset)).toEqual(['BTC', 'DOGE'])
    expect(parsed.balances?.[0]).toMatchObject({
      asset: 'BTC', nativeInstrumentId: 'BTCUSDT', free: '0.2', locked: '0.04542', total: '0.24542',
      valuation: null, valuationAvailability: 'unavailable'
    })
    expect(parsed.balances?.[1]).toMatchObject({ asset: 'DOGE', total: null, free: '1.5', locked: null })
    expect(parsed.missingReasons).toContain('missing-field')
  })

  it('币安现货余额映射符号：优先 USDT 计价对，不再取同基础资产的随意计价对（如 ETHARS）', () => {
    const source = sourceOf(binanceExchangeDefinition, { kind: 'balances', accountScope: 'spot' })
    const instruments: readonly InstrumentMeta[] = [
      { exchangeId: 'binance', nativeInstrumentId: 'ETHARS', marketKind: 'spot', baseAsset: 'ETH', quoteAsset: 'ARS', settlementAsset: null, contractSize: null },
      { exchangeId: 'binance', nativeInstrumentId: 'ETHUSDT', marketKind: 'spot', baseAsset: 'ETH', quoteAsset: 'USDT', settlementAsset: null, contractSize: null },
      { exchangeId: 'binance', nativeInstrumentId: 'USDTAED', marketKind: 'spot', baseAsset: 'USDT', quoteAsset: 'AED', settlementAsset: null, contractSize: null }
    ]
    const parsed = source.parse({ balances: [
      { asset: 'ETH', free: '1' },
      { asset: 'USDT', free: '10' }
    ] }, contextOf(binanceExchangeDefinition, instruments, source))
    expect(parsed.balances?.[0]).toMatchObject({ asset: 'ETH', nativeInstrumentId: 'ETHUSDT' })
    expect(parsed.balances?.[1]).toMatchObject({ asset: 'USDT', nativeInstrumentId: null })
  })

  it('币安合约：方向由 positionSide 或 signed positionAmt 决定、名义取绝对值、摘要与元数据映射', () => {
    const source = sourceOf(binanceExchangeDefinition, { kind: 'positions', accountScope: 'derivative' })
    const parsed = source.parse({
      totalMarginBalance: '6284.73',
      totalUnrealizedProfit: '58.87',
      positions: [
        {
          symbol: 'ETHUSDT', positionAmt: '-1.5', positionSide: 'BOTH', entryPrice: '3000', markPrice: '3100',
          liquidationPrice: '3200', notional: '-4650', initialMargin: '500', unrealizedProfit: '-150',
          leverage: '10', marginAsset: 'USDT'
        },
        { symbol: 'ETHUSDT', positionAmt: '0', positionSide: 'BOTH' }
      ]
    }, contextOf(binanceExchangeDefinition, BINANCE_INSTRUMENTS, source))
    expect(parsed.summary).toEqual({ equity: '6284.73', equityAsset: 'USDT', unrealizedPnl: '58.87' })
    expect(parsed.positions).toHaveLength(1)
    expect(parsed.positions?.[0]).toMatchObject({
      nativeInstrumentId: 'ETHUSDT', positionSide: 'short', quantity: '1.5', quantityUnit: 'base',
      nativeQuantity: '1.5', nativeQuantityUnit: 'base', baseAsset: 'ETH', settlementAsset: 'USDT',
      notional: '4650', initialMargin: '500', unrealizedPnl: '-150', leverage: '10', marginAsset: 'USDT',
      availability: 'available'
    })
  })

  it('币安合约 positionRisk 按 symbol+positionSide 合并标记价/强平价/保证金资产；未知 symbol 忽略；拿不到写 null+missing-field', () => {
    const source = sourceOf(binanceExchangeDefinition, { kind: 'positions', accountScope: 'derivative' })
    const context = contextOf(binanceExchangeDefinition, BINANCE_INSTRUMENTS, source)
    const primary = {
      totalMarginBalance: '100', totalUnrealizedProfit: '1',
      positions: [{ symbol: 'ETHUSDT', positionAmt: '1', positionSide: 'BOTH', entryPrice: '3000', unrealizedProfit: '10', leverage: '5' }]
    }
    const merged = source.parse(primary, context, [[
      {
        symbol: 'ETHUSDT', positionSide: 'BOTH', markPrice: '3100', liquidationPrice: '2500',
        marginAsset: 'USDT', notional: '3100', entryPrice: '3000', unrealizedProfit: '10', leverage: '5'
      },
      { symbol: 'SOLUSDT', positionSide: 'BOTH', markPrice: '100' }
    ]])
    expect(merged.status).toBe('ok')
    expect(merged.positions).toHaveLength(1)
    expect(merged.positions?.[0]).toMatchObject({
      nativeInstrumentId: 'ETHUSDT', markPrice: '3100', liquidationPrice: '2500', marginAsset: 'USDT',
      notional: '3100', entryPrice: '3000', unrealizedPnl: '10', leverage: '5', availability: 'available',
      missingReasons: []
    })
    expect(merged.missingReasons).not.toContain('missing-field')

    const withoutRisk = source.parse(primary, context, [[]])
    expect(withoutRisk.positions?.[0]).toMatchObject({
      markPrice: null, liquidationPrice: null, marginAsset: null, notional: null, availability: 'unavailable'
    })
    expect(withoutRisk.positions?.[0]?.missingReasons).toContain('missing-field')
    expect(withoutRisk.missingReasons).toContain('missing-field')
  })

  it('OKX 交易账户/资金账户两个钱包分别解析；零余额跳过、资金账户可用量可回算', () => {
    const trading = sourceOf(okxExchangeDefinition, { kind: 'balances', accountScope: 'spot', wallet: 'trading' })
    const funding = sourceOf(okxExchangeDefinition, { kind: 'balances', accountScope: 'spot', wallet: 'funding' })
    const tradingParsed = trading.parse({
      code: '0',
      data: [{ details: [
        { ccy: 'BTC', cashBal: '0.14320000', availBal: '0.1432', frozenBal: '0', eq: '0.1432' },
        { ccy: 'ETH', cashBal: '0', availBal: '0', frozenBal: '0' }
      ] }]
    }, contextOf(okxExchangeDefinition, OKX_INSTRUMENTS, trading))
    expect(tradingParsed.balances).toHaveLength(1)
    expect(tradingParsed.balances?.[0]).toMatchObject({
      asset: 'BTC', nativeInstrumentId: 'BTC-USDT', free: '0.1432', locked: '0', total: '0.1432',
      valuation: null, valuationAvailability: 'unavailable'
    })
    const fundingParsed = funding.parse({
      code: '0',
      data: [{ ccy: 'BTC', bal: '0.04', availBal: '0.04', frozenBal: '0' }]
    }, contextOf(okxExchangeDefinition, OKX_INSTRUMENTS, funding))
    expect(fundingParsed.balances?.[0]).toMatchObject({ asset: 'BTC', total: '0.04', free: '0.04' })
  })

  it('OKX 合约：张数 × 面值折算基础资产并保留原始张数；摘要取 USDT 详情', () => {
    const summarySource = sourceOf(okxExchangeDefinition, { kind: 'summary', accountScope: 'derivative' })
    const summaryParsed = summarySource.parse({
      code: '0',
      data: [{ totalEq: '999', details: [{ ccy: 'USDT', eq: '3284.17', upl: '24.97' }] }]
    }, contextOf(okxExchangeDefinition, OKX_INSTRUMENTS, summarySource))
    expect(summaryParsed.summary).toEqual({ equity: '3284.17', equityAsset: 'USDT', unrealizedPnl: '24.97' })

    const positionsSource = sourceOf(okxExchangeDefinition, { kind: 'positions', accountScope: 'derivative' })
    const parsed = positionsSource.parse({
      code: '0',
      data: [{
        instId: 'ETH-USDT-SWAP', pos: '15', posSide: 'long', avgPx: '3000', markPx: '3100', liqPx: '2500',
        notionalUsd: '4650', imr: '310', upl: '150', lever: '10'
      }]
    }, contextOf(okxExchangeDefinition, OKX_INSTRUMENTS, positionsSource))
    expect(parsed.positions).toHaveLength(1)
    expect(parsed.positions?.[0]).toMatchObject({
      nativeInstrumentId: 'ETH-USDT-SWAP', positionSide: 'long', quantity: '1.5', quantityUnit: 'base',
      nativeQuantity: '15', nativeQuantityUnit: 'contract', contractSize: '0.1', baseAsset: 'ETH',
      settlementAsset: 'USDT', notional: '4650', availability: 'available'
    })
  })

  it('OKX 空持仓：未实现盈亏为事实 0 且无 missing-field；有持仓缺摘要仍 missing-field；零仓行不算持仓', () => {
    const summarySource = sourceOf(okxExchangeDefinition, { kind: 'summary', accountScope: 'derivative' })
    const context = contextOf(okxExchangeDefinition, OKX_INSTRUMENTS, summarySource)
    const empty = summarySource.parse({
      code: '0', data: [{ totalEq: '1429.82', details: [] }]
    }, context, [{ code: '0', data: [] }])
    expect(empty.status).toBe('ok')
    expect(empty.summary).toEqual({ equity: '1429.82', equityAsset: 'USDT', unrealizedPnl: '0' })
    expect(empty.missingReasons).toEqual([])

    const zeroRows = summarySource.parse({
      code: '0', data: [{ totalEq: '1429.82', details: [] }]
    }, context, [{ code: '0', data: [{ instId: 'ETH-USDT-SWAP', pos: '0' }] }])
    expect(zeroRows.summary?.unrealizedPnl).toBe('0')
    expect(zeroRows.missingReasons).toEqual([])

    const withPosition = summarySource.parse({
      code: '0', data: [{ totalEq: '1429.82', details: [] }]
    }, context, [{ code: '0', data: [{ instId: 'ETH-USDT-SWAP', pos: '1' }] }])
    expect(withPosition.summary?.unrealizedPnl).toBeNull()
    expect(withPosition.missingReasons).toContain('missing-field')

    // 持仓不可读（companion 结构非法）不得写 0
    const unreadablePositions = summarySource.parse({
      code: '0', data: [{ totalEq: '1429.82', details: [] }]
    }, context, [{ code: '0', data: 'bad' }])
    expect(unreadablePositions.summary?.unrealizedPnl).toBeNull()
    expect(unreadablePositions.missingReasons).toContain('missing-field')
  })

  it('OKX 现货标的映射：优先 USDT 计价、其次 USDC、都没有则 null（USDT 自身不对应 AED 等随意计价对）', () => {
    const source = sourceOf(okxExchangeDefinition, { kind: 'balances', accountScope: 'spot', wallet: 'trading' })
    const instruments: readonly InstrumentMeta[] = [
      { exchangeId: 'okx', nativeInstrumentId: 'BTC-AED', marketKind: 'spot', baseAsset: 'BTC', quoteAsset: 'AED', settlementAsset: null, contractSize: null },
      { exchangeId: 'okx', nativeInstrumentId: 'BTC-USDT', marketKind: 'spot', baseAsset: 'BTC', quoteAsset: 'USDT', settlementAsset: null, contractSize: null },
      { exchangeId: 'okx', nativeInstrumentId: 'USDT-AED', marketKind: 'spot', baseAsset: 'USDT', quoteAsset: 'AED', settlementAsset: null, contractSize: null },
      { exchangeId: 'okx', nativeInstrumentId: 'ETH-USDC', marketKind: 'spot', baseAsset: 'ETH', quoteAsset: 'USDC', settlementAsset: null, contractSize: null },
      { exchangeId: 'okx', nativeInstrumentId: 'ETH-USDT', marketKind: 'spot', baseAsset: 'ETH', quoteAsset: 'USDT', settlementAsset: null, contractSize: null },
      { exchangeId: 'okx', nativeInstrumentId: 'SOL-USDC', marketKind: 'spot', baseAsset: 'SOL', quoteAsset: 'USDC', settlementAsset: null, contractSize: null },
      { exchangeId: 'okx', nativeInstrumentId: 'SOL-AED', marketKind: 'spot', baseAsset: 'SOL', quoteAsset: 'AED', settlementAsset: null, contractSize: null }
    ]
    const parsed = source.parse({
      code: '0', data: [{ details: [
        { ccy: 'BTC', cashBal: '1' }, { ccy: 'USDT', cashBal: '10' },
        { ccy: 'ETH', cashBal: '2' }, { ccy: 'SOL', cashBal: '3' }
      ] }]
    }, contextOf(okxExchangeDefinition, instruments, source))
    expect(parsed.balances?.map((item) => [item.asset, item.nativeInstrumentId])).toEqual([
      ['BTC', 'BTC-USDT'], ['USDT', null], ['ETH', 'ETH-USDT'], ['SOL', 'SOL-USDC']
    ])
  })

  it('OKX 合约元数据缺失：不猜面值/币种，数量留空并标 instrument-metadata-unavailable', () => {
    const source = sourceOf(okxExchangeDefinition, { kind: 'positions', accountScope: 'derivative' })
    const parsed = source.parse({
      code: '0',
      data: [{ instId: 'BTC-USDT-SWAP', pos: '-5', posSide: 'net', markPx: '60000', notionalUsd: '3000', upl: '-20' }]
    }, contextOf(okxExchangeDefinition, [], source))
    expect(parsed.positions?.[0]).toMatchObject({
      positionSide: 'short', quantity: null, quantityUnit: null, nativeQuantity: '5',
      nativeQuantityUnit: 'contract', baseAsset: null, contractSize: null, availability: 'unavailable'
    })
    expect(parsed.positions?.[0]?.missingReasons).toContain('instrument-metadata-unavailable')
    expect(parsed.missingReasons).toContain('instrument-metadata-unavailable')
  })

  it('响应形状非法：坏响应一律 unavailable/source-unreadable，合法空数组才是 ok 空', () => {
    const binanceSpot = sourceOf(binanceExchangeDefinition, { kind: 'balances', accountScope: 'spot' })
    expect(binanceSpot.parse({}, contextOf(binanceExchangeDefinition, BINANCE_INSTRUMENTS, binanceSpot)))
      .toMatchObject({ status: 'unavailable', missingReasons: ['source-unreadable'] })
    expect(binanceSpot.parse({ balances: 'bad' }, contextOf(binanceExchangeDefinition, BINANCE_INSTRUMENTS, binanceSpot)))
      .toMatchObject({ status: 'unavailable', missingReasons: ['source-unreadable'] })
    expect(binanceSpot.parse({ balances: [] }, contextOf(binanceExchangeDefinition, BINANCE_INSTRUMENTS, binanceSpot)))
      .toMatchObject({ status: 'ok', balances: [], missingReasons: [] })
    const binanceDerivative = sourceOf(binanceExchangeDefinition, { kind: 'positions', accountScope: 'derivative' })
    expect(binanceDerivative.parse({ positions: 'bad' }, contextOf(binanceExchangeDefinition, BINANCE_INSTRUMENTS, binanceDerivative)))
      .toMatchObject({ status: 'unavailable', missingReasons: ['source-unreadable'] })
    expect(binanceDerivative.parse({ totalMarginBalance: '100', positions: [] }, contextOf(binanceExchangeDefinition, BINANCE_INSTRUMENTS, binanceDerivative)))
      .toMatchObject({ status: 'ok', missingReasons: ['missing-field'] })

    const okxTrading = sourceOf(okxExchangeDefinition, { kind: 'balances', accountScope: 'spot', wallet: 'trading' })
    expect(okxTrading.parse({ code: '0', data: 'bad' }, contextOf(okxExchangeDefinition, OKX_INSTRUMENTS, okxTrading)))
      .toMatchObject({ status: 'unavailable', missingReasons: ['source-unreadable'] })
    expect(okxTrading.parse(null, contextOf(okxExchangeDefinition, OKX_INSTRUMENTS, okxTrading)))
      .toMatchObject({ status: 'unavailable', missingReasons: ['source-unreadable'] })
    expect(okxTrading.parse({ code: '0', data: [{}] }, contextOf(okxExchangeDefinition, OKX_INSTRUMENTS, okxTrading)))
      .toMatchObject({ status: 'unavailable', missingReasons: ['source-unreadable'] })
    const okxFunding = sourceOf(okxExchangeDefinition, { kind: 'balances', accountScope: 'spot', wallet: 'funding' })
    expect(okxFunding.parse({ code: '0', data: 'bad' }, contextOf(okxExchangeDefinition, OKX_INSTRUMENTS, okxFunding)))
      .toMatchObject({ status: 'unavailable', missingReasons: ['source-unreadable'] })
    expect(okxFunding.parse({ code: '0', data: [] }, contextOf(okxExchangeDefinition, OKX_INSTRUMENTS, okxFunding)))
      .toMatchObject({ status: 'ok', balances: [], missingReasons: [] })
    const okxPositions = sourceOf(okxExchangeDefinition, { kind: 'positions', accountScope: 'derivative' })
    expect(okxPositions.parse({ code: '0', data: 'bad' }, contextOf(okxExchangeDefinition, OKX_INSTRUMENTS, okxPositions)))
      .toMatchObject({ status: 'unavailable', missingReasons: ['source-unreadable'] })
    expect(okxPositions.parse({ code: '0', data: [] }, contextOf(okxExchangeDefinition, OKX_INSTRUMENTS, okxPositions)))
      .toMatchObject({ status: 'ok', positions: [], missingReasons: [] })
    const okxSummary = sourceOf(okxExchangeDefinition, { kind: 'summary', accountScope: 'derivative' })
    expect(okxSummary.parse({ code: '0', data: 'bad' }, contextOf(okxExchangeDefinition, OKX_INSTRUMENTS, okxSummary)))
      .toMatchObject({ status: 'unavailable', missingReasons: ['source-unreadable'] })
    expect(okxSummary.parse({ code: '0', data: [{ details: [{ ccy: 'BTC', eq: '1' }] }] }, contextOf(okxExchangeDefinition, OKX_INSTRUMENTS, okxSummary)))
      .toMatchObject({ status: 'ok', missingReasons: ['missing-field'] })
  })

  it('币安币本位持仓：进不支持市场样本（不折算、不猜、不算空），响应非法仍 source-unreadable', () => {
    const source = sourceOf(binanceExchangeDefinition, { kind: 'positions', accountScope: 'coin-m' })
    const parsed = source.parse([
      { symbol: 'BTCUSD_PERP', positionAmt: '2', positionSide: 'BOTH', markPrice: '60000', unrealizedProfit: '10' }
    ], contextOf(binanceExchangeDefinition, [], source))
    expect(parsed.status).toBe('ok')
    expect(parsed.missingReasons).toEqual([])
    expect(parsed.positions?.[0]).toMatchObject({
      nativeInstrumentId: 'BTCUSD_PERP', positionSide: 'long', quantity: null, quantityUnit: null,
      nativeQuantity: '2', nativeQuantityUnit: 'contract', availability: 'not-applicable',
      missingReasons: ['unsupported-market']
    })
    expect(source.parse({}, contextOf(binanceExchangeDefinition, [], source)))
      .toMatchObject({ status: 'unavailable', missingReasons: ['source-unreadable'] })
  })
})

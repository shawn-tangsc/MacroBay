import { describe, expect, it } from 'vitest'

import type { InstrumentMeta } from '../../contracts/exchangeDefinition'
import type { TradeParseContext } from '../../contracts/tradeParsing'
import { exchangeEndpointViolations } from '../../domain/exchangeCatalog'
import { binanceExchangeDefinition } from './binance'
import { okxExchangeDefinition } from './okx'

const BINANCE_INSTRUMENTS: readonly InstrumentMeta[] = [
  { exchangeId: 'binance', nativeInstrumentId: 'BTCUSDT', marketKind: 'spot', baseAsset: 'BTC', quoteAsset: 'USDT', settlementAsset: null, contractSize: null },
  { exchangeId: 'binance', nativeInstrumentId: 'ETHUSDT', marketKind: 'derivative', baseAsset: 'ETH', quoteAsset: 'USDT', settlementAsset: 'USDT', contractSize: null }
]
const OKX_INSTRUMENTS: readonly InstrumentMeta[] = [
  { exchangeId: 'okx', nativeInstrumentId: 'ETH-USDT', marketKind: 'spot', baseAsset: 'ETH', quoteAsset: 'USDT', settlementAsset: null, contractSize: null },
  { exchangeId: 'okx', nativeInstrumentId: 'ETH-USDT-SWAP', marketKind: 'derivative', baseAsset: 'ETH', quoteAsset: 'USDT', settlementAsset: 'USDT', contractSize: '0.1' }
]

function context(overrides: Partial<TradeParseContext>): TradeParseContext {
  return {
    connectionId: 'c1', exchangeId: 'binance', accountScope: 'derivative', marketKind: 'derivative',
    instruments: BINANCE_INSTRUMENTS, ...overrides
  }
}

describe('公开/私有端点与签名守卫（B3-2）', () => {
  it('instruments 必须显式 public；其他端点标 public 判违规；两所定义无违规', () => {
    const instrumentPublic = binanceExchangeDefinition.instrumentMetadata.endpoints.spot
    expect(instrumentPublic.access).toBe('public')
    expect(exchangeEndpointViolations(instrumentPublic)).toEqual([])
    expect(exchangeEndpointViolations({ ...instrumentPublic, access: undefined })
      .some((message) => message.includes('必须标 access: public'))).toBe(true)
    const fillPublic = { ...binanceExchangeDefinition.sync.endpoints.fills[0]!, access: 'public' as const }
    expect(exchangeEndpointViolations(fillPublic)
      .some((message) => message.includes('不得标 public'))).toBe(true)
    expect(exchangeEndpointViolations({ ...instrumentPublic, access: 'weird' as never })
      .some((message) => message.includes('access 不合法'))).toBe(true)
    for (const endpoint of [
      okxExchangeDefinition.instrumentMetadata.endpoints.spot,
      okxExchangeDefinition.instrumentMetadata.endpoints.derivative
    ]) expect(endpoint.access).toBe('public')
  })

  it('公开端点无凭据也能构造且无签名；私有成交端点带动态窗口与分页参数并签名', () => {
    const noCreds = binanceExchangeDefinition.buildRequest(
      binanceExchangeDefinition.instrumentMetadata.endpoints.derivative,
      { credentials: {}, nowMs: 1 }
    )
    expect(noCreds.url).toBe('https://fapi.binance.com/fapi/v1/exchangeInfo')
    expect(noCreds.headers).toEqual({})

    const spotFill = binanceExchangeDefinition.sync.endpoints.fills[0]!
    const request = binanceExchangeDefinition.buildRequest(spotFill, {
      credentials: { apiKey: 'key', apiSecret: 'secret' }, nowMs: 1_700_000_000_000,
      nativeInstrumentId: 'BTCUSDT', query: { startTime: '1000', endTime: '2000', limit: '1000' }
    })
    const url = new URL(request.url)
    expect(url.searchParams.get('symbol')).toBe('BTCUSDT')
    expect(url.searchParams.get('startTime')).toBe('1000')
    expect(url.searchParams.get('limit')).toBe('1000')
    expect(url.searchParams.get('signature')).not.toBeNull()

    const okxFill = okxExchangeDefinition.sync.endpoints.fills[0]!
    const okxRequest = okxExchangeDefinition.buildRequest(okxFill, {
      credentials: { apiKey: 'k', apiSecret: 's', passphrase: 'p' }, nowMs: 1_700_000_000_000,
      query: { begin: '1000', end: '2000', limit: '100' }
    })
    expect(okxRequest.url).toContain('begin=1000')
    expect(okxRequest.url).toContain('instType=SPOT')
    expect(okxRequest.headers['OK-ACCESS-SIGN']).toBeTruthy()
  })
})

describe('币安成交/收入/订单解析（B3-2）', () => {
  it('现货成交：买方、taker、USDT 手续费、quoteQty、instrumentId', () => {
    const drafts = binanceExchangeDefinition.tradeData.parseFills([{
      symbol: 'BTCUSDT', id: 1, orderId: 2, price: '50000', qty: '0.1', quoteQty: '5000',
      commission: '0.005', commissionAsset: 'USDT', time: 1_700_000_000_000, isBuyer: true, isMaker: false
    }], context({ accountScope: 'spot', marketKind: 'spot' }))
    expect(drafts).toEqual([{
      exchangeRecordId: '1', accountScope: 'spot', marketKind: 'spot', nativeInstrumentId: 'BTCUSDT',
      instrumentId: 'binance:BTCUSDT', quoteAsset: 'USDT', side: 'buy', positionSide: 'long',
      baseQuantity: '0.1', nativeQuantity: null, nativeQuantityUnit: null, contractSize: null,
      price: '50000', quoteQuantity: '5000', fee: '0.005', feeAsset: 'USDT',
      feeType: 'taker', realizedPnl: null, realizedPnlAsset: null,
      occurredAt: '2023-11-14T22:13:20.000Z',
      payload: {
        symbol: 'BTCUSDT', id: 1, orderId: 2, price: '50000', qty: '0.1', quoteQty: '5000',
        commission: '0.005', commissionAsset: 'USDT', time: 1_700_000_000_000, isBuyer: true, isMaker: false
      }
    }])
  })

  it('合约成交：卖出平多、maker、已实现盈亏/保证金资产分列', () => {
    const drafts = binanceExchangeDefinition.tradeData.parseFills([{
      symbol: 'ETHUSDT', id: 7, orderId: 8, side: 'SELL', price: '2000', qty: '1', realizedPnl: '10',
      marginAsset: 'USDT', commission: '0.5', commissionAsset: 'USDT', time: 1_700_000_001_000,
      positionSide: 'LONG', maker: true
    }], context({}))
    expect(drafts[0]).toMatchObject({
      exchangeRecordId: '7', side: 'sell', positionSide: 'long', baseQuantity: '1', price: '2000',
      fee: '0.5', feeAsset: 'USDT', feeType: 'maker', realizedPnl: '10', realizedPnlAsset: 'USDT',
      instrumentId: 'binance:ETHUSDT', quoteAsset: 'USDT'
    })
  })

  it('收入：FUNDING_FEE/REALIZED_PNL/COMMISSION/返佣/未映射分别映射，原始码保留', () => {
    const raw = [
      { symbol: 'ETHUSDT', incomeType: 'FUNDING_FEE', income: '-0.2', asset: 'USDT', time: 1_700_000_000_000, tranId: 9 },
      { symbol: 'ETHUSDT', incomeType: 'REALIZED_PNL', income: '12', asset: 'USDT', time: 1_700_000_001_000, tranId: 10 },
      { symbol: '', incomeType: 'COMMISSION', income: '1', asset: 'BNB', time: 1_700_000_002_000, tranId: 11 },
      { symbol: '', incomeType: 'REFERRAL_KICKBACK', income: '0.3', asset: 'USDT', time: 1_700_000_003_000, tranId: 12 },
      { symbol: '', incomeType: 'WELCOME_BONUS', income: '5', asset: 'USDT', time: 1_700_000_004_000, tranId: 13 }
    ]
    const drafts = binanceExchangeDefinition.tradeData.parseIncome(raw, context({}))
    expect(drafts.map((draft) => draft.entryType)).toEqual(['funding', 'realized-pnl', 'commission', 'rebate', 'other'])
    expect(drafts.map((draft) => draft.rawType)).toEqual([
      'FUNDING_FEE', 'REALIZED_PNL', 'COMMISSION', 'REFERRAL_KICKBACK', 'WELCOME_BONUS'
    ])
    expect(drafts[0]).toMatchObject({
      accountScope: 'derivative', marketKind: 'derivative', nativeInstrumentId: 'ETHUSDT',
      instrumentId: 'binance:ETHUSDT', amount: '-0.2', asset: 'USDT', positionSide: 'both'
    })
    expect(drafts[0]?.exchangeRecordId).toContain('9:FUNDING_FEE')
    expect(drafts[2]).toMatchObject({ nativeInstrumentId: null, instrumentId: null, amount: '1', asset: 'BNB' })
  })

  it('订单：状态映射与数量/价格；坏响应抛错（上层落 source-unreadable）', () => {
    const drafts = binanceExchangeDefinition.tradeData.parseOrders([{
      symbol: 'BTCUSDT', orderId: 3, side: 'BUY', type: 'LIMIT', status: 'PARTIALLY_FILLED',
      origQty: '1', executedQty: '0.4', price: '100', time: 1_700_000_000_000, updateTime: 1_700_000_005_000
    }], context({ accountScope: 'spot', marketKind: 'spot' }))
    expect(drafts[0]).toMatchObject({
      exchangeRecordId: '3', side: 'buy', orderType: 'LIMIT', status: 'partially-filled',
      baseQuantity: '1', filledQuantity: '0.4', price: '100', occurredAt: '2023-11-14T22:13:20.000Z',
      updatedAt: '2023-11-14T22:13:25.000Z'
    })
    expect(() => binanceExchangeDefinition.tradeData.parseFills({ bad: true }, context({}))).toThrow()
  })
})

describe('OKX 成交/收入/订单解析（B3-2）', () => {
  it('合约成交：张数×面值折基础资产、手续费取绝对值、方向 net/posSide 归一', () => {
    const drafts = okxExchangeDefinition.tradeData.parseFills({ code: '0', data: [{
      side: 'buy', fillSz: '2', fillPx: '2000', fee: '-0.1', ordId: 'o1', instType: 'SWAP',
      instId: 'ETH-USDT-SWAP', posSide: 'long', billId: 'b1', execType: 'T', tradeId: 't1',
      feeCcy: 'USDT', ts: '1700000000000'
    }] }, context({
      exchangeId: 'okx', accountScope: 'derivative', marketKind: 'derivative', instruments: OKX_INSTRUMENTS
    }))
    expect(drafts[0]).toMatchObject({
      exchangeRecordId: 'b1', accountScope: 'derivative', marketKind: 'derivative',
      nativeInstrumentId: 'ETH-USDT-SWAP', instrumentId: 'okx:ETH-USDT-SWAP', quoteAsset: 'USDT',
      side: 'buy', positionSide: 'long', baseQuantity: '0.2', price: '2000',
      fee: '0.1', feeAsset: 'USDT', feeType: 'taker', occurredAt: '2023-11-14T22:13:20.000Z'
    })
    // 面值缺失不猜：baseQuantity 为 null，不补 0
    const missingMeta = okxExchangeDefinition.tradeData.parseFills({ code: '0', data: [{
      side: 'sell', fillSz: '2', fillPx: '2000', instId: 'ETH-USDT-SWAP', billId: 'b2', ts: '1700000000000'
    }] }, context({
      exchangeId: 'okx', accountScope: 'derivative', marketKind: 'derivative', instruments: []
    }))
    expect(missingMeta[0]?.baseQuantity).toBeNull()
    expect(missingMeta[0]?.positionSide).toBe('both')
    // 现货 fillPnl 不作为已实现盈亏（现货不估值，避免误判 realized-pnl-divergence）
    const spotWithPnl = okxExchangeDefinition.tradeData.parseFills({ code: '0', data: [{
      side: 'sell', fillSz: '0.1', fillPx: '2100', fillPnl: '-5', instId: 'ETH-USDT',
      billId: 'b3', ts: '1700000000000'
    }] }, context({
      exchangeId: 'okx', accountScope: 'spot', marketKind: 'spot', instruments: OKX_INSTRUMENTS
    }))
    expect(spotWithPnl[0]?.realizedPnl).toBeNull()
    expect(spotWithPnl[0]?.positionSide).toBe('long')
  })

  it('收入账单：资金费（8/173、174）、交易已实现、自动换币返佣、未映射区分，保留原始码', () => {
    const raw = { code: '0', data: [
      { billId: 'b1', instType: 'SWAP', instId: 'ETH-USDT-SWAP', ccy: 'USDT', type: '8', subType: '173', amt: '-0.05', pnl: '0', fee: '0', ts: '1700000000000' },
      { billId: 'b2', instType: 'SWAP', instId: 'ETH-USDT-SWAP', ccy: 'USDT', type: '8', subType: '174', amt: '0.04', ts: '1700000001000' },
      { billId: 'b3', instType: 'SWAP', instId: 'ETH-USDT-SWAP', ccy: 'USDT', type: '2', subType: '1', pnl: '12', fee: '-0.1', amt: '11.9', ts: '1700000002000' },
      { billId: 'b4', instType: 'SPOT', instId: 'ETH-USDT', ccy: 'USDT', type: '4', subType: '0', amt: '0.2', ts: '1700000003000' },
      { billId: 'b5', ccy: 'USDT', type: '99', subType: '0', amt: '1', ts: '1700000004000' }
    ] }
    const drafts = okxExchangeDefinition.tradeData.parseIncome(raw, context({
      exchangeId: 'okx', accountScope: null, marketKind: null, instruments: OKX_INSTRUMENTS
    }))
    expect(drafts.map((draft) => draft.entryType)).toEqual(['funding', 'funding', 'realized-pnl', 'rebate', 'other'])
    expect(drafts.map((draft) => draft.rawType)).toEqual(['8:173', '8:174', '2:1', '4:0', '99:0'])
    expect(drafts[0]).toMatchObject({
      exchangeRecordId: 'b1', accountScope: 'derivative', marketKind: 'derivative',
      nativeInstrumentId: 'ETH-USDT-SWAP', instrumentId: 'okx:ETH-USDT-SWAP',
      amount: '-0.05', asset: 'USDT', positionSide: 'both'
    })
    expect(drafts[3]).toMatchObject({ accountScope: 'spot', marketKind: 'spot', instrumentId: 'okx:ETH-USDT' })
  })

  it('订单：state/数量按面值折算；坏响应抛错', () => {
    const drafts = okxExchangeDefinition.tradeData.parseOrders({ code: '0', data: [{
      instType: 'SWAP', instId: 'ETH-USDT-SWAP', ordId: 'o1', side: 'sell', ordType: 'limit',
      state: 'filled', sz: '2', accFillSz: '2', px: '2000', avgPx: '2001',
      cTime: '1700000000000', uTime: '1700000005000'
    }] }, context({
      exchangeId: 'okx', accountScope: 'derivative', marketKind: 'derivative', instruments: OKX_INSTRUMENTS
    }))
    expect(drafts[0]).toMatchObject({
      exchangeRecordId: 'o1', side: 'sell', orderType: 'limit', status: 'filled',
      baseQuantity: '0.2', filledQuantity: '0.2', price: '2000',
      occurredAt: '2023-11-14T22:13:20.000Z', updatedAt: '2023-11-14T22:13:25.000Z'
    })
    expect(() => okxExchangeDefinition.tradeData.parseIncome({ data: 'bad' }, context({ exchangeId: 'okx' }))).toThrow()
  })
})

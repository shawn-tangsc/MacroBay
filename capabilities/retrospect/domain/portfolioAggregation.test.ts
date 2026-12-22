import { describe, expect, it } from 'vitest'

import type {
  AccountSnapshot,
  AccountSnapshotAccount,
  DerivativePosition,
  PortfolioSlotInput
} from '../contracts/portfolioSnapshot'
import { aggregatePortfolio } from './portfolioAggregation'

const NOW = '2026-12-23T02:00:00.000Z'

function slotOf(input: Readonly<Partial<PortfolioSlotInput>> & Readonly<{ exchangeId: string }>): PortfolioSlotInput {
  const configured = input.configured ?? true
  const exchangeId = input.exchangeId
  return {
    connectionId: configured ? `${exchangeId}-primary` : null,
    displayName: exchangeId === 'okx'
      ? { 'zh-CN': 'OKX（欧易）', 'en-US': 'OKX' }
      : { 'zh-CN': '币安', 'en-US': 'Binance' },
    configured,
    enabled: configured ? input.enabled ?? true : false,
    status: 'ready',
    failureCode: null,
    effectivePolicy: 'balanced',
    lastErrorCode: null,
    ...input
  }
}

function snapshotOf(
  connectionId: string,
  exchangeId: string,
  accounts: readonly AccountSnapshotAccount[],
  overrides: Readonly<Partial<AccountSnapshot>> = {}
): AccountSnapshot {
  return {
    snapshotId: `s-${connectionId}`,
    connectionId,
    exchangeId,
    observedAt: NOW,
    fetchedAt: NOW,
    status: 'complete',
    accounts,
    missingReasons: [],
    ...overrides
  }
}

function balanceAccount(
  accountScope: string,
  balances: readonly NonNullable<AccountSnapshotAccount['balances']>[number][],
  wallet?: string
): AccountSnapshotAccount {
  return {
    accountScope,
    ...(wallet === undefined ? {} : { wallet }),
    kind: 'balances',
    status: 'ok',
    balances,
    missingReasons: []
  }
}

function positionAccount(positions: readonly DerivativePosition[], summary: AccountSnapshotAccount['summary'] = null): AccountSnapshotAccount {
  return {
    accountScope: 'derivative',
    kind: 'positions',
    status: 'ok',
    positions,
    summary,
    missingReasons: []
  }
}

function position(overrides: Readonly<Partial<DerivativePosition>> = {}): DerivativePosition {
  return {
    instrumentId: 'ETHUSDT',
    nativeInstrumentId: 'ETHUSDT',
    positionSide: 'long' as const,
    quantity: '1.5',
    quantityUnit: 'base' as const,
    nativeQuantity: '1.5',
    nativeQuantityUnit: 'base' as const,
    baseAsset: 'ETH',
    quoteAsset: 'USDT',
    settlementAsset: 'USDT',
    contractSize: '1',
    entryPrice: '3000',
    markPrice: '3100',
    liquidationPrice: '2500',
    notional: '4650',
    initialMargin: '310',
    unrealizedPnl: '150',
    leverage: '10',
    marginAsset: 'USDT',
    availability: 'available' as const,
    missingReasons: [],
    ...overrides
  }
}

function baseSnapshots(): readonly AccountSnapshot[] {
  return [
    snapshotOf('binance-primary', 'binance', [
      balanceAccount('spot', [
        { asset: 'BTC', nativeInstrumentId: 'BTCUSDT', free: '0.2', locked: '0.04542', total: '0.24542', valuation: null, valuationAvailability: 'unavailable' }
      ]),
      positionAccount([
        position({ nativeInstrumentId: 'ETHUSDT', notional: '1000' }),
        position({ positionSide: 'short', notional: '300' })
      ], { equity: '6284.73', equityAsset: 'USDT', unrealizedPnl: '58.87' })
    ]),
    snapshotOf('okx-primary', 'okx', [
      balanceAccount('spot', [
        { asset: 'BTC', nativeInstrumentId: 'BTC-USDT', free: '0.1432', locked: '0', total: '0.1432', valuation: null, valuationAvailability: 'unavailable' }
      ], 'trading'),
      balanceAccount('spot', [
        { asset: 'BTC', nativeInstrumentId: 'BTC-USDT', free: '0.04', locked: '0', total: '0.04', valuation: null, valuationAvailability: 'unavailable' }
      ], 'funding'),
      {
        accountScope: 'derivative',
        kind: 'summary',
        status: 'ok',
        summary: { equity: '3284.17', equityAsset: 'USDT', unrealizedPnl: '24.97' },
        missingReasons: []
      },
      positionAccount([
        position({
          instrumentId: 'ETH-USDT-SWAP', nativeInstrumentId: 'ETH-USDT-SWAP', quantity: '1.5', nativeQuantity: '15',
          nativeQuantityUnit: 'contract', contractSize: '0.1', notional: '500', entryPrice: '3000', markPrice: '3100',
          marginAsset: 'USDT'
        }),
        position({
          instrumentId: 'ETH-USDT-SWAP', nativeInstrumentId: 'ETH-USDT-SWAP', positionSide: 'short', quantity: '0.5',
          nativeQuantity: '5', nativeQuantityUnit: 'contract', contractSize: '0.1', notional: '200'
        })
      ])
    ])
  ]
}

describe('持仓聚合与同口径合计（B2-2）', () => {
  it('两所同币种现货数量与多/空合约名义分别合计；来源保留原生符号与钱包；合计带组成', () => {
    const result = aggregatePortfolio({
      slots: [slotOf({ exchangeId: 'binance' }), slotOf({ exchangeId: 'okx' })],
      snapshots: baseSnapshots(),
      now: NOW
    })
    expect(result.connections.map((view) => [view.exchangeId, view.availability, view.historical])).toEqual([
      ['binance', 'fresh', false],
      ['okx', 'fresh', false]
    ])
    expect(result.coinGroups.map((group) => group.asset)).toEqual(['BTC', 'ETH'])
    const btc = result.coinGroups[0]!
    expect(btc.spotSources.map((source) => [source.exchangeId, source.nativeInstrumentId, source.wallet ?? null, source.quantity]))
      .toEqual([
        ['binance', 'BTCUSDT', null, '0.24542'],
        ['okx', 'BTC-USDT', 'trading', '0.1432'],
        ['okx', 'BTC-USDT', 'funding', '0.04']
      ])
    expect(btc.spotTotal).toMatchObject({
      label: 'total', caliber: 'spot-quantity', unit: 'base-asset', total: '0.42862', availability: 'complete',
      missingReasons: [], excludedSources: []
    })
    expect(btc.spotTotal?.components.map((component) => [component.exchangeId, component.wallet ?? null, component.value]))
      .toEqual([
        ['binance', null, '0.24542'],
        ['okx', 'trading', '0.1432'],
        ['okx', 'funding', '0.04']
      ])
    const eth = result.coinGroups[1]!
    expect(eth.longSources.map((source) => [source.exchangeId, source.nativeInstrumentId, source.quantity, source.nativeQuantity]))
      .toEqual([
        ['binance', 'ETHUSDT', '1.5', '1.5'],
        ['okx', 'ETH-USDT-SWAP', '1.5', '15']
      ])
    expect(eth.longNotionalTotal).toMatchObject({
      caliber: 'derivative-notional', unit: 'USDT', total: '1500', availability: 'complete'
    })
    expect(eth.shortNotionalTotal).toMatchObject({ total: '500', availability: 'complete' })
    expect(eth.shortNotionalTotal?.components).toHaveLength(2)
    expect(result.unmapped).toEqual([])
  })

  it('未配置连接不进合计（excludedSources 说明）；健康但为空不计缺失，合计仍完整', () => {
    const binanceOnly = aggregatePortfolio({
      slots: [slotOf({ exchangeId: 'binance' }), slotOf({ exchangeId: 'okx', configured: false })],
      snapshots: baseSnapshots(),
      now: NOW
    })
    expect(binanceOnly.connections.map((view) => view.exchangeId)).toEqual(['binance'])
    expect(binanceOnly.coinGroups[0]?.spotTotal).toMatchObject({
      total: '0.24542', availability: 'complete', excludedSources: [{ exchangeId: 'okx', connectionId: null, reason: 'not-configured' }]
    })
    const emptyOkx = aggregatePortfolio({
      slots: [slotOf({ exchangeId: 'binance' }), slotOf({ exchangeId: 'okx' })],
      snapshots: [
        snapshotOf('binance-primary', 'binance', [
          balanceAccount('spot', [
            { asset: 'BTC', nativeInstrumentId: 'BTCUSDT', free: '0.2', locked: '0', total: '0.2', valuation: null, valuationAvailability: 'unavailable' }
          ])
        ]),
        snapshotOf('okx-primary', 'okx', [
          balanceAccount('spot', [], 'trading'),
          balanceAccount('spot', [], 'funding')
        ])
      ],
      now: NOW
    })
    expect(emptyOkx.coinGroups[0]?.spotTotal).toMatchObject({ total: '0.2', availability: 'complete' })
    const emptyComponents = emptyOkx.coinGroups[0]?.spotTotal?.components ?? []
    expect(emptyComponents).toHaveLength(2)
    expect(emptyComponents.find((component) => component.exchangeId === 'okx')).toMatchObject({
      availability: 'missing', value: null
    })
    expect(emptyOkx.coinGroups[0]?.spotTotal?.missingReasons).toEqual([])
  })

  it('停用/已清除的历史数据标 historical 但不进合计；只有历史来源时不出合计行', () => {
    const result = aggregatePortfolio({
      slots: [
        slotOf({ exchangeId: 'binance' }),
        slotOf({ exchangeId: 'okx', configured: false, connectionId: 'okx-primary' })
      ],
      snapshots: [
        snapshotOf('binance-primary', 'binance', [
          balanceAccount('spot', [], 'trading')
        ]),
        snapshotOf('okx-primary', 'okx', [
          balanceAccount('spot', [
            { asset: 'BTC', nativeInstrumentId: 'BTC-USDT', free: '0.5', locked: '0', total: '0.5', valuation: null, valuationAvailability: 'unavailable' }
          ], 'trading')
        ])
      ],
      now: NOW
    })
    expect(result.connections.map((view) => [view.exchangeId, view.historical, view.availability])).toEqual([
      ['binance', false, 'fresh'],
      ['okx', true, 'stale']
    ])
    expect(result.coinGroups[0]?.spotTotal).toBeNull()
  })

  it('已配置未停用但失败/缺失：有可用组成标 partial 并带原因；无可用组成标 unavailable', () => {
    const result = aggregatePortfolio({
      slots: [
        slotOf({ exchangeId: 'binance' }),
        slotOf({ exchangeId: 'okx', status: 'failed', failureCode: 'permission-insufficient', lastErrorCode: 'permission-insufficient' })
      ],
      snapshots: [
        snapshotOf('binance-primary', 'binance', [
          balanceAccount('spot', [
            { asset: 'BTC', nativeInstrumentId: 'BTCUSDT', free: '0.2', locked: '0', total: '0.2', valuation: null, valuationAvailability: 'unavailable' }
          ])
        ])
      ],
      now: NOW
    })
    expect(result.connections[1]).toMatchObject({ availability: 'unavailable', missingReasons: ['permission-insufficient'] })
    expect(result.coinGroups[0]?.spotTotal).toMatchObject({
      total: '0.2', availability: 'partial', missingReasons: ['permission-insufficient']
    })
    const onlyFailed = aggregatePortfolio({
      slots: [
        slotOf({ exchangeId: 'binance', configured: false, connectionId: 'binance-primary' }),
        slotOf({ exchangeId: 'okx', status: 'failed', failureCode: 'network-error', lastErrorCode: 'network-error' })
      ],
      snapshots: [
        snapshotOf('binance-primary', 'binance', [
          balanceAccount('spot', [
            { asset: 'BTC', nativeInstrumentId: 'BTCUSDT', free: '0.5', locked: '0', total: '0.5', valuation: null, valuationAvailability: 'unavailable' }
          ])
        ]),
        snapshotOf('okx-primary', 'okx', [
          { accountScope: 'spot', wallet: 'trading', kind: 'balances', status: 'unavailable', missingReasons: ['network-error'] },
          { accountScope: 'spot', wallet: 'funding', kind: 'balances', status: 'unavailable', missingReasons: ['network-error'] }
        ], { status: 'unavailable', missingReasons: ['network-error'] })
      ],
      now: NOW
    })
    expect(onlyFailed.coinGroups[0]?.spotTotal).toMatchObject({ total: null, availability: 'unavailable' })
    expect(onlyFailed.coinGroups[0]?.spotTotal?.missingReasons).toContain('network-error')
  })

  it('过期快照标 stale 并让合计 partial；缺字段不补 0 不参与求和', () => {
    const stale = aggregatePortfolio({
      slots: [slotOf({ exchangeId: 'binance' }), slotOf({ exchangeId: 'okx' })],
      snapshots: baseSnapshots().map((snapshot) => ({ ...snapshot, observedAt: '2026-12-23T01:00:00.000Z' })),
      now: NOW
    })
    expect(stale.connections.every((view) => view.availability === 'stale')).toBe(true)
    expect(stale.coinGroups[0]?.spotTotal).toMatchObject({ availability: 'partial', total: '0.42862' })
    expect(stale.coinGroups[0]?.spotTotal?.missingReasons).toContain('stale-snapshot')

    const missingField = aggregatePortfolio({
      slots: [slotOf({ exchangeId: 'binance' }), slotOf({ exchangeId: 'okx' })],
      snapshots: [
        snapshotOf('binance-primary', 'binance', [
          balanceAccount('spot', [
            { asset: 'BTC', nativeInstrumentId: 'BTCUSDT', free: '0.2', locked: '0', total: '0.2', valuation: null, valuationAvailability: 'unavailable' }
          ])
        ]),
        snapshotOf('okx-primary', 'okx', [
          balanceAccount('spot', [
            { asset: 'BTC', nativeInstrumentId: 'BTC-USDT', free: '0.1', locked: '0', total: null, valuation: null, valuationAvailability: 'unavailable' }
          ], 'trading'),
          balanceAccount('spot', [], 'funding')
        ])
      ],
      now: NOW
    })
    const total = missingField.coinGroups[0]?.spotTotal
    expect(total).toMatchObject({ availability: 'partial', total: '0.2' })
    expect(total?.missingReasons).toContain('missing-field')
    expect(total?.components.find((component) => component.exchangeId === 'okx')?.value).toBeNull()
  })

  it('OKX 任一钱包读不到：该所不进现货合计、标 wallet-unavailable；合约合计不受影响', () => {
    const result = aggregatePortfolio({
      slots: [slotOf({ exchangeId: 'binance' }), slotOf({ exchangeId: 'okx' })],
      snapshots: [
        snapshotOf('binance-primary', 'binance', [
          balanceAccount('spot', [
            { asset: 'BTC', nativeInstrumentId: 'BTCUSDT', free: '0.2', locked: '0', total: '0.2', valuation: null, valuationAvailability: 'unavailable' }
          ]),
          positionAccount([position({ notional: '1000' })])
        ]),
        snapshotOf('okx-primary', 'okx', [
          balanceAccount('spot', [
            { asset: 'BTC', nativeInstrumentId: 'BTC-USDT', free: '0.1', locked: '0', total: '0.1', valuation: null, valuationAvailability: 'unavailable' }
          ], 'trading'),
          { accountScope: 'spot', wallet: 'funding', kind: 'balances', status: 'unavailable', missingReasons: ['wallet-unavailable'] },
          positionAccount([position({ nativeInstrumentId: 'ETH-USDT-SWAP', notional: '500' })])
        ], { status: 'partial', missingReasons: ['wallet-unavailable'] })
      ],
      now: NOW
    })
    const btc = result.coinGroups[0]!
    expect(btc.spotTotal).toMatchObject({ availability: 'partial', total: '0.2' })
    expect(btc.spotTotal?.missingReasons).toContain('wallet-unavailable')
    expect(btc.spotTotal?.components.every((component) => component.exchangeId === 'binance')).toBe(true)
    const eth = result.coinGroups[1]!
    expect(eth.longNotionalTotal).toMatchObject({ availability: 'complete', total: '1500' })
  })

  it('元数据缺失的合约进 unmapped，不进币种分组与合计', () => {
    const result = aggregatePortfolio({
      slots: [slotOf({ exchangeId: 'okx' })],
      snapshots: [
        snapshotOf('okx-primary', 'okx', [
          positionAccount([position({
            instrumentId: null, nativeInstrumentId: 'BTC-USDT-SWAP', positionSide: 'short', quantity: null, quantityUnit: null,
            nativeQuantity: '5', nativeQuantityUnit: 'contract', baseAsset: null, contractSize: null, notional: null,
            availability: 'unavailable', missingReasons: ['instrument-metadata-unavailable']
          })])
        ], { status: 'partial', missingReasons: ['instrument-metadata-unavailable'] })
      ],
      now: NOW
    })
    expect(result.coinGroups).toEqual([])
    expect(result.unmapped).toHaveLength(1)
    expect(result.unmapped[0]).toMatchObject({
      exchangeId: 'okx', nativeInstrumentId: 'BTC-USDT-SWAP', side: 'short',
      nativeQuantity: '5', missingReasons: ['instrument-metadata-unavailable']
    })
  })

  it('币安同时有 USD-M ETH 与币本位 BTCUSD_PERP：ETH 合计不含 coin-m 空组成，不支持市场进独立桶，合计仍 complete', () => {
    const result = aggregatePortfolio({
      slots: [slotOf({ exchangeId: 'binance' })],
      snapshots: [snapshotOf('binance-primary', 'binance', [
        positionAccount([
          position({ nativeInstrumentId: 'ETHUSDT', baseAsset: 'ETH', settlementAsset: 'USDT', notional: '4650' })
        ]),
        {
          accountScope: 'coin-m',
          kind: 'positions',
          status: 'ok',
          positions: [position({
            instrumentId: null, nativeInstrumentId: 'BTCUSD_PERP', positionSide: 'long', quantity: null, quantityUnit: null,
            nativeQuantity: '2', nativeQuantityUnit: 'contract', baseAsset: null, quoteAsset: null, settlementAsset: null,
            contractSize: null, notional: null, availability: 'not-applicable', missingReasons: ['unsupported-market']
          })],
          missingReasons: []
        }
      ])],
      now: NOW
    })
    const eth = result.coinGroups.find((group) => group.asset === 'ETH')!
    expect(eth.longNotionalTotal).toMatchObject({ availability: 'complete', total: '4650' })
    expect(eth.longNotionalTotal?.components).toHaveLength(1)
    expect(eth.longNotionalTotal?.components[0]).toMatchObject({ accountScope: 'derivative', value: '4650' })
    expect(eth.longNotionalTotal?.components.some((component) => component.accountScope === 'coin-m')).toBe(false)
    expect(result.unsupported.map((item) => [item.nativeInstrumentId, item.nativeQuantity])).toEqual([['BTCUSD_PERP', '2']])
    expect(result.unmapped).toEqual([])
  })

  it('待接入进 excludedSources；不支持市场单列不进分组/合计/不算空；不同结算单位不混加', () => {
    const pending = aggregatePortfolio({
      slots: [slotOf({ exchangeId: 'binance' })],
      snapshots: [snapshotOf('binance-primary', 'binance', [
        balanceAccount('spot', [
          { asset: 'BTC', nativeInstrumentId: 'BTCUSDT', free: '0.2', locked: '0', total: '0.2', valuation: null, valuationAvailability: 'unavailable' }
        ]),
        positionAccount([position({ nativeInstrumentId: 'ETHUSDT', settlementAsset: 'USDT', notional: '1000' })])
      ])],
      now: NOW,
      pendingExchanges: [{ exchangeId: 'bybit' }, { exchangeId: 'bitget' }]
    })
    expect(pending.coinGroups.find((group) => group.asset === 'BTC')?.spotTotal?.excludedSources).toEqual(expect.arrayContaining([
      { exchangeId: 'bybit', connectionId: null, reason: 'pending' },
      { exchangeId: 'bitget', connectionId: null, reason: 'pending' }
    ]))
    expect(pending.coinGroups.find((group) => group.asset === 'ETH')?.longNotionalTotal?.excludedSources).toEqual(expect.arrayContaining([
      { exchangeId: 'bybit', connectionId: null, reason: 'pending' }
    ]))

    const unsupported = aggregatePortfolio({
      slots: [slotOf({ exchangeId: 'binance' })],
      snapshots: [snapshotOf('binance-primary', 'binance', [
        positionAccount([position({
          instrumentId: null, nativeInstrumentId: 'BTCUSD_PERP', positionSide: 'long', quantity: null, quantityUnit: null,
          nativeQuantity: '2', nativeQuantityUnit: 'contract', baseAsset: null, quoteAsset: null, settlementAsset: null,
          contractSize: null, notional: null, availability: 'not-applicable', missingReasons: ['unsupported-market']
        })])
      ])],
      now: NOW
    })
    expect(unsupported.coinGroups).toEqual([])
    expect(unsupported.unmapped).toEqual([])
    expect(unsupported.unsupported).toHaveLength(1)
    expect(unsupported.unsupported[0]).toMatchObject({
      nativeInstrumentId: 'BTCUSD_PERP', side: 'long', nativeQuantity: '2', missingReasons: ['unsupported-market']
    })

    const mixedUnits = aggregatePortfolio({
      slots: [slotOf({ exchangeId: 'binance' }), slotOf({ exchangeId: 'okx' })],
      snapshots: [
        snapshotOf('binance-primary', 'binance', [
          positionAccount([position({ nativeInstrumentId: 'ETHUSDT', settlementAsset: 'USDT', notional: '1000' })])
        ]),
        snapshotOf('okx-primary', 'okx', [
          positionAccount([position({ nativeInstrumentId: 'ETH-USDT-SWAP', settlementAsset: 'USDC', notional: '500' })])
        ])
      ],
      now: NOW
    })
    const ethLong = mixedUnits.coinGroups.find((group) => group.asset === 'ETH')?.longNotionalTotal
    expect(ethLong).toMatchObject({ total: null, availability: 'unavailable' })
    expect(ethLong?.missingReasons).toContain('mixed-settlement-unit')
    expect(ethLong?.components.map((component) => component.value)).toEqual(['1000', '500'])
  })
})

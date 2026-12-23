import { describe, expect, it } from 'vitest'

import type {
  PortfolioConnectionView, PortfolioSlotInput
} from '../contracts/portfolioSnapshot'
import { buildPortfolioOverview } from './portfolioOverview'

const display = { 'zh-CN': '甲', 'en-US': 'A' }

function slot(overrides: Partial<PortfolioSlotInput> = {}): PortfolioSlotInput {
  return {
    connectionId: 'binance-primary', exchangeId: 'binance', displayName: display,
    configured: true, enabled: true, status: 'ready', failureCode: null,
    effectivePolicy: 'balanced', lastErrorCode: null, ...overrides
  }
}

function view(overrides: Partial<PortfolioConnectionView> = {}): PortfolioConnectionView {
  return {
    connectionId: 'binance-primary', exchangeId: 'binance', displayName: display,
    observedAt: '2026-12-23T00:00:00.000Z', fetchedAt: '2026-12-23T00:00:00.000Z',
    freshness: 'fresh', availability: 'fresh', snapshotStatus: 'complete', accounts: [],
    missingReasons: [], lastErrorCode: null, historical: false, ...overrides
  }
}

function summaryAccount(
  kind: 'summary' | 'positions', equity: string | null, unrealizedPnl: string | null,
  equityAsset: string | null = 'USDT'
): PortfolioConnectionView['accounts'][number] {
  return {
    accountScope: 'derivative', kind, status: 'ok', missingReasons: [],
    summary: { equity, equityAsset, unrealizedPnl }
  }
}

describe('驾驶舱跨所总览（N50）', () => {
  it('两所启用连接：两个合计各带组成并求和；现货只给币种/行数覆盖；待接入/停用进未计入', () => {
    const overview = buildPortfolioOverview({
      slots: [
        slot(),
        slot({
          connectionId: 'okx-primary', exchangeId: 'okx', status: 'ready'
        }),
        slot({
          connectionId: 'bybit-primary', exchangeId: 'bybit', configured: false, enabled: false,
          status: 'not-configured'
        }),
        slot({
          connectionId: 'okx-old', exchangeId: 'okx', enabled: false, status: 'disabled'
        })
      ],
      connections: [
        view({
          accounts: [
            { accountScope: 'spot', kind: 'balances', status: 'ok', missingReasons: [], balances: [
              { asset: 'BTC', nativeInstrumentId: 'BTCUSDT', free: '0.2', locked: '0', total: '0.2', valuation: null, valuationAvailability: 'unavailable' },
              { asset: 'USDT', nativeInstrumentId: null, free: '10', locked: '0', total: '10', valuation: null, valuationAvailability: 'unavailable' },
              { asset: 'ZERO', nativeInstrumentId: null, free: '0', locked: '0', total: '0', valuation: null, valuationAvailability: 'unavailable' }
            ] },
            summaryAccount('positions', '6284.73', '58.87')
          ]
        }),
        view({
          connectionId: 'okx-primary', exchangeId: 'okx', accounts: [
            { accountScope: 'spot', kind: 'balances', wallet: 'trading', status: 'ok', missingReasons: [], balances: [
              { asset: 'BTC', nativeInstrumentId: 'BTC-USDT', free: '0.1', locked: '0', total: '0.1', valuation: null, valuationAvailability: 'unavailable' }
            ] },
            { accountScope: 'spot', kind: 'balances', wallet: 'funding', status: 'ok', missingReasons: [], balances: [] },
            summaryAccount('summary', '3284.17', '24.97')
          ]
        })
      ],
      pendingExchanges: [{ exchangeId: 'bybit' }]
    })
    expect(overview.derivativeEquity).toMatchObject({
      label: 'total', caliber: 'derivative-equity', unit: 'USDT', total: '9568.9', availability: 'complete', missingReasons: []
    })
    expect(overview.derivativeEquity.components.map((item) => [item.exchangeId, item.connectionId, item.value, item.unit, item.availability]))
      .toEqual([['binance', 'binance-primary', '6284.73', 'USDT', 'available'], ['okx', 'okx-primary', '3284.17', 'USDT', 'available']])
    expect(overview.derivativeUnrealizedPnl.total).toBe('83.84')
    expect(overview.spotCoverage).toEqual({ coinCount: 2, rowCount: 3, availability: 'complete', missingReasons: [] })
    expect(overview.excludedSources).toEqual([
      { exchangeId: 'bybit', connectionId: 'bybit-primary', reason: 'not-configured' },
      { exchangeId: 'okx', connectionId: 'okx-old', reason: 'disabled' },
      { exchangeId: 'bybit', connectionId: null, reason: 'pending' }
    ])
  })

  it('一个启用连接缺快照：可用组成仍求和但强制 partial，不静默少算；全缺时 total:null/unavailable', () => {
    const one = buildPortfolioOverview({
      slots: [slot(), slot({ connectionId: 'okx-primary', exchangeId: 'okx' })],
      connections: [
        view({ accounts: [summaryAccount('positions', '100', '5')] }),
        view({
          connectionId: 'okx-primary', exchangeId: 'okx', observedAt: null, fetchedAt: null,
          freshness: 'unknown', availability: 'never-synced', snapshotStatus: null,
          accounts: [], missingReasons: ['not-yet-synced']
        })
      ]
    })
    expect(one.derivativeEquity).toMatchObject({
      total: '100', availability: 'partial', missingReasons: ['not-yet-synced']
    })
    expect(one.derivativeEquity.components[1]).toMatchObject({
      connectionId: 'okx-primary', value: null, unit: null, availability: 'unavailable',
      freshness: 'unknown', missingReasons: ['not-yet-synced']
    })
    expect(one.derivativeUnrealizedPnl).toMatchObject({ total: '5', availability: 'partial' })

    const none = buildPortfolioOverview({
      slots: [slot(), slot({ connectionId: 'okx-primary', exchangeId: 'okx' })],
      connections: [
        view({ snapshotStatus: null, availability: 'unavailable', accounts: [], missingReasons: ['network-error'], observedAt: null }),
        view({ connectionId: 'okx-primary', exchangeId: 'okx', snapshotStatus: null, availability: 'unavailable', accounts: [], missingReasons: ['network-error'], observedAt: null })
      ]
    })
    expect(none.derivativeEquity).toMatchObject({
      total: null, availability: 'unavailable', missingReasons: ['network-error']
    })
    expect(none.derivativeEquity.components.every((item) => item.value === null && item.availability === 'unavailable')).toBe(true)
  })

  it('非 USDT 单位不换算不相加、保持自身组成；权益与未实现各自独立判定', () => {
    const overview = buildPortfolioOverview({
      slots: [slot(), slot({ connectionId: 'okx-primary', exchangeId: 'okx' })],
      connections: [
        view({ accounts: [summaryAccount('positions', '100', null, 'BUSD')] }),
        view({ connectionId: 'okx-primary', exchangeId: 'okx', accounts: [summaryAccount('summary', '50', '7')] })
      ]
    })
    expect(overview.derivativeEquity).toMatchObject({
      total: '50', availability: 'partial', missingReasons: ['mixed-settlement-unit']
    })
    expect(overview.derivativeEquity.components[0]).toMatchObject({
      value: '100', unit: 'BUSD', availability: 'available', missingReasons: ['mixed-settlement-unit']
    })
    // 未实现盈亏里 BUSD 那条是 null（missing-field），USDT 那条可用 → partial；权益的 BUSD 不拖累
    expect(overview.derivativeUnrealizedPnl).toMatchObject({
      total: '7', availability: 'partial', missingReasons: ['missing-field']
    })
    expect(overview.derivativeEquity.components[0]?.missingReasons).not.toContain('missing-field')
  })

  it('过期/最近一次失败：保留旧值但标 partial 并列原因；字段 null 写 unavailable + missing-field', () => {
    const overview = buildPortfolioOverview({
      slots: [slot()],
      connections: [view({
        freshness: 'stale', lastErrorCode: 'exchange-unavailable',
        accounts: [summaryAccount('positions', '100', null)]
      })]
    })
    expect(overview.derivativeEquity).toMatchObject({
      total: '100', availability: 'partial', missingReasons: ['stale-snapshot', 'exchange-unavailable']
    })
    expect(overview.derivativeEquity.components[0]).toMatchObject({
      value: '100', availability: 'available', freshness: 'stale',
      missingReasons: ['stale-snapshot', 'exchange-unavailable']
    })
    expect(overview.derivativeUnrealizedPnl).toMatchObject({
      total: null, availability: 'unavailable',
      missingReasons: ['stale-snapshot', 'exchange-unavailable', 'missing-field']
    })
    expect(overview.derivativeUnrealizedPnl.components[0]).toMatchObject({
      value: null, availability: 'unavailable'
    })
  })

  it('现货覆盖：一个钱包读不到→partial 且仍给已可读币种/行数；全部不可读→null 不写 0；停用/待接入不计入也不使覆盖 partial', () => {
    const partial = buildPortfolioOverview({
      slots: [slot(), slot({ connectionId: 'okx-primary', exchangeId: 'okx' })],
      connections: [
        view({ accounts: [
          { accountScope: 'spot', kind: 'balances', status: 'ok', missingReasons: [], balances: [
            { asset: 'BTC', nativeInstrumentId: 'BTCUSDT', free: '0.2', locked: '0', total: '0.2', valuation: null, valuationAvailability: 'unavailable' }
          ] },
          summaryAccount('positions', '100', '1')
        ] }),
        view({ connectionId: 'okx-primary', exchangeId: 'okx', accounts: [
          { accountScope: 'spot', kind: 'balances', wallet: 'trading', status: 'unavailable', missingReasons: ['wallet-unavailable'], balances: [] },
          { accountScope: 'spot', kind: 'balances', wallet: 'funding', status: 'ok', missingReasons: [], balances: [
            { asset: 'ETH', nativeInstrumentId: 'ETH-USDT', free: '1', locked: '0', total: '1', valuation: null, valuationAvailability: 'unavailable' }
          ] },
          summaryAccount('summary', '200', '2')
        ] })
      ]
    })
    expect(partial.spotCoverage).toEqual({
      coinCount: 2, rowCount: 2, availability: 'partial', missingReasons: ['wallet-unavailable']
    })
    expect(partial.derivativeEquity.availability).toBe('complete')

    const unavailable = buildPortfolioOverview({
      slots: [slot()],
      connections: [view({ accounts: [
        { accountScope: 'spot', kind: 'balances', status: 'unavailable', missingReasons: ['wallet-unavailable'], balances: [] },
        summaryAccount('positions', '100', '1')
      ] })]
    })
    expect(unavailable.spotCoverage).toEqual({
      coinCount: null, rowCount: null, availability: 'unavailable', missingReasons: ['wallet-unavailable']
    })

    const excludedOnly = buildPortfolioOverview({
      slots: [slot({ connectionId: null, exchangeId: 'binance', configured: false, enabled: false, status: 'not-configured' })],
      connections: [],
      pendingExchanges: [{ exchangeId: 'bybit' }]
    })
    expect(excludedOnly.derivativeEquity).toMatchObject({ total: null, availability: 'unavailable', components: [], missingReasons: [] })
    expect(excludedOnly.spotCoverage).toEqual({ coinCount: null, rowCount: null, availability: 'unavailable', missingReasons: [] })
    expect(excludedOnly.excludedSources.map((item) => [item.exchangeId, item.reason]))
      .toEqual([['binance', 'not-configured'], ['bybit', 'pending']])
  })
})

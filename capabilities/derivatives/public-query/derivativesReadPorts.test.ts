import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  configureDerivativesReadPorts,
  createDerivativesReadPorts,
  derivativesReadPorts,
  derivativesReadPortsConfigured,
  derivativesQueryReadServices
} from './derivativesReadPorts'
import { PERP_MARK_PRICE_BASES } from '../contracts/perpMarkPrice'
import type { CockpitReadings } from '../cockpit/readCockpitReadings'
import type { CockpitExtrasPayload } from '../cockpit/cockpitExtrasRead'

const AS_OF = '2026-12-21T00:00:00.000Z'

function readingsFixture(asset: 'btc' | 'eth'): CockpitReadings {
  const empty = { state: 'empty' as const, asOf: AS_OF, stale: false }
  return {
    asset, asOf: AS_OF,
    ratios: empty, maxPain: empty, whale: empty, basis: empty, volatility: empty,
    sentiment: empty, risk: empty, openInterest: empty,
    liquidation: { state: 'ready', value: { coverageHours: 24, longUsd24h: 10_000_000, shortUsd24h: 6_000_000 }, asOf: '2026-12-21T00:00:00.000Z', stale: false },
    netPosition: { state: 'ready', value: [{ bucketMs: Date.parse('2026-12-20T23:00:00.000Z'), netLongBase: 1200, netShortBase: 900 }], asOf: '2026-12-20T23:00:00.000Z', stale: false },
    fundingArbitrage: { state: 'ready', value: { spreadPp: 0.012, venues: 4, binanceRatePercent8h: 0.01 }, asOf: AS_OF, stale: false }
  }
}

const extrasFixture: CockpitExtrasPayload = {
  asset: 'btc',
  asOf: AS_OF,
  liquidationBars: {
    state: 'available',
    value: [
      { bucketAt: '2026-12-20T23:00:00.000Z', longUsd: 120_000, shortUsd: 80_000 },
      { bucketAt: '2026-12-21T00:00:00.000Z', longUsd: 60_000, shortUsd: 20_000 }
    ],
    asOf: AS_OF,
    stale: false
  },
  liquidationOrders: { state: 'empty', asOf: AS_OF },
  whale: {
    scope: 'hyperliquid-only',
    bands: { state: 'empty', asOf: AS_OF },
    top: { state: 'empty', asOf: AS_OF }
  }
}

afterEach(() => configureDerivativesReadPorts(undefined))

describe('derivativesReadPorts（manifest readPorts 导出对象）', () => {
  it('未配置时四个方法回显式 unavailable，不伪造空读数', async () => {
    expect(derivativesReadPortsConfigured()).toBe(false)
    await expect(derivativesReadPorts.funding.queryFundingRateHistory({ asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'funding-rate-history-query-unavailable'
    })
    await expect(derivativesReadPorts.funding.queryOpenInterestHistory({ asOf: AS_OF, window: '24h' })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'open-interest-history-query-unavailable'
    })
    expect(derivativesReadPorts.funding.hasFuturesCrowding?.()).toBe(false)
    await expect(derivativesReadPorts.funding.queryFuturesCrowdingSnapshot?.({ asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable'
    })
    await expect(derivativesReadPorts.readPerpMarkPrice({ priceBasis: PERP_MARK_PRICE_BASES.btc }))
      .resolves.toEqual({ ok: false, reason: 'not-wired' })
    await expect(derivativesReadPorts.readPerpMarkPriceAt({
      priceBasis: PERP_MARK_PRICE_BASES.btc, at: AS_OF
    })).resolves.toEqual({ ok: false, reason: 'not-wired' })
  })

  it('绑定 stores 后经包内查询实现读库；unavailable 状态由查询实现给出', async () => {
    const readFunding = vi.fn(async () => ({ state: 'empty' as const }))
    const readPositioning = vi.fn(async () => ({ state: 'empty' as const }))
    configureDerivativesReadPorts({
      fundingRateHistoryStore: { read: readFunding },
      perpetualPositioningStore: { read: readPositioning },
      hasFuturesCrowding: () => true,
      queryFuturesCrowdingSnapshot: async () => ({ state: 'empty' })
    })
    expect(derivativesReadPortsConfigured()).toBe(true)
    await expect(derivativesReadPorts.funding.queryFundingRateHistory({ asOf: AS_OF })).resolves.toEqual({
      state: 'empty',
      asOf: AS_OF
    })
    await expect(derivativesReadPorts.funding.queryOpenInterestHistory({ asOf: AS_OF, window: '24h' })).resolves.toEqual({
      state: 'empty',
      asOf: AS_OF,
      window: '24h'
    })
    expect(readFunding).toHaveBeenCalledTimes(1)
    expect(readPositioning).toHaveBeenCalledTimes(1)
    expect(derivativesReadPorts.funding.hasFuturesCrowding?.()).toBe(true)
    await expect(derivativesReadPorts.funding.queryFuturesCrowdingSnapshot?.({ asOf: AS_OF })).resolves.toEqual({
      state: 'empty'
    })
  })

  it('只绑定部分读口时，未绑定的那一项仍回 unavailable（不借用别的读数）', async () => {
    configureDerivativesReadPorts({
      perpetualPositioningStore: { read: vi.fn(async () => ({ state: 'empty' as const })) }
    })
    await expect(derivativesReadPorts.funding.queryFundingRateHistory({ asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'funding-rate-history-query-unavailable'
    })
    await expect(derivativesReadPorts.funding.queryFuturesCrowdingSnapshot?.({ asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable'
    })
    expect(derivativesReadPorts.funding.hasFuturesCrowding?.()).toBe(false)
  })

  it('createDerivativesReadPorts 返回冻结的嵌套 funding 对象', () => {
    const port = createDerivativesReadPorts()
    expect(Object.isFrozen(port)).toBe(true)
    expect(Object.isFrozen(port.funding)).toBe(true)
    expect(Object.keys(port).sort()).toEqual([
      'funding',
      'queryFootprintDensity',
      'queryLongShortRatio',
      'readCockpitExtras',
      'readCockpitReadings',
      'readLiquidationBars',
      'readPerpMarkPrice',
      'readPerpMarkPriceAt'
    ].sort())
  })

  it('B10/B11 驾驶舱读口未配置时逐项回显式 unavailable（不伪造空读数）', async () => {
    await expect(derivativesReadPorts.readCockpitReadings({ asset: 'btc', asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'cockpit-readings-query-unavailable'
    })
    await expect(derivativesReadPorts.readCockpitExtras({ asset: 'btc', asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'cockpit-extras-query-unavailable'
    })
    await expect(derivativesReadPorts.readLiquidationBars({ asset: 'btc', asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable',
      asOf: AS_OF,
      failureCode: 'cockpit-extras-query-unavailable'
    })
    await expect(derivativesReadPorts.queryLongShortRatio({ asset: 'btc', asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'long-short-ratio-query-unavailable'
    })
    await expect(derivativesReadPorts.queryFootprintDensity({ asset: 'btc', asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'footprint-density-query-unavailable'
    })
  })

  it('绑定驾驶舱读口后薄转发：readLiquidationBars 只取 extras 的交易所真实强平桶', async () => {
    const readings = readingsFixture('btc')
    const extras = extrasFixture
    const ratio = { state: 'empty' as const, asOf: AS_OF }
    const footprint = { state: 'empty' as const, asOf: AS_OF }
    const queryCockpitReadings = vi.fn(async () => readings)
    const queryCockpitExtras = vi.fn(async () => extras)
    configureDerivativesReadPorts({
      queryCockpitReadings,
      queryCockpitExtras,
      queryLongShortRatio: async () => ratio,
      queryFootprintDensity: async () => footprint
    })

    await expect(derivativesReadPorts.readCockpitReadings({ asset: 'btc', asOf: AS_OF })).resolves.toBe(readings)
    await expect(derivativesReadPorts.readCockpitExtras({ asset: 'btc', asOf: AS_OF })).resolves.toBe(extras)
    const bars = await derivativesReadPorts.readLiquidationBars({ asset: 'btc', asOf: AS_OF })
    expect(bars).toBe(extras.liquidationBars)
    expect(queryCockpitExtras).toHaveBeenCalledTimes(2)
    expect(queryCockpitReadings).toHaveBeenCalledTimes(1)
    await expect(derivativesReadPorts.queryLongShortRatio({ asset: 'btc', asOf: AS_OF })).resolves.toBe(ratio)
    await expect(derivativesReadPorts.queryFootprintDensity({ asset: 'btc', asOf: AS_OF })).resolves.toBe(footprint)
  })

  it('驾驶舱读口抛错或返回别的资产时按不可用处理（切开资产不串读数）', async () => {
    configureDerivativesReadPorts({
      queryCockpitReadings: async () => readingsFixture('eth'),
      queryCockpitExtras: async () => extrasFixture,
      queryLongShortRatio: async () => { throw new Error('boom') },
      queryFootprintDensity: async () => { throw new Error('boom') }
    })
    await expect(derivativesReadPorts.readCockpitReadings({ asset: 'btc', asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'cockpit-readings-query-unavailable'
    })
    // extras 断言是 btc 的载荷；切到 eth 请求时资产不符 → 不可用。
    await expect(derivativesReadPorts.readLiquidationBars({ asset: 'eth', asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable',
      asOf: AS_OF,
      failureCode: 'cockpit-extras-query-unavailable'
    })
    await expect(derivativesReadPorts.queryLongShortRatio({ asset: 'btc', asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'long-short-ratio-query-unavailable'
    })
    await expect(derivativesReadPorts.queryFootprintDensity({ asset: 'btc', asOf: AS_OF })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'footprint-density-query-unavailable'
    })
  })

  it('永续标记价读口绑定后按原样转发；未绑定时仍回 not-wired', async () => {
    const readPerpMarkPrice = async () => ({ ok: false as const, reason: 'mark-price-unavailable' as const })
    const readPerpMarkPriceAt = async () => ({ ok: false as const, reason: 'no-bar-at-or-before' as const })
    configureDerivativesReadPorts({ perpMarkPriceReader: { readPerpMarkPrice, readPerpMarkPriceAt } })
    await expect(derivativesReadPorts.readPerpMarkPrice({ priceBasis: PERP_MARK_PRICE_BASES.btc }))
      .resolves.toEqual({ ok: false, reason: 'mark-price-unavailable' })
    await expect(derivativesReadPorts.readPerpMarkPriceAt({
      priceBasis: PERP_MARK_PRICE_BASES.btc, at: AS_OF
    })).resolves.toEqual({ ok: false, reason: 'no-bar-at-or-before' })
  })

  it('IPC 读口未配置时逐项回显式 unavailable', async () => {
    const services = derivativesQueryReadServices()
    await expect(services.queryCockpitReadings({ asOf: AS_OF, asset: 'btc' })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'cockpit-readings-query-unavailable'
    })
    await expect(services.queryCockpitExtras({ asOf: AS_OF, asset: 'btc' })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'cockpit-extras-query-unavailable'
    })
    await expect(services.queryLongShortRatio({ asOf: AS_OF, asset: 'btc' })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'long-short-ratio-query-unavailable'
    })
    await expect(services.queryLiquidationMapReference({ asOf: AS_OF, asset: 'btc' })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'liquidation-map-reference-query-unavailable'
    })
    await expect(services.queryFootprintDensity({ asOf: AS_OF, asset: 'btc' })).resolves.toEqual({
      state: 'unavailable',
      failureCode: 'footprint-density-query-unavailable'
    })
  })

  it('configureDerivativesReadPorts 绑定 IPC 读口后按原样转发', async () => {
    const readings = { state: 'ready', value: 'readings' }
    const extras = { state: 'ready', value: 'extras' }
    const ratio = { state: 'empty' as const, asOf: AS_OF }
    const liquidation = { state: 'empty' as const, asOf: AS_OF }
    const footprint = { state: 'empty' as const, asOf: AS_OF }
    configureDerivativesReadPorts({
      queryCockpitReadings: async () => readings,
      queryCockpitExtras: async () => extras,
      queryLongShortRatio: async () => ratio,
      queryLiquidationMapReference: async () => liquidation,
      queryFootprintDensity: async () => footprint
    })
    const services = derivativesQueryReadServices()
    await expect(services.queryCockpitReadings({ asOf: AS_OF, asset: 'btc' })).resolves.toBe(readings)
    await expect(services.queryCockpitExtras({ asOf: AS_OF, asset: 'btc' })).resolves.toBe(extras)
    await expect(services.queryLongShortRatio({ asOf: AS_OF, asset: 'btc' })).resolves.toBe(ratio)
    await expect(services.queryLiquidationMapReference({ asOf: AS_OF, asset: 'btc' })).resolves.toBe(liquidation)
    await expect(services.queryFootprintDensity({ asOf: AS_OF, asset: 'btc' })).resolves.toBe(footprint)
  })
})

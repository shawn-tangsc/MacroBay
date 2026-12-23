import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  configureDerivativesReadPorts,
  createDerivativesReadPorts,
  derivativesReadPorts,
  derivativesReadPortsConfigured,
  derivativesQueryReadServices
} from './derivativesReadPorts'
import { PERP_MARK_PRICE_BASES } from '../contracts/perpMarkPrice'

const AS_OF = '2026-12-21T00:00:00.000Z'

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
    expect(Object.keys(port)).toEqual(['funding', 'readPerpMarkPriceAt', 'readPerpMarkPrice'])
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

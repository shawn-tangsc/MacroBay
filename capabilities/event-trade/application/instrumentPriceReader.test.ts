import { afterEach, describe, expect, it, vi } from 'vitest'

import type { CryptoPerpPriceBasis, CryptoSpotPriceBasis, InstrumentPriceAtReading, LiveInstrumentPriceReading, UsEquityPriceBasis } from '@capabilities/shared-contracts'

import { cryptoPriceBasis, usEquityPriceBasis } from './assetConfig'
import { configureInstrumentPriceReads, priceBasisProblem, readInstrumentPriceAt, readLiveInstrumentPrice } from './instrumentPriceReader'

const spotBasis = cryptoPriceBasis('btc', 'spot') as CryptoSpotPriceBasis
const perpBasis = cryptoPriceBasis('eth', 'perp') as CryptoPerpPriceBasis
const equityBasis = usEquityPriceBasis('NVDA') as UsEquityPriceBasis

function atOk(basis: CryptoSpotPriceBasis | CryptoPerpPriceBasis | UsEquityPriceBasis): InstrumentPriceAtReading {
  return { ok: true, price: 100, observedAt: '2026-12-24T00:00:00.000Z', resolution: '5m', session: 'continuous', sourceId: basis.sourceId, symbol: basis.symbol, priceBasis: basis }
}
function liveOk(basis: CryptoSpotPriceBasis | CryptoPerpPriceBasis | UsEquityPriceBasis): LiveInstrumentPriceReading {
  return { ok: true, price: 101, observedAt: '2026-12-24T00:00:00.000Z', resolution: 'last', dataState: 'live', session: 'continuous', sourceId: basis.sourceId, symbol: basis.symbol, priceBasis: basis }
}

afterEach(() => { configureInstrumentPriceReads(undefined) })

describe('event-trade 同源价统一入口', () => {
  it('按 market 分发到三条腿，并把调用参数原样传下去', async () => {
    const spotAt = vi.fn(async () => atOk(spotBasis))
    const equityAt = vi.fn(async () => atOk(equityBasis))
    const perpAt = vi.fn(async () => atOk(perpBasis))
    const perpLive = vi.fn(async () => liveOk(perpBasis))
    configureInstrumentPriceReads({
      marketWatch: { readCryptoSpotPriceAt: spotAt, readUsEquityPriceAt: equityAt },
      derivatives: { readPerpMarkPriceAt: perpAt, readPerpMarkPrice: perpLive }
    })
    const at = '2026-12-23T22:00:00.000Z'
    await expect(readInstrumentPriceAt({ priceBasis: spotBasis, at, toleranceMs: 300000 })).resolves.toMatchObject({ ok: true, price: 100 })
    expect(spotAt).toHaveBeenCalledWith({ priceBasis: spotBasis, at, toleranceMs: 300000 })
    await expect(readInstrumentPriceAt({ priceBasis: equityBasis, at })).resolves.toMatchObject({ ok: true, price: 100 })
    expect(equityAt).toHaveBeenCalledWith({ priceBasis: equityBasis, at })
    await expect(readInstrumentPriceAt({ priceBasis: perpBasis, at })).resolves.toMatchObject({ ok: true, price: 100 })
    expect(perpAt).toHaveBeenCalledWith({ priceBasis: perpBasis, at })
    await expect(readLiveInstrumentPrice({ priceBasis: perpBasis })).resolves.toMatchObject({ ok: true, price: 101 })
    expect(perpLive).toHaveBeenCalledWith({ priceBasis: perpBasis })
  })

  it('腿未接线 / 抛错 / 身份不符 / 换源 basis 都具名失败', async () => {
    configureInstrumentPriceReads(undefined)
    await expect(readInstrumentPriceAt({ priceBasis: spotBasis, at: '2026-12-24T00:00:00.000Z' })).resolves.toEqual({ ok: false, reason: 'not-wired' })
    await expect(readLiveInstrumentPrice({ priceBasis: equityBasis })).resolves.toEqual({ ok: false, reason: 'not-wired' })

    configureInstrumentPriceReads({
      marketWatch: {
        readCryptoSpotPriceAt: async () => { throw new Error('boom') },
        readUsEquityPriceAt: async () => ({ ...atOk(equityBasis), symbol: 'QQQ', priceBasis: usEquityPriceBasis('QQQ')! })
      },
      derivatives: { readPerpMarkPriceAt: async () => ({ ok: false, reason: 'mark-price-unavailable' }) }
    })
    await expect(readInstrumentPriceAt({ priceBasis: spotBasis, at: '2026-12-24T00:00:00.000Z' })).resolves.toEqual({ ok: false, reason: 'provider-unavailable' })
    await expect(readInstrumentPriceAt({ priceBasis: equityBasis, at: '2026-12-24T00:00:00.000Z' })).resolves.toEqual({ ok: false, reason: 'instrument-unsupported' })
    await expect(readInstrumentPriceAt({ priceBasis: perpBasis, at: '2026-12-24T00:00:00.000Z' })).resolves.toEqual({ ok: false, reason: 'mark-price-unavailable' })

    // 币现货 basis 混进永续源：入口就拒，不发给任何腿
    const badBasis = { ...spotBasis, sourceId: 'binance-futures-positioning' } as never
    expect(priceBasisProblem(badBasis)).toBe(true)
    await expect(readInstrumentPriceAt({ priceBasis: badBasis, at: '2026-12-24T00:00:00.000Z' })).resolves.toEqual({ ok: false, reason: 'instrument-unsupported' })
  })
})

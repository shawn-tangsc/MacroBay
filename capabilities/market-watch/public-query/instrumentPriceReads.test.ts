import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { CryptoSpotPriceBasis, UsEquityPriceBasis } from '@capabilities/shared-contracts'
import {
  marketWatchReadPorts,
  readCryptoSpotLivePrice,
  readCryptoSpotPriceAt,
  readUsEquityLivePrice,
  readUsEquityPriceAt,
  configureMarketWatchRuntime
} from '@capabilities/market-watch'
import { unifiedRuntimePorts } from '../analysis/__fixtures__/unifiedRuntimePorts'

vi.mock('electron', () => ({ net: { fetch: () => Promise.reject(new Error('offline-in-test')) } }))

const dirs: string[] = []
afterEach(() => {
  configureMarketWatchRuntime(undefined)
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
})

const usBasis: UsEquityPriceBasis = {
  market: 'us-equity', instrument: 'AAPL', sourceId: 'twelve-data-market',
  venue: 'nasdaq', symbol: 'AAPL', quoteCurrency: 'USD'
}
const cryptoBasis: CryptoSpotPriceBasis = {
  market: 'crypto-spot', instrument: 'btc', sourceId: 'binance-spot-market',
  venue: 'binance-spot', symbol: 'BTCUSDT', quoteCurrency: 'USDT'
}

describe('market-watch 同源价腿：未接线与已接线都具名', () => {
  it('未接线返回 not-wired，不返回 undefined', async () => {
    configureMarketWatchRuntime(undefined)
    expect(await readUsEquityPriceAt({ priceBasis: usBasis, at: '2026-12-22T20:00:30Z' }))
      .toMatchObject({ ok: false, reason: 'not-wired' })
    expect(await readUsEquityLivePrice({ priceBasis: usBasis }))
      .toMatchObject({ ok: false, reason: 'not-wired' })
    expect(await readCryptoSpotPriceAt({ priceBasis: cryptoBasis, at: '2026-12-23T12:00:30Z' }))
      .toMatchObject({ ok: false, reason: 'not-wired' })
    expect(await readCryptoSpotLivePrice({ priceBasis: cryptoBasis }))
      .toMatchObject({ ok: false, reason: 'not-wired' })
    expect(marketWatchReadPorts.readUsEquityPriceAt).toBe(readUsEquityPriceAt)
    expect(marketWatchReadPorts.readCryptoSpotLivePrice).toBe(readCryptoSpotLivePrice)
  })

  it('接线后走 data-sources 的源开关：源关时返回 source-disabled 而不是 not-wired', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'mw-price-reads-'))
    dirs.push(dataDir)
    configureMarketWatchRuntime(unifiedRuntimePorts({ dataDir }))
    expect(await readUsEquityPriceAt({ priceBasis: usBasis, at: '2026-12-22T20:00:30Z' }))
      .toMatchObject({ ok: false, reason: 'source-disabled' })
    expect(await readCryptoSpotPriceAt({ priceBasis: cryptoBasis, at: '2026-12-23T12:00:30Z' }))
      .toMatchObject({ ok: false, reason: 'source-disabled' })
  })
})

import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { metricRestApiAdapter } from '@capabilities/data-sources'

describe('metricRestApiAdapter.collect', () => {
  it('does not retain DeFiLlama stablecoins as a generic raw-record source', () => {
    expect(metricRestApiAdapter.supportedSourceIds).not.toContain('defillama-stablecoins')
  })

  it('creates one raw record per symbol response', async () => {
    const fetchText = vi.fn(async (url: string) => {
      if (url.includes('ETHUSDT')) return loadFixture('binance-eth-ticker-sample.json')
      if (url.includes('BTCUSDT')) return loadFixture('binance-btc-ticker-negative.json')
      throw new Error(`unexpected url ${url}`)
    })

    const records = await metricRestApiAdapter.collect({
      config: {
        sourceId: 'binance-spot-market',
        sourceName: 'Binance Spot Market',
        sourceGroup: 'exchange-announcement',
        adapterType: 'rest-api-poller',
        executionMode: 'polling',
        enabled: true,
        category: 'exchange-announcement',
        trustLevel: 'high',
        language: 'en',
        collectionPreset: 'balanced',
        desiredRuntimeState: 'polling',
        parserStrategy: 'binance-spot-market-v1',
        noisePolicy: 'balanced',
        scopePolicy: 'watchlist-priority',
        rawArchiveEnabled: false,
        retentionMode: 'balanced',
        autoReplayAfterParserUpgrade: false,
        adapterConfig: {
          endpointUrl: 'https://api.binance.com/api/v3/ticker/24hr',
          symbolParam: 'symbol',
          symbols: ['ETHUSDT', 'BTCUSDT']
        }
      },
      runId: 'run-1',
      fetchText
    })

    expect(records).toHaveLength(2)
    expect(records[0]?.sourceDedupeKey).toContain('ETHUSDT')
    expect(records[1]?.sourceDedupeKey).toContain('BTCUSDT')
    expect(records[0]?.sourceDedupeKey).not.toEqual(records[1]?.sourceDedupeKey)
  })
})

function loadFixture(name: string): string {
  return readFileSync(path.join(__dirname, 'fixtures', name), 'utf8')
}

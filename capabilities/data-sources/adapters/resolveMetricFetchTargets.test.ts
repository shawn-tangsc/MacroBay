import { afterEach, describe, expect, it } from 'vitest'

import { registerMetricFetchTargetsResolver, resetMetricFetchTargetsResolversForTests, resolveMetricFetchTargets } from './resolveMetricFetchTargets'
import type { IntelligenceSourceConfig } from '../schema/intelligenceSource'

const baseConfig: IntelligenceSourceConfig = {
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
}

afterEach(() => resetMetricFetchTargetsResolversForTests())

describe('resolveMetricFetchTargets', () => {
  it('expands one URL per configured symbol', () => {
    const targets = resolveMetricFetchTargets(baseConfig)
    expect(targets).toHaveLength(2)
    expect(targets[0]?.url).toContain('symbol=ETHUSDT')
    expect(targets[1]?.url).toContain('symbol=BTCUSDT')
  })

  it('keeps single endpoint when symbol expansion is not configured', () => {
    const targets = resolveMetricFetchTargets({
      ...baseConfig,
      adapterConfig: {
        endpointUrl: 'https://api.alternative.me/fng/?limit=1'
      }
    })
    expect(targets).toEqual([{ url: 'https://api.alternative.me/fng/?limit=1', symbol: undefined }])
  })

  it('preserves static query params for funding endpoints', () => {
    const targets = resolveMetricFetchTargets({
      ...baseConfig,
      sourceId: 'binance-futures-positioning',
      adapterConfig: {
        endpointUrl: 'https://fapi.binance.com/fapi/v1/fundingRate',
        symbolParam: 'symbol',
        symbols: ['ETHUSDT'],
        limit: 1
      }
    })
    expect(targets[0]?.url).toContain('symbol=ETHUSDT')
    expect(targets[0]?.url).toContain('limit=1')
  })

  it('lets a registered fetchTargets resolver claim the config before the generic path', () => {
    registerMetricFetchTargetsResolver((config) =>
      config.sourceId === 'bea-economic-series'
        ? { targets: [{ url: 'https://macro.example/bea', metricKey: 'US_GDP_REAL_QOQ_ANNUALIZED' }] }
        : undefined)
    const targets = resolveMetricFetchTargets({
      ...baseConfig,
      sourceId: 'bea-economic-series',
      category: 'macro',
      adapterConfig: { endpointUrl: 'https://apps.bea.gov/api/data', requestMode: 'bea-dataset' }
    })
    expect(targets).toEqual([{ url: 'https://macro.example/bea', metricKey: 'US_GDP_REAL_QOQ_ANNUALIZED' }])
  })

  it('falls back to the generic path when no resolver claims the config (and resolves undefined as not claimed)', () => {
    registerMetricFetchTargetsResolver(() => undefined)
    const targets = resolveMetricFetchTargets({ ...baseConfig, sourceId: 'bea-economic-series', adapterConfig: { endpointUrl: 'https://generic.example/feed' } })
    expect(targets).toEqual([{ url: 'https://generic.example/feed', symbol: undefined }])
  })
})

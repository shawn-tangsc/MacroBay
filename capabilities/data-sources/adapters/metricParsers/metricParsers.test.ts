import { describe, expect, it } from 'vitest'

import { parseBlsEconomicSeriesPayload } from './blsEconomicSeriesParser'
import { parseBinanceSpotMarketPayload } from './binanceSpotMarketParser'

const config = {
  sourceId: 'test-source',
  sourceName: 'Test',
  sourceGroup: 'macro-regulation',
  adapterType: 'rest-api-poller',
  executionMode: 'polling',
  enabled: true,
  category: 'macro',
  trustLevel: 'high',
  language: 'en',
  collectionPreset: 'manual',
  desiredRuntimeState: 'polling',
  parserStrategy: 'test',
  noisePolicy: 'balanced',
  scopePolicy: 'all',
  rawArchiveEnabled: false,
  retentionMode: 'balanced',
  autoReplayAfterParserUpgrade: false,
  adapterConfig: {
    symbol: 'ETHUSDT',
    series: [
      {
        key: 'US_CPI_HEADLINE_YOY', providerSeriesId: 'CUSR0000SA0', metricName: 'US CPI Headline YoY',
        metricKind: 'inflation', comparisonBasis: 'actual-vs-previous', frequency: 'monthly', unit: 'percent'
      }
    ]
  }
} as const

describe('metric parsers', () => {
  it('parses BLS CPI fixture into YoY metric drafts from index levels', () => {
    const drafts = parseBlsEconomicSeriesPayload(
      {
        Results: {
          series: [
            {
              seriesID: 'CUSR0000SA0',
              data: [
                { year: '2026', period: 'M06', value: '310.500' },
                { year: '2025', period: 'M06', value: '300.000' },
                { year: '2026', period: 'M05', value: '309.000' },
                { year: '2025', period: 'M05', value: '299.500' }
              ]
            }
          ]
        }
      },
      config
    )

    expect(drafts[0]?.metricKey).toBe('US_CPI_HEADLINE_YOY')
    expect(drafts[0]?.actual).toBeCloseTo(3.5, 2)
    expect(drafts[0]?.previous).toBeCloseTo(3.172, 2)
    expect(drafts[0]?.releaseTime).toBe('2026-07-13T12:30:00.000Z')
  })

  it('parses Binance ETH ticker fixture', () => {
    const drafts = parseBinanceSpotMarketPayload(
      {
        symbol: 'ETHUSDT',
        priceChangePercent: '4.25',
        lastPrice: '3450.12',
        closeTime: 1720209600000
      },
      { ...config, sourceId: 'binance-spot-market', category: 'exchange-announcement' }
    )
    expect(drafts[0]?.metricKey).toBe('ETHUSDT_24H_TICKER')
    expect(drafts[0]?.actual).toBe(4.25)
  })

  it('throws when required numeric fields are missing', () => {
    expect(() => parseBinanceSpotMarketPayload({ symbol: 'ETHUSDT' }, config)).toThrow(
      /missing priceChangePercent/
    )
  })
})

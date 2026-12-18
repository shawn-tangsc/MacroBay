import { describe, expect, it } from 'vitest'

import { parseBinanceFundingRatePayload } from './binanceFuturesPositioningParser'

const config = {
  sourceId: 'binance-futures-positioning',
  sourceName: 'Test',
  sourceGroup: 'macro-regulation',
  adapterType: 'rest-api-poller',
  executionMode: 'polling',
  enabled: true,
  category: 'exchange-announcement',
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
  adapterConfig: { symbol: 'ETHUSDT' }
} as const

describe('binance futures positioning parser', () => {
  it('parses Binance funding fixture', () => {
    const drafts = parseBinanceFundingRatePayload(
      [{ symbol: 'ETHUSDT', fundingRate: '0.00081234', fundingTime: 1720209600000 }],
      config
    )
    expect(drafts[0]?.metricKey).toBe('ETHUSDT_FUNDING_RATE')
    expect(drafts[0]?.metricKind).toBe('funding-rate')
  })

  it('throws when the payload carries no usable funding rate', () => {
    expect(() => parseBinanceFundingRatePayload({ symbol: 'ETHUSDT', fundingRate: 'x' }, config)).toThrow(
      /binance-futures-positioning: missing funding rate/
    )
  })
})

import { afterEach, describe, expect, it } from 'vitest'

import type { IntelligenceSourceConfig } from '../schema/intelligenceSource'
import { metricRestApiAdapter } from './metricRestApiAdapter'
import { registerMetricSourceParser, resetMetricSourceParserRegistryForTests } from './metricSourceParserRegistry'

const config: IntelligenceSourceConfig = {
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
  adapterConfig: {}
}

const rawRecord = {
  rawRecordId: 'raw-1',
  sourceId: 'binance-spot-market',
  runId: 'run-1',
  detectedAt: '2026-12-18T00:00:00.000Z',
  payloadFormat: 'json' as const,
  payloadRefType: 'inline' as const,
  payloadBody: '{}',
  payloadHash: 'hash-1',
  sourceDedupeKey: 'dedupe-1',
  parserVersion: 'metric-rest-api-v1'
}

afterEach(() => {
  resetMetricSourceParserRegistryForTests()
})

describe('metric source parser registry (G11-1 injection boundary)', () => {
  it('unregistered source fails with the named error no-parser-for-source:<id>', () => {
    expect(() => metricRestApiAdapter.parseRawRecord({ config, rawRecord }))
      .toThrowError('no-parser-for-source:binance-spot-market')
  })

  it('a registered parser is used without any static domain import in the adapter', () => {
    let calls = 0
    registerMetricSourceParser('binance-spot-market', (payload, receivedConfig) => {
      calls += 1
      expect(payload).toEqual({ ok: true })
      expect(receivedConfig.sourceId).toBe('binance-spot-market')
      return [{
        sourceId: 'binance-spot-market',
        metricKey: 'spot-price',
        metricName: 'Spot price',
        metricKind: 'spot-market',
        actual: 42,
        unit: 'USD',
        releaseTime: '2026-12-18T00:00:00.000Z',
        comparisonBasis: 'level',
        surpriseDirection: 'unknown'
      }]
    })

    const parsed = metricRestApiAdapter.parseRawRecord({
      config,
      rawRecord: { ...rawRecord, payloadBody: JSON.stringify({ ok: true }) }
    })
    expect(calls).toBe(1)
    expect(parsed.metricEvents?.[0]?.metricKey).toBe('spot-price')
    expect(parsed.title).toBe('Spot price')
  })
})

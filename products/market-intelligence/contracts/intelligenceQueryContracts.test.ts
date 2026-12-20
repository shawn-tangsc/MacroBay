import { describe, expect, it } from 'vitest'

import { isFundingRateHistoryRate } from '@capabilities/derivatives'
import {
  MARKET_INTELLIGENCE_QUERY_CAVEATS,
  MARKET_INTELLIGENCE_QUERY_SCHEMA_VERSION,
  MARKET_INTELLIGENCE_QUERY_TYPES,
  capitalConditionsSnapshotPolicy,
  etfPublicSnapshotPolicy,
  isWithinCapitalConditionsSnapshotDtoBudget,
  isValidEtfPublicSnapshot,
  isVisibleEtfPublicSnapshot,
  fearGreedSnapshotPolicy,
  isCanonicalCapitalConditionsSnapshotTime,
  resolveFearGreedSnapshotBucket,
  type MarketIntelligenceQueryResult,
  type SentimentSnapshotData
} from '@capabilities/intelligence/browser'
import { marketPulsePolicy } from '@capabilities/briefing/browser'

/** ETF 行的陈旧窗口由调用方注入（契约不留默认值）：用例统一传产品那份常量。 */
const isValidEtfSnapshot = (value: unknown): boolean =>
  isValidEtfPublicSnapshot(value, marketPulsePolicy.etfStaleAfterMs)
const isVisibleEtfSnapshot = (value: unknown, asOf: unknown): boolean =>
  isVisibleEtfPublicSnapshot(value, asOf, marketPulsePolicy.etfStaleAfterMs)

describe('intelligenceQueryContracts', () => {
  it('exports stable query schema version and query type constants', () => {
    expect(MARKET_INTELLIGENCE_QUERY_SCHEMA_VERSION).toBe(1)
    expect(MARKET_INTELLIGENCE_QUERY_TYPES.sentimentSnapshot).toBe('query_sentiment_snapshot')
    expect(MARKET_INTELLIGENCE_QUERY_CAVEATS.sentimentNotComputedAsOf).toBe('sentiment-not-computed-as-of')
  })

  it('allows assigning a typed query envelope without any', () => {
    const envelope: MarketIntelligenceQueryResult<SentimentSnapshotData> = {
      schemaVersion: MARKET_INTELLIGENCE_QUERY_SCHEMA_VERSION,
      queryId: 'query-1',
      queryType: MARKET_INTELLIGENCE_QUERY_TYPES.sentimentSnapshot,
      asOf: '2026-07-08T10:00:00.000Z',
      servedAt: '2026-07-08T10:01:00.000Z',
      resultHash: 'abc123',
      scope: { symbol: 'BTCUSDT' },
      timeWindow: { to: '2026-07-08T10:00:00.000Z' },
      confidence: 0,
      caveats: [MARKET_INTELLIGENCE_QUERY_CAVEATS.sentimentNotComputedAsOf],
      sourceCoverage: [],
      evidenceRefs: [],
      data: {
        status: 'unknown',
        scopeType: 'symbol',
        scopeKey: 'BTCUSDT',
        horizon: '1h',
        supportingImpactCount: 0,
        supportingItemCount: 0,
        supportingClusterCount: 0
      }
    }

    expect(envelope.data.status).toBe('unknown')
  })

  it('owns the fixed Fear & Greed snapshot identity, bounds, and bucket policy', () => {
    expect(MARKET_INTELLIGENCE_QUERY_TYPES.fearGreedSnapshot).toBe('query_fear_greed_snapshot')
    expect(fearGreedSnapshotPolicy).toMatchObject({
      sourceId: 'alternative-fear-greed',
      metricKey: 'FEAR_GREED_INDEX',
      unavailableFailureCode: 'fear-greed-query-unavailable'
    })
    expect(resolveFearGreedSnapshotBucket(0)).toBe('extreme-fear')
    expect(resolveFearGreedSnapshotBucket(25)).toBe('fear')
    expect(resolveFearGreedSnapshotBucket(50)).toBe('neutral')
    expect(resolveFearGreedSnapshotBucket(51)).toBe('greed')
    expect(resolveFearGreedSnapshotBucket(100)).toBe('extreme-greed')
    expect(resolveFearGreedSnapshotBucket(101)).toBeUndefined()
  })

  it('guards funding-rate history values to finite percentages', () => {
    expect(isFundingRateHistoryRate(-100)).toBe(true)
    expect(isFundingRateHistoryRate(100)).toBe(true)
    expect(isFundingRateHistoryRate(Number.NaN)).toBe(false)
    expect(isFundingRateHistoryRate(100.001)).toBe(false)
  })

  it('owns the capital-conditions snapshot freshness and redacted query contract', () => {
    expect(MARKET_INTELLIGENCE_QUERY_TYPES.capitalConditionsSnapshot).toBe('query_capital_conditions_snapshot')
    expect(capitalConditionsSnapshotPolicy).toMatchObject({
      sourceId: 'defillama-stablecoins',
      maximumAgeMs: 6 * 60 * 60 * 1_000,
      maximumDtoBytes: 12 * 1024,
      unavailableFailureCode: 'capital-conditions-query-unavailable'
    })
    expect(isWithinCapitalConditionsSnapshotDtoBudget({ safe: 'x'.repeat(capitalConditionsSnapshotPolicy.maximumDtoBytes - 16) })).toBe(true)
    expect(isWithinCapitalConditionsSnapshotDtoBudget({ unsafe: 'x'.repeat(capitalConditionsSnapshotPolicy.maximumDtoBytes) })).toBe(false)
    expect(isCanonicalCapitalConditionsSnapshotTime('2026-08-18T00:00:00.000Z')).toBe(true)
    expect(isCanonicalCapitalConditionsSnapshotTime('2026-08-18T00:00:00Z')).toBe(false)
  })

  it('owns the fixed, bounded ETF public DTO contract and rejects an extended provider shape', () => {
    const snapshot = safeEtfPublicSnapshot()
    expect(etfPublicSnapshotPolicy).toMatchObject({ sourceId: 'cryptoetf-etf-flows', maximumRowsPerAsset: 30, maximumDtoBytes: 12 * 1024 })
    // 过渡期：旧读数仍标 0xrouter，新读数标 cryptoetf-etf-flows；注册表外的 id 一律非法。
    expect(etfPublicSnapshotPolicy.allowedSourceIds).toEqual(['0xrouter', 'cryptoetf-etf-flows'])
    expect(isValidEtfSnapshot({ ...snapshot, sourceId: 'cryptoetf-etf-flows' })).toBe(true)
    expect(isValidEtfSnapshot({ ...snapshot, sourceId: 'unregistered-source' })).toBe(false)
    expect(isValidEtfSnapshot(snapshot)).toBe(true)
    expect(isValidEtfSnapshot({ ...snapshot, providerMetadata: 'secret' })).toBe(false)
    expect(isValidEtfSnapshot({ ...snapshot, btc: { ...snapshot.btc, asset: 'ETH' } })).toBe(false)
    expect(isValidEtfSnapshot({ ...snapshot, btc: { ...snapshot.btc, rows: [...snapshot.btc.rows, snapshot.btc.rows[4]!] } })).toBe(false)
    expect(isValidEtfSnapshot({ ...snapshot, btc: { ...snapshot.btc, rows: Object.assign([...snapshot.btc.rows], { providerMetadata: 'secret' }) } })).toBe(false)
    expect(isValidEtfSnapshot({ ...snapshot, btc: { ...snapshot.btc, rows: Array.from({ length: 31 }, (_, index) => ({ tradingDate: `2026-09-${String(index + 1).padStart(2, '0')}`, netFlowUsd: index, observedAt: snapshot.verifiedAt })) } })).toBe(false)
    expect(isVisibleEtfSnapshot(snapshot, '2026-08-08T10:00:00.000Z')).toBe(true)
    expect(isVisibleEtfSnapshot(snapshot, '2026-08-08T10:00:00.001Z')).toBe(false)
  })

  it('lets one ETF report a trading day behind the other, and refuses only misalignment', () => {
    const snapshot = safeEtfPublicSnapshot()
    const rows = (dates: readonly string[], sign: number) => dates.map((tradingDate, index) => ({
      tradingDate, netFlowUsd: sign * (index + 1), observedAt: snapshot.verifiedAt
    }))
    // ETH closes its books one session later than BTC. That used to invalidate the whole snapshot, which
    // blanked both cells: one product's schedule erased the other product's number.
    const lagging = { ...snapshot, eth: { asset: 'ETH' as const, rows: rows(['2026-07-31', '2026-08-01', '2026-08-02', '2026-08-03', '2026-08-04'], -1) } }
    expect(isValidEtfSnapshot(lagging)).toBe(true)
    // The series may also be a different length: each asset carries its own rows.
    expect(isValidEtfSnapshot({ ...snapshot, eth: { asset: 'ETH' as const, rows: rows(['2026-07-30', ...['2026-08-01', '2026-08-02', '2026-08-03', '2026-08-04', '2026-08-05']], -1) } })).toBe(true)
    // A series running past the window end is not a lag but an error.
    expect(isValidEtfSnapshot({ ...snapshot, eth: { asset: 'ETH' as const, rows: rows(['2026-08-02', '2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06'], -1) } })).toBe(false)
    // A lag has a floor: dropping the equal-endpoint rule must not swing from too strict to too loose,
    // or a snapshot from a month ago would pass. The bound is the renderer's own 96h constant.
    expect(isValidEtfSnapshot({ ...snapshot, eth: { asset: 'ETH' as const, rows: rows(['2026-07-27', '2026-07-28', '2026-07-29', '2026-07-30', '2026-07-31'], -1) } })).toBe(false)
    // Two series that never share a trading day were never comparable inside this window.
    expect(isValidEtfSnapshot({ ...snapshot, eth: { asset: 'ETH' as const, rows: rows(['2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04', '2026-06-05'], -1) } })).toBe(false)
  })
})

function safeEtfPublicSnapshot() {
  const dates = ['2026-08-01', '2026-08-02', '2026-08-03', '2026-08-04', '2026-08-05']
  const observedAt = '2026-08-06T10:00:00.000Z'
  return {
    state: 'available' as const, schemaVersion: 1, sourceId: '0xrouter' as const, windowEnd: '2026-08-05', verifiedAt: observedAt,
    btc: { asset: 'BTC' as const, rows: dates.map((tradingDate, index) => ({ tradingDate, netFlowUsd: index + 1, observedAt })) },
    eth: { asset: 'ETH' as const, rows: dates.map((tradingDate, index) => ({ tradingDate, netFlowUsd: -(index + 1), observedAt })) }
  }
}

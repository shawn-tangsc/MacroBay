import { describe, expect, it } from 'vitest'

import type { AgentFact, EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import type { StrategyCallDraft } from './strategyCallShape'
import { deriveDailyStrategyRevision } from '../records/dailyStrategyDerivation'

const AS_OF = '2026-12-26T08:00:00.000Z'
const NOW = '2026-12-26T08:01:00.000Z'
let seq = 0
function fact(subject: string, metric: string, value: string | number, domain: string, observedAt = AS_OF): AgentFact {
  seq += 1
  return {
    factId: `f-${seq}`, domain, subject, metric, value, unit: null,
    sourceId: 'source', sourceLabel: '来源', observedAt, asOf: AS_OF,
    freshness: 'fresh', comparability: 'comparable', evidenceRefId: null
  }
}

function snapshotOf(): EvidenceSnapshot {
  seq = 0
  const facts: AgentFact[] = [
    fact('BTC', 'start-price', 90000, 'cross-asset'), fact('ETH', 'start-price', 3000, 'cross-asset'),
    fact('BTC', '24h-high', 93000, 'cross-asset'), fact('BTC', '24h-low', 88000, 'cross-asset'),
    fact('BTC', '7d-high', 95000, 'cross-asset'), fact('BTC', '7d-low', 85000, 'cross-asset'),
    fact('ETH', '24h-high', 3100, 'cross-asset'), fact('ETH', '24h-low', 2900, 'cross-asset'),
    fact('ETH', '7d-high', 3200, 'cross-asset'), fact('ETH', '7d-low', 2800, 'cross-asset'),
    fact('BTC', 'sigma20d', 0.024, 'cross-asset'), fact('ETH', 'sigma20d', 0.03, 'cross-asset'),
    fact('BTC', 'previous-call-state', 'none', 'cross-asset'), fact('ETH', 'previous-call-state', 'none', 'cross-asset'),
    fact('market', 'fear-greed-index', 42, 'sentiment', '2026-12-25T00:00:00.000Z')
  ]
  return {
    id: 'snap-1', schemaVersion: 1, eventGroupId: 'grp-1', asOf: AS_OF, dataCutoff: AS_OF,
    snapshotHash: 'hash-1', profileId: 'market-analysis', facts, missingDomains: [],
    caveats: [], evidenceRefs: [], sourceHealth: [], createdAt: AS_OF, policyVersion: 'v1'
  } as unknown as EvidenceSnapshot
}

function callOf(instrument: 'btc' | 'eth', invalidation: StrategyCallDraft['calls'][number]['invalidation24h']): StrategyCallDraft['calls'][number] {
  return {
    instrument,
    direction24h: instrument === 'btc' ? 'bullish' : 'range', allocation24h: 'normal',
    direction7d: 'bullish', direction30d: 'range',
    impactOnInstrument: '影响这一只',
    why: { text: '依据', readingRefs: [] },
    counterEvidence: { text: '反证', readingRefs: [] },
    weighBack: '仍然这么看',
    flipConditions: [{ text: '反过来', toDirection: instrument === 'btc' ? 'bearish' : 'bullish', readingRefs: [] }],
    invalidation24h: invalidation,
    watchpoints: [
      { horizon: '24h', text: '24h' }, { horizon: '7d', text: '7d' }, { horizon: '30d', text: '30d' }
    ]
  }
}

describe('reading-change baseline', () => {
  it('freezes the published snapshot reading value as baseline for reading-change conditions', () => {
    const reading = { capability: 'sentiment', metric: 'fear-greed-index', subject: 'market' }
    const deltaCondition = {
      kind: 'reading-change' as const, reading, comparator: 'above' as const, delta: 5,
      windowEnd: '2026-12-27T08:01:00.000Z'
    }
    const levelCondition = {
      kind: 'reading-level' as const, reading, comparator: 'above' as const, level: 60,
      windowEnd: '2026-12-27T08:01:00.000Z'
    }
    const strategyCall: StrategyCallDraft = {
      schemaVersion: 1,
      transmission: {
        links: [{ text: '利率 → 美元', readingRefs: [] }, { text: '美元 → 风险资产', readingRefs: [] }],
        dominantDriver: { text: '美元', readingRefs: [] }
      },
      calls: [callOf('btc', [deltaCondition, levelCondition]), callOf('eth', [levelCondition])]
    }
    const derived = deriveDailyStrategyRevision({
      run: { id: 'run-1', triggerKey: 'schedule.daily.open', queuedAt: AS_OF },
      strategyCall,
      snapshot: snapshotOf(),
      now: NOW,
      timeZone: 'UTC',
      version: 1
    })
    const btc = derived.revision.instruments.find(entry => entry.instrument === 'btc')!
    const invalidation = btc.horizons.find(horizon => horizon.horizon === '24h')!.invalidation
    expect(invalidation[0]).toMatchObject({
      baseline: { value: 42, observedAt: '2026-12-25T00:00:00.000Z', sourceId: 'source' }
    })
    expect(invalidation[1]).toMatchObject({ baseline: { value: 42 } })
  })
})

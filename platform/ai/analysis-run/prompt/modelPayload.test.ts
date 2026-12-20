import { describe, expect, it } from 'vitest'

import type { AgentEvidenceRef, AgentFact, EvidenceSnapshot } from '../contracts/analysisEvidence'
import type { MarketAnalysisReadableNames } from '../contracts/analysisReadableText'
import { buildAnalysisReferenceMap } from './referenceHandles'
import { buildAnalysisModelPromptPayload, renderAnalysisModelFacts } from './modelPayload'

const asOf = '2026-10-06T00:00:00.000Z'

const vocabulary: MarketAnalysisReadableNames = Object.freeze({
  domain: { macro: '宏观' },
  metric: { cpi: 'CPI 同比', sentiment: '情绪' },
  subject: { 'US.CPI': '美国 CPI' },
  eventName: {},
  lifecycleState: {},
  positioningState: {},
  fearGreedBand: {},
  comparability: { comparable: '可比' },
  caveat: { 'query-empty': '查询为空' },
  term: {}
})

const fact = (overrides: Partial<AgentFact> = {}): AgentFact => ({
  factId: 'fact-1', domain: 'macro', subject: 'US.CPI', metric: 'cpi', value: 3.2, unit: 'percent',
  sourceId: 'source', sourceLabel: '来源', observedAt: asOf, asOf, freshness: 'fresh', confidence: 0.8,
  comparability: 'comparable', evidenceRefId: 'ref-1', ...overrides
})

const ref: AgentEvidenceRef = {
  evidenceRefId: 'ref-1', sourceId: 'source', sourceLabel: '来源', itemId: null, occurredAt: null,
  publishedAt: null, detectedAt: null, computedAt: null, visibleAt: asOf, excerptHash: 'hash'
}

function snapshot(overrides: Partial<EvidenceSnapshot> = {}): EvidenceSnapshot {
  return {
    id: 'snapshot-1', schemaVersion: 3, eventGroupId: 'group-1', asOf, dataCutoff: asOf,
    snapshotHash: 'hash', profileId: 'profile-1', facts: [fact()], missingDomains: [], caveats: [],
    evidenceRefs: [ref], sourceHealth: [], createdAt: asOf, policyVersion: 'policy.v1', ...overrides
  }
}

const options = {
  vocabulary,
  language: 'zh-CN' as const,
  references: buildAnalysisReferenceMap({ facts: [fact()], evidenceRefs: [ref] }),
  isMarketReactionFact: (item: Readonly<{ metric: string; freshness: string }>) => item.metric === 'cpi' && item.freshness === 'fresh',
  marketReactionFactCoverageIncomplete: (item: Readonly<{ comparability: string }>) => item.comparability === 'stale',
  calendarEventKeyOfEvidenceRef: (evidenceRefId: string | null) => evidenceRefId === 'ref-1' ? 'US.CPI.RELEASE.2026-M08' : null
}

describe('platform model prompt payload', () => {
  it('renders facts with readable names, scaled values and injected eligibility predicates', () => {
    const facts = renderAnalysisModelFacts([fact()], options)
    expect(facts).toEqual([expect.objectContaining({
      factRef: 'f1',
      domain: '宏观',
      subject: '美国 CPI',
      metric: 'CPI 同比',
      value: '3.2%',
      comparability: '可比',
      marketReactionEligible: true,
      evidenceRef: 'e1',
      calendarEventKey: 'US.CPI.RELEASE.2026-M08'
    })])
    expect(facts[0]).not.toHaveProperty('confidence', undefined)
    expect(facts[0]).toHaveProperty('confidence', 0.8)
  })

  it('keeps the key order with beforeChange before change and afterChange after it', () => {
    const payload = buildAnalysisModelPromptPayload({
      snapshot: snapshot({ missingDomains: ['macro'], caveats: ['query-empty'] }),
      ...options,
      beforeChange: { trigger: { factRef: 'f1' } },
      afterChange: { session: { open: '开盘' }, triggers: [1] }
    })
    expect(Object.keys(payload)).toEqual([
      'schemaVersion', 'profileId', 'asOf', 'dataCutoff', 'facts', 'missingDomains', 'caveats',
      'evidenceRefs', 'trigger', 'change', 'session', 'triggers'
    ])
    expect(payload.missingDomains).toEqual(['宏观'])
    expect(payload.caveats).toEqual(['查询为空'])
    expect(payload.evidenceRefs).toEqual([{ evidenceRef: 'e1', sourceLabel: '来源', occurredAt: null, publishedAt: null }])
    expect(payload.change).toBe('unavailable')
  })

  it('marks coverage-incomplete reaction facts only when the injected predicate says so', () => {
    const stale = fact({ comparability: 'stale' })
    const facts = renderAnalysisModelFacts([stale], { ...options, references: buildAnalysisReferenceMap({ facts: [stale], evidenceRefs: [ref] }) })
    expect(facts[0]).toHaveProperty('marketReactionCoverageIncomplete', true)
  })
})

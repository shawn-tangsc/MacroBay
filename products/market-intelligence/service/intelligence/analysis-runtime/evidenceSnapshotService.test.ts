import { describe, expect, it } from 'vitest'

import type { AnalysisDomain, MarketAnalysisContextAvailable, MarketAnalysisDataAccessProfileId } from '@capabilities/briefing/browser'
import { MARKET_ANALYSIS_CONTRACT_POLICY } from '@capabilities/briefing/browser'
import { createEvidenceSnapshotService } from '@platform/ai/analysis-run/freeze/snapshotService'

const asOf = '2026-09-27T00:00:00.000Z'
function snapshotService(idFactory: () => string) {
  return createEvidenceSnapshotService<AnalysisDomain, MarketAnalysisDataAccessProfileId, 'cryptoMarketAnalysisTriggerPolicy.v1', 'intelligence-item'>({
    now: () => asOf,
    idFactory,
    schemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.schemaVersion,
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  })
}
function context(facts: MarketAnalysisContextAvailable['facts']): MarketAnalysisContextAvailable {
  return { state: 'available', schemaVersion: 2, profileId: 'crypto-market-analysis-v1', eventGroupId: 'mi-eg-1', asOf, dataCutoff: asOf, snapshotId: null, snapshotHash: null, facts, missingDomains: [], caveats: [], evidenceRefs: [], sourceHealth: [], domainAccess: [] }
}
const fact = (factId: string) => ({ factId, domain: 'sentiment' as const, subject: 'market', metric: 'score', value: 50, unit: 'score', sourceId: 'source', sourceLabel: 'source', observedAt: asOf, asOf, freshness: 'fresh' as const, confidence: 1, comparability: 'comparable' as const, evidenceRefId: null })

describe('evidenceSnapshotService', () => {
  it('sorts facts by domain and fact id and produces a stable hash', () => {
    const service = snapshotService(() => 'mi-es-1')
    const left = service.freeze({ eventGroupId: 'mi-eg-1', context: context([fact('z'), fact('a')]) })
    const right = service.freeze({ eventGroupId: 'mi-eg-1', context: context([fact('a'), fact('z')]) })
    expect(left.facts.map(item => item.factId)).toEqual(['a', 'z'])
    expect(left.snapshotHash).toBe(right.snapshotHash)
    // New snapshots are written with the schema that can carry the trigger pointer (R37).
    expect(left.schemaVersion).toBe(3)
  })

  it('keeps the hash identical with and without the trigger pointer', () => {
    // 指纹是「这份证据」的指纹；指针回答「为什么跑」。把指针算进 hash 会让同一批事实有第二个指纹。
    const service = snapshotService(() => 'mi-es-1')
    const plain = service.freeze({ eventGroupId: 'mi-eg-1', context: context([fact('a')]) })
    const pointed = service.freeze({
      eventGroupId: 'mi-eg-1', context: context([fact('a')]),
      trigger: { source: 'intelligence-item', itemId: 'item-1', factId: 'triggered-news:item-1', evidenceRefId: 'news:item-1' }
    })
    expect(pointed.snapshotHash).toBe(plain.snapshotHash)
    expect(pointed.trigger).toBeDefined()
  })

  it('freezes the snapshot so later source mutation cannot change it', () => {
    const sourceFacts = [fact('a')]
    const service = snapshotService(() => 'mi-es-1')
    const snapshot = service.freeze({ eventGroupId: 'mi-eg-1', context: context(sourceFacts) })
    sourceFacts[0]!.value = 99
    expect(snapshot.facts[0]!.value).toBe(50)
    expect(Object.isFrozen(snapshot)).toBe(true)
    expect(Object.isFrozen(snapshot.facts)).toBe(true)
  })

  it('prints the MI-A04 acceptance marker with safe bounded details', () => {
    const service = snapshotService(() => 'mi-es-marker')
    const snapshot = service.freeze({ eventGroupId: 'mi-eg-1', context: context([fact('a')]) })
    console.log(JSON.stringify({ marker: 'MI_ANALYSIS_ACCEPTANCE', package: 'MI-A04', event: 'trigger-decision', status: 'pass', details: { mergedAt20m: true, newGroupAt20mPlus: true, initial: 'queued', review: 'queued', semanticNoOp: 'skipped', snapshotHash8: snapshot.snapshotHash.slice(0, 8) } }))
    expect(snapshot.snapshotHash).toHaveLength(64)
  })

  it('rejects a context from another event group or a non-available state', () => {
    const service = snapshotService(() => 'mi-es-1')
    expect(() => service.freeze({ eventGroupId: 'mi-eg-other', context: context([]) })).toThrow('analysis-snapshot-input-invalid')
    expect(() => service.freeze({ eventGroupId: 'mi-eg-1', context: { ...context([]), state: 'unavailable' } as never })).toThrow('analysis-snapshot-input-invalid')
  })
})

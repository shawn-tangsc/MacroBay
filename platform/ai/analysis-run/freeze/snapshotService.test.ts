import { describe, expect, it } from 'vitest'

import type { AgentEvidenceRef, AgentFact, EvidenceSnapshotFreezeContext } from '../index'
import { createEvidenceSnapshotService } from './snapshotService'

const asOf = '2026-09-27T00:00:00.000Z'

function fact(factId: string, domain: 'alpha' | 'beta', value: string | number = 1): AgentFact<'alpha' | 'beta'> {
  return {
    factId, domain, subject: 'market', metric: 'reading', value, unit: null,
    sourceId: 'source', sourceLabel: '来源', observedAt: asOf, asOf,
    freshness: 'fresh', confidence: 1, comparability: 'comparable', evidenceRefId: null
  }
}

function ref(evidenceRefId: string): AgentEvidenceRef {
  return {
    evidenceRefId, sourceId: 'source', sourceLabel: '来源', itemId: null,
    occurredAt: null, publishedAt: null, detectedAt: null, computedAt: null, visibleAt: asOf, excerptHash: 'hash'
  }
}

function context(facts: readonly AgentFact<'alpha' | 'beta'>[], extra: Partial<EvidenceSnapshotFreezeContext<'alpha' | 'beta', 'test-profile-v1'>> = {}): EvidenceSnapshotFreezeContext<'alpha' | 'beta', 'test-profile-v1'> {
  return {
    state: 'available', eventGroupId: 'group-1', asOf, dataCutoff: asOf, profileId: 'test-profile-v1',
    facts, missingDomains: [], caveats: [], evidenceRefs: [], sourceHealth: [], ...extra
  }
}

function service(idFactory: () => string = () => 'snapshot-1') {
  return createEvidenceSnapshotService<'alpha' | 'beta', 'test-profile-v1', 'test-policy.v1', 'item'>({
    now: () => asOf,
    idFactory,
    schemaVersion: 3,
    policyVersion: 'test-policy.v1'
  })
}

describe('platform evidence snapshot service', () => {
  it('sorts facts and freezes a stable snapshot without knowing any domain', () => {
    const left = service().freeze({ eventGroupId: 'group-1', context: context([fact('z', 'beta'), fact('a', 'alpha')]) })
    const right = service().freeze({ eventGroupId: 'group-1', context: context([fact('a', 'alpha'), fact('z', 'beta')]) })

    expect(left.facts.map(item => item.factId)).toEqual(['a', 'z'])
    expect(left.snapshotHash).toBe(right.snapshotHash)
    expect(left.profileId).toBe('test-profile-v1')
    expect(left.policyVersion).toBe('test-policy.v1')
    expect(left.schemaVersion).toBe(3)
  })

  it('keeps the trigger pointer out of the hash and freezes source data', () => {
    const sourceFacts = [{ ...fact('a', 'alpha', 50) }]
    const plain = service().freeze({ eventGroupId: 'group-1', context: context(sourceFacts) })
    const pointed = service().freeze({
      eventGroupId: 'group-1',
      context: context(sourceFacts),
      trigger: { source: 'item', itemId: 'item-1', factId: 'fact-1', evidenceRefId: 'ref-1' }
    })
    sourceFacts[0]!.value = 99

    expect(pointed.snapshotHash).toBe(plain.snapshotHash)
    expect(pointed.trigger).toEqual({ source: 'item', itemId: 'item-1', factId: 'fact-1', evidenceRefId: 'ref-1' })
    expect(plain.facts[0]!.value).toBe(50)
    expect(Object.isFrozen(plain)).toBe(true)
    expect(Object.isFrozen(plain.facts)).toBe(true)
  })

  it('writes the change record against the predecessor without changing the hash', () => {
    const previous = service().freeze({
      eventGroupId: 'group-1',
      context: context([fact('a', 'alpha', 1), fact('b', 'alpha', 2)], { evidenceRefs: [ref('ref-b')] })
    })
    const next = service().freeze({
      eventGroupId: 'group-1',
      context: context([fact('a', 'alpha', 1), fact('b', 'alpha', 3)], { evidenceRefs: [ref('ref-b')] }),
      previous
    })

    expect(next.snapshotHash).not.toBe(previous.snapshotHash)
    expect(next.change?.sequence).toBe(2)
    expect(next.change?.previousSnapshotHash).toBe(previous.snapshotHash)
    expect(next.change?.facts).toEqual([expect.objectContaining({ factId: 'b', kind: 'changed', previousValue: 2, value: 3 })])
  })

  it('rejects a context from another event group or a non-available state', () => {
    const freeze = service().freeze
    expect(() => freeze({ eventGroupId: 'group-other', context: context([]) })).toThrow('analysis-snapshot-input-invalid')
    expect(() => freeze({ eventGroupId: 'group-1', context: { ...context([]), state: 'unavailable' } as never })).toThrow('analysis-snapshot-input-invalid')
  })
})

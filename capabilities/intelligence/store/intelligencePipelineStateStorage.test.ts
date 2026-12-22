import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  createIntelligencePipelineJsonStorage,
  type IntelligencePipelineSnapshot
} from './intelligencePipelineStateStorage'

const snapshot: IntelligencePipelineSnapshot = {
  items: [{
    itemId: 'item-1',
    primaryRawRecordId: 'raw-1',
    canonicalDedupeKey: 'dedupe-1',
    sourceId: 'source-1',
    eventType: 'news',
    title: 'Title',
    sourceCategory: 'news',
    sourceTrust: 'high',
    detectedAt: '2026-12-18T00:00:00.000Z',
    timelineStatus: 'new',
    normalizerVersion: 'v1'
  }],
  clusters: [{
    clusterId: 'cluster-1',
    clusterKey: 'key-1',
    clusterType: 'news-event',
    title: 'Cluster',
    primaryItemId: 'item-1',
    primarySourceId: 'source-1',
    status: 'open',
    lastDetectedAt: '2026-12-18T00:00:00.000Z',
    clusterVersion: 'v1'
  }],
  revisions: [{
    revisionId: 'rev-1',
    itemId: 'item-1',
    revisionKind: 'initial',
    detectedAt: '2026-12-18T00:00:00.000Z',
    revisionVersion: 'v1'
  }],
  assessments: [{
    assessmentId: 'assessment-1',
    itemId: 'item-1',
    assessmentType: 'rule',
    alertDecision: 'timeline-only',
    engineVersion: 'v1',
    createdAt: '2026-12-18T00:00:00.000Z'
  }],
  sentimentSignals: [{
    signalId: 'signal-1',
    itemId: 'item-1',
    scopeType: 'market-wide',
    scopeKey: 'crypto',
    horizon: '24h',
    sourceGroup: 'mainstream-news',
    sentimentLabel: 'neutral',
    trustLevel: 'medium',
    createdAt: '2026-12-18T00:00:00.000Z'
  }],
  sentimentAggregates: [{
    aggregateId: 'aggregate-1',
    scopeType: 'market-wide',
    scopeKey: 'crypto',
    horizon: '24h',
    aggregateScore: 0,
    aggregateLabel: 'neutral',
    signalCount: 1,
    supportingItemIdsJson: '["item-1"]',
    updatedAt: '2026-12-18T00:00:00.000Z',
    aggregateVersion: 'v1'
  }],
  metricEvents: [{
    metricEventId: 'metric-1',
    itemId: 'item-1',
    sourceId: 'source-1',
    metricKey: 'key',
    metricName: 'Name',
    metricKind: 'rate',
    actual: 1,
    releaseTime: '2026-12-18T00:00:00.000Z',
    comparisonBasis: 'level',
    surpriseDirection: 'inline',
    metricVersion: 'v1'
  }],
  impacts: [{
    impactId: 'impact-1',
    itemId: 'item-1',
    layer: 'macro',
    scopeType: 'market-wide',
    scopeKey: 'crypto',
    direction: 'neutral',
    magnitude: 2,
    confidence: 0.5,
    horizon: 'intraday',
    reasoning: 'round-trip fixture',
    evidenceJson: '[]',
    ruleId: 'rule-1',
    ruleVersion: 'v1',
    createdAt: '2026-12-18T00:00:00.000Z'
  }],
  updatedAt: '2026-12-18T00:00:00.000Z'
}

describe('intelligencePipelineStateStorage', () => {
  it('round-trips every snapshot field through the JSON storage', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'intelligence-pipeline-state-'))
    try {
      const storage = createIntelligencePipelineJsonStorage(join(dir, 'pipeline-state.json'))
      await storage.write(snapshot)
      const read = await storage.read()
      expect(read).toEqual(snapshot)
      for (const key of Object.keys(snapshot) as Array<keyof IntelligencePipelineSnapshot>) {
        expect(read[key], key).toEqual(snapshot[key])
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

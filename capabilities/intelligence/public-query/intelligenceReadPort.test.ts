import { describe, expect, it } from 'vitest'

import type { IntelligencePipeline } from '@capabilities/data-sources'
import type {
  IntelligenceImpact,
  IntelligenceItem,
  IntelligenceSentimentAggregate
} from '@capabilities/intelligence'
import type { SourceCoveragePolicy } from '@capabilities/shared-contracts'
import { createIntelligenceReadPort } from './intelligenceReadPort'
import { postNewsReadPort } from '../news-sentiment/postNewsReadPort'
import {
  configureIntelligenceReadPorts,
  intelligenceReadPorts,
  intelligenceReadPortsConfigured
} from './intelligenceReadPorts'
import {
  configureIntelligenceRuntime,
  configureIntelligenceServicePorts
} from '../analysis/intelligenceRuntime'
import type { PersistedNewsItemReader } from '../store/persistedNewsItemReader'

const AS_OF = '2026-07-08T10:30:00.000Z'

const policy: SourceCoveragePolicy = {
  isSourceStale: () => false,
  isRetiredSource: () => false
}

const item: IntelligenceItem = {
  itemId: 'item-visible',
  primaryRawRecordId: 'raw-1',
  canonicalDedupeKey: 'dedupe-1',
  sourceId: 'binance-announcements',
  eventType: 'listing',
  title: 'BTC listing',
  summary: 'Binance lists BTC',
  sourceCategory: 'exchange-announcement',
  sourceTrust: 'high',
  publishedAt: '2026-07-08T10:00:00.000Z',
  detectedAt: '2026-07-08T10:00:00.000Z',
  symbolsJson: '["BTCUSDT"]',
  timelineStatus: 'evaluated',
  normalizerVersion: 'v1'
} as unknown as IntelligenceItem

const impact: IntelligenceImpact = {
  impactId: 'impact-visible',
  itemId: 'item-visible',
  layer: 'asset',
  scopeType: 'symbol',
  scopeKey: 'BTCUSDT',
  direction: 'bullish',
  magnitude: 3,
  confidence: 80,
  horizon: 'intraday',
  reasoning: 'Listing impact',
  evidenceJson: '[]',
  ruleId: 'rule-1',
  ruleVersion: 'v1',
  createdAt: '2026-07-08T10:00:00.000Z'
} as unknown as IntelligenceImpact

const aggregate: IntelligenceSentimentAggregate = {
  aggregateId: 'agg-1',
  scopeType: 'symbol',
  scopeKey: 'BTCUSDT',
  horizon: '1h',
  aggregateScore: 0.75,
  aggregateLabel: 'positive',
  confidence: 0.8,
  signalCount: 2,
  supportingItemIdsJson: '["item-visible"]',
  supportingImpactIdsJson: '["impact-visible"]',
  updatedAt: '2026-07-08T10:00:00.000Z',
  aggregateVersion: 'v1'
} as unknown as IntelligenceSentimentAggregate

function createPipeline(): IntelligencePipeline {
  return {
    listItems: () => [item],
    listImpacts: () => [impact],
    listSentimentAggregates: () => [aggregate],
    listClusters: () => [],
    listRawRecordSummaries: () => [],
    listRuntimeStatesAsOf: () => []
  } as unknown as IntelligencePipeline
}

const definitions = () => [{
  sourceId: 'binance-announcements',
  displayName: 'Binance Announcements',
  sourceGroup: 'exchange-announcement',
  adapterType: 'html-page-poller',
  executionMode: 'polling',
  authMode: 'none',
  category: 'exchange-announcement',
  trustLevel: 'high',
  language: 'en',
  defaultCollectionPreset: 'balanced',
  defaultRetentionMode: 'balanced',
  defaultScopePolicy: 'watchlist-priority',
  supportsSentiment: true,
  supportsRunNow: true,
  supportsReplay: true,
  sourceSpecificFields: [],
  visibility: 'visible',
  parserStrategy: 'binance-announcements-v1',
  adapterConfig: {},
  readiness: 'live',
  sourceKind: 'exchange-announcement',
  applicabilityMode: 'venue',
  focusMarkets: ['digital-assets'],
  intelligenceLayer: 'exchange'
}] as never

describe('intelligence read port', () => {
  it('answers related events, impact timeline, sentiment snapshot and source health with envelopes', async () => {
    const port = createIntelligenceReadPort({ pipeline: createPipeline(), listSourceDefinitions: definitions, sourceCoveragePolicy: policy })

    const events = await port.queryRelatedEvents({ asOf: AS_OF })
    expect(events.queryType).toBe('query_related_events')
    expect(events.data.events.map((event) => event.itemId)).toEqual(['item-visible'])

    const timeline = await port.queryImpactTimeline({ asOf: AS_OF })
    expect(timeline.queryType).toBe('query_impact_timeline')
    expect(timeline.data.impacts.map((entry) => entry.impactId)).toEqual(['impact-visible'])

    const snapshot = await port.querySentimentSnapshot({ asOf: AS_OF })
    expect(snapshot.queryType).toBe('query_sentiment_snapshot')
    expect(snapshot.data.supportingItemCount).toBeGreaterThanOrEqual(0)

    const health = await port.getSourceHealth({ asOf: AS_OF })
    expect(health.queryType).toBe('get_source_health')
    expect(health.data.sources.map((source) => source.sourceId)).toContain('binance-announcements')
    expect(health.data.summary.freshCount + health.data.summary.pendingCount + health.data.summary.staleCount).toBeGreaterThanOrEqual(1)
  })

  it('resolves evidence excerpt by itemId', async () => {
    const port = createIntelligenceReadPort({ pipeline: createPipeline(), listSourceDefinitions: definitions, sourceCoveragePolicy: policy })
    const excerpt = await port.getEvidenceExcerpt({ itemId: 'item-visible', asOf: AS_OF })
    expect(excerpt.queryType).toBe('get_evidence_excerpt')
    expect(excerpt.data.title).toBe('BTC listing')
  })

  it('the manifest readPorts object fails closed until configured, then answers through it', async () => {
    configureIntelligenceReadPorts(undefined)
    expect(intelligenceReadPortsConfigured()).toBe(false)
    await expect(intelligenceReadPorts.queryRelatedEvents({ asOf: AS_OF })).rejects.toThrow('intelligence-read-port-unconfigured')
    configureIntelligenceReadPorts({ pipeline: createPipeline(), listSourceDefinitions: definitions, sourceCoveragePolicy: policy })
    try {
      expect(intelligenceReadPortsConfigured()).toBe(true)
      const events = await intelligenceReadPorts.queryRelatedEvents({ asOf: AS_OF })
      expect(events.data.events.map((event) => event.itemId)).toEqual(['item-visible'])
      expect(intelligenceReadPorts.isNewsSeveritySource('binance-announcements')).toBe(true)
      expect(intelligenceReadPorts.postNewsReadPort).toBe(postNewsReadPort)
      expect(intelligenceReadPorts.decideItemTriggerSeverity({ itemId: 'item-visible', sourceId: 'binance-announcements', sourceCategory: 'exchange-announcement' } as never)).toBeDefined()
    } finally {
      configureIntelligenceReadPorts(undefined)
    }
  })

  it('exposes readItem and newsRetentionTarget late-bound for macro-research and data-sources', () => {
    const readItem: PersistedNewsItemReader = {
      read: () => ({ state: 'not-found' }),
      invalidate: () => undefined,
      indexedCount: () => 0
    }
    const purgeCalls: unknown[] = []
    configureIntelligenceRuntime({ productId: 'test-product', readPorts: { get: () => undefined } })
    configureIntelligenceServicePorts({
      ownData: {
        listItems: () => [],
        listRevisions: () => [],
        latestNewsSentiment: () => undefined,
        evidence: {} as never,
        repository: { getEventGroup: () => undefined, listRuns: () => [], listSnapshots: () => [] },
        readItem
      },
      newsStore: () => ({
        purgeBefore: (input) => {
          purgeCalls.push(input)
          return { documents: 2, sentiments: 1, capped: false }
        }
      })
    })
    try {
      expect(intelligenceReadPorts.readItem).toBe(readItem)
      const target = intelligenceReadPorts.newsRetentionTarget
      expect(target).toBeDefined()
      const result = target!.retention({ atMs: Date.parse('2026-07-08T00:00:00.000Z') } as never)
      expect(purgeCalls).toEqual([{
        documentsBefore: '2026-06-08T00:00:00.000Z',
        sentimentsBefore: '2025-07-08T00:00:00.000Z',
        maxRows: 500
      }])
      expect(result.deleted).toBe(3)
    } finally {
      configureIntelligenceRuntime(undefined)
      configureIntelligenceServicePorts(undefined)
    }
  })

  it('leaves both late-bound read ports undefined when nothing is configured', () => {
    configureIntelligenceRuntime(undefined)
    configureIntelligenceServicePorts(undefined)
    expect(intelligenceReadPorts.readItem).toBeUndefined()
    expect(intelligenceReadPorts.newsRetentionTarget).toBeUndefined()
  })
})

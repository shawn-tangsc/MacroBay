import { describe, expect, it } from 'vitest'

import { createClusterResolverIndex, resolveCluster, titleSimilarity } from './clusterResolver'
import type { IntelligenceEventCluster, IntelligenceItem } from '../schema/intelligenceItem'

describe('clusterResolver', () => {
  it('maps statuspage vendor incident id to one cluster', () => {
    const clusterKey = 'statuspage:inc-123'
    const first = resolveCluster({
      candidate: candidate({
        clusterKey,
        clusterType: 'incident',
        sourceGroup: 'exchange-status',
        sourceId: 'coinbase-status'
      }),
      existingClusters: [],
      existingItems: []
    })

    const second = resolveCluster({
      candidate: candidate({
        clusterKey,
        clusterType: 'incident',
        sourceGroup: 'exchange-status',
        sourceId: 'coinbase-status',
        itemId: 'item-2',
        title: 'Incident updated'
      }),
      existingClusters: [first.cluster],
      existingItems: []
    })

    expect(first.created).toBe(true)
    expect(second.created).toBe(false)
    expect(second.cluster.clusterId).toBe(first.cluster.clusterId)
  })

  it('does not cross-source merge exchange announcements in v1', () => {
    const first = resolveCluster({
      candidate: candidate({
        clusterKey: 'exchange:binance-announcements:article-1',
        clusterType: 'announcement',
        sourceGroup: 'exchange-announcement',
        sourceId: 'binance-announcements',
        title: 'BTC maintenance'
      }),
      existingClusters: [],
      existingItems: []
    })

    const second = resolveCluster({
      candidate: candidate({
        clusterKey: 'exchange:okx-latest-announcements:article-1',
        clusterType: 'announcement',
        sourceGroup: 'exchange-announcement',
        sourceId: 'okx-latest-announcements',
        title: 'BTC maintenance',
        itemId: 'item-2'
      }),
      existingClusters: [first.cluster],
      existingItems: []
    })

    expect(second.created).toBe(true)
    expect(second.cluster.clusterId).not.toBe(first.cluster.clusterId)
  })

  it('clusters macro news within 60 minutes when entities and title similarity pass', () => {
    const existingCluster: IntelligenceEventCluster = {
      clusterId: 'cluster-macro-1',
      clusterKey: 'macro:fed-rate',
      clusterType: 'macro-event',
      title: 'Federal Reserve keeps rates unchanged',
      primaryItemId: 'item-1',
      primarySourceId: 'federal-reserve-rss',
      status: 'open',
      firstPublishedAt: '2026-07-05T10:00:00.000Z',
      lastPublishedAt: '2026-07-05T10:00:00.000Z',
      lastDetectedAt: '2026-07-05T10:01:00.000Z',
      clusterVersion: 'v1'
    }

    const existingItem: IntelligenceItem = {
      itemId: 'item-1',
      clusterId: existingCluster.clusterId,
      primaryRawRecordId: 'raw-1',
      canonicalDedupeKey: 'rss:guid:1',
      sourceId: 'federal-reserve-rss',
      eventType: 'macro',
      title: existingCluster.title,
      sourceCategory: 'macro',
      sourceTrust: 'high',
      publishedAt: '2026-07-05T10:00:00.000Z',
      detectedAt: '2026-07-05T10:01:00.000Z',
      entitiesJson: JSON.stringify(['FED', 'RATES']),
      timelineStatus: 'new',
      normalizerVersion: 'v1'
    }

    const result = resolveCluster({
      candidate: candidate({
        clusterKey: 'macro:coindesk-fed-rate',
        clusterType: 'macro-event',
        sourceGroup: 'mainstream-news',
        sourceId: 'coindesk-rss',
        title: 'Federal Reserve keeps rates unchanged today',
        publishedAt: '2026-07-05T10:20:00.000Z',
        detectedAt: '2026-07-05T10:21:00.000Z',
        entities: ['FED', 'RATES'],
        itemId: 'item-2'
      }),
      existingClusters: [existingCluster],
      existingItems: [existingItem]
    })

    expect(result.created).toBe(false)
    expect(result.cluster.clusterId).toBe(existingCluster.clusterId)
    expect(titleSimilarity(existingCluster.title, 'Federal Reserve keeps rates unchanged today')).toBeGreaterThan(0.5)
  })

  it('indexes large state once and resolves 100 drafts without rescanning clusters/items', () => {
    const count = 5000
    const base = Date.UTC(2026, 0, 1, 0, 0, 0)
    const clusters: IntelligenceEventCluster[] = Array.from({ length: count }, (_, index) => ({
      clusterId: `cluster-other-${index}`,
      clusterKey: `other:${index}`,
      clusterType: 'macro-event',
      title: `Unrelated industry headline number ${index}`,
      primaryItemId: `item-${index}`,
      primarySourceId: 'src-unrelated',
      status: 'open',
      firstPublishedAt: new Date(base + index * 3_600_000).toISOString(),
      lastPublishedAt: new Date(base + index * 3_600_000).toISOString(),
      lastDetectedAt: new Date(base + index * 3_600_000).toISOString(),
      clusterVersion: 'v1'
    }))
    const target = clusters[count - 1]!
    target.title = 'Federal Reserve keeps rates unchanged'
    const items: IntelligenceItem[] = clusters.map((cluster, index) => ({
      itemId: `item-${index}`,
      clusterId: cluster.clusterId,
      primaryRawRecordId: `raw-${index}`,
      canonicalDedupeKey: `rss:guid:${index}`,
      sourceId: 'src-unrelated',
      eventType: 'macro',
      title: cluster.title,
      sourceCategory: 'macro',
      sourceTrust: 'high',
      publishedAt: cluster.lastPublishedAt,
      detectedAt: cluster.lastDetectedAt,
      entitiesJson: JSON.stringify(index === count - 1 ? ['FED', 'RATES'] : [`ENTITY_${index}`]),
      timelineStatus: 'new',
      normalizerVersion: 'v1'
    }))
    let unrelatedReads = 0
    const unrelatedProbe = new Proxy(clusters[0]!, {
      get(targetValue, key, receiver) {
        if (typeof key === 'string') unrelatedReads += 1
        return Reflect.get(targetValue, key, receiver)
      }
    })
    clusters[0] = unrelatedProbe
    let arrayReads = 0
    const countedClusters = new Proxy(clusters, {
      get(targetValue, key, receiver) {
        if (typeof key === 'string' && /^\d+$/u.test(key)) arrayReads += 1
        return Reflect.get(targetValue, key, receiver)
      }
    })
    const countedItems = new Proxy(items, {
      get(targetValue, key, receiver) {
        if (typeof key === 'string' && /^\d+$/u.test(key)) arrayReads += 1
        return Reflect.get(targetValue, key, receiver)
      }
    })
    const index = createClusterResolverIndex({ existingClusters: countedClusters, existingItems: countedItems })
    const readsAfterBuild = arrayReads
    unrelatedReads = 0

    let resolvedClusterId: string | undefined
    for (let draft = 0; draft < 100; draft += 1) {
      const result = index.resolve(candidate({
        clusterKey: `macro:fed-rate-${draft}`,
        clusterType: 'macro-event',
        sourceGroup: 'mainstream-news',
        sourceId: 'coindesk-rss',
        title: 'Federal Reserve keeps rates unchanged today',
        publishedAt: new Date(base + (count - 1) * 3_600_000 + 20 * 60_000).toISOString(),
        detectedAt: new Date(base + (count - 1) * 3_600_000 + 21 * 60_000).toISOString(),
        entities: ['FED', 'RATES'],
        itemId: `draft-item-${draft}`
      }))
      expect(result.created).toBe(false)
      resolvedClusterId = result.cluster.clusterId
    }
    expect(resolvedClusterId).toBe(target.clusterId)
    // 索引构建只读数组一次；后续 100 条 draft 不再遍历数组，也不触碰无关簇。
    expect(arrayReads).toBe(readsAfterBuild)
    expect(unrelatedReads).toBe(0)
  })

  it('matches a cluster created earlier in the same indexed batch', () => {
    const index = createClusterResolverIndex({ existingClusters: [], existingItems: [] })
    const first = index.resolve(candidate({
      clusterKey: 'macro:fed-1',
      clusterType: 'macro-event',
      sourceGroup: 'mainstream-news',
      sourceId: 'federal-reserve-rss',
      title: 'Federal Reserve keeps rates unchanged',
      publishedAt: '2026-07-05T10:00:00.000Z',
      detectedAt: '2026-07-05T10:01:00.000Z',
      entities: ['FED', 'RATES'],
      itemId: 'item-1'
    }))
    const second = index.resolve(candidate({
      clusterKey: 'macro:fed-2',
      clusterType: 'macro-event',
      sourceGroup: 'mainstream-news',
      sourceId: 'coindesk-rss',
      title: 'Federal Reserve keeps rates unchanged today',
      publishedAt: '2026-07-05T10:20:00.000Z',
      detectedAt: '2026-07-05T10:21:00.000Z',
      entities: ['FED', 'RATES'],
      itemId: 'item-2'
    }))
    expect(first.created).toBe(true)
    expect(second.created).toBe(false)
    expect(second.cluster.clusterId).toBe(first.cluster.clusterId)
  })
})

function candidate(
  overrides: Partial<Parameters<typeof resolveCluster>[0]['candidate']> &
    Pick<Parameters<typeof resolveCluster>[0]['candidate'], 'clusterKey'>
) {
  return {
    sourceId: 'source-1',
    sourceGroup: 'mainstream-news',
    clusterType: 'news-event' as const,
    title: 'Sample headline',
    detectedAt: '2026-07-05T10:00:00.000Z',
    entities: [],
    itemId: 'item-1',
    trustLevel: 'medium' as const,
    ...overrides
  }
}

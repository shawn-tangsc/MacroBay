import { describe, expect, it } from 'vitest'

import { collectSourceOnce, createRawRecordStore } from '@capabilities/data-sources'
import type { AppendRawRecordInput, IntelligenceSourceDefinition, IntelligenceSourceProfile } from '@capabilities/data-sources'

import { createXBloggersAdapter } from './xBloggersAdapter'

const NOW = new Date('2026-12-24T05:00:00.000Z')

function definition(): IntelligenceSourceDefinition {
  return {
    sourceId: 'x-bloggers',
    displayName: 'X blogger posts',
    sourceGroup: 'mainstream-news',
    adapterType: 'rest-api-poller',
    executionMode: 'polling',
    authMode: 'none',
    category: 'mainstream-news',
    trustLevel: 'medium',
    language: 'en',
    defaultCollectionPreset: 'balanced',
    defaultRetentionMode: 'balanced',
    defaultScopePolicy: 'all',
    supportsSentiment: false,
    supportsRunNow: true,
    supportsReplay: true,
    collectionOwner: 'adapter',
    sourceSpecificFields: [],
    visibility: 'visible',
    parserStrategy: 'x-bloggers-v1',
    adapterConfig: { apiBaseUrl: 'https://api.fxtwitter.com/2', accounts: [{ restId: '111' }], maxAgeDays: 7 },
    readiness: 'live',
    sourceKind: 'social-sentiment',
    applicabilityMode: 'market-domain',
    focusMarkets: ['digital-assets']
  } as IntelligenceSourceDefinition
}

function profile(): IntelligenceSourceProfile {
  return {
    profileId: 'x-bloggers-profile',
    sourceId: 'x-bloggers',
    enabled: true,
    collectionPreset: 'balanced',
    scopePolicy: 'all',
    rawArchiveEnabled: true,
    retentionMode: 'balanced',
    autoReplayAfterParserUpgrade: true,
    updatedAt: NOW.toISOString()
  }
}

function v2Record(id: string): AppendRawRecordInput {
  const payloadBody = JSON.stringify({
    kind: 'x-blogger-post',
    id,
    handle: 'Cobie',
    postedAt: '2026-12-23T10:00:00.000Z',
    url: `https://x.com/Cobie/status/${id}`,
    text: 'Legacy opinion post with a chart',
    mediaCount: 1
  })
  return {
    sourceId: 'x-bloggers',
    runId: 'run-old',
    externalId: id,
    sourceUrl: `https://x.com/Cobie/status/${id}`,
    publishedAtRaw: '2026-12-23T10:00:00.000Z',
    publishedAt: '2026-12-23T10:00:00.000Z',
    payloadFormat: 'json',
    payloadRefType: 'inline',
    payloadBody,
    payloadHash: 'old-hash-' + id,
    sourceDedupeKey: `x:post:${id}`,
    parserVersion: 'x-bloggers-v2',
    payloadMetaJson: JSON.stringify({ handle: 'Cobie', mediaCount: 1 })
  }
}

function mediaBody(id: string): string {
  return JSON.stringify({
    code: 200,
    results: [{
      type: 'status',
      id,
      url: `https://x.com/Cobie/status/${id}`,
      text: 'Legacy opinion post with a chart',
      created_at: 'Wed Dec 23 10:00:00 +0000 2026',
      created_timestamp: 1798058400,
      lang: 'en',
      author: { id: '1', screen_name: 'Cobie', name: 'Cobie' },
      media: {
        all: [{ type: 'photo', url: 'https://pbs.twimg.com/media/chart.jpg?name=orig', width: 1200, height: 800 }]
      },
      views: 19156,
      replies: 9,
      reposts: 0,
      likes: 10,
      bookmarks: 2,
      quotes: 0,
      replying_to: null,
      reposted_by: null
    }],
    cursor: { top: 't', bottom: 'b' }
  })
}

describe('x-bloggers · parser upgrade refresh', () => {
  it('refreshes a stored v2 record in place with v3 media+counts (same dedupe key/id), then skips it as current', async () => {
    const store = createRawRecordStore()
    const seeded = store.appendRawRecord(v2Record('1001'))!
    const events: string[] = []
    const adapter = createXBloggersAdapter({ now: () => NOW, log: () => undefined })
    const run = (runId: string) => collectSourceOnce(
      {
        resolveDefinition: (id) => (id === 'x-bloggers' ? definition() : undefined),
        getAdapter: (id) => (id === 'x-bloggers' ? adapter : undefined),
        sourceItems: { get: () => undefined, list: () => [] } as never,
        queuedJobsForNewItems: [],
        resolveProfile: async () => profile(),
        hasRawRecord: (sourceId, key) => store.findBySourceDedupeKey(sourceId, key) !== undefined,
        existingRawRecordParserVersion: (sourceId, key) =>
          store.findBySourceDedupeKey(sourceId, key)?.parserVersion,
        appendRawRecord: (input) => store.appendRawRecord(input),
        replaceRawRecord: (input) => {
          const existing = store.findBySourceDedupeKey(input.sourceId, input.sourceDedupeKey)
          if (existing === undefined) return store.appendRawRecord(input)
          if (input.payloadBody === undefined) return undefined
          return store.replaceRawRecordPayload({
            rawRecordId: existing.rawRecordId,
            expectedPayloadHash: existing.payloadHash,
            payloadBody: input.payloadBody,
            payloadHash: input.payloadHash,
            parserVersion: input.parserVersion,
            ...(input.payloadMetaJson === undefined ? {} : { payloadMetaJson: input.payloadMetaJson }),
            runId: input.runId
          })
        },
        recordSuccess: async (_sourceId, _checkpoint, summary) => { events.push(`success:${summary}`) },
        recordFailure: async (_sourceId, reason) => { events.push(`failure:${reason}`) },
        fetchText: async () => mediaBody('1001')
      },
      { sourceId: 'x-bloggers', runId }
    )

    const first = await run('run-refresh')
    expect(first.reasonCode).toBeUndefined()
    expect(first.counts).toMatchObject({ httpCalls: 1, parsed: 1, appended: 1, duplicates: 0 })
    expect(events[0]).toContain('success:appended=1')
    const refreshed = store.findBySourceDedupeKey('x-bloggers', 'x:post:1001')!
    expect(refreshed.rawRecordId).toBe(seeded.rawRecordId)
    expect(refreshed.detectedAt).toBe(seeded.detectedAt)
    expect(refreshed.parserVersion).toBe('x-bloggers-v3')
    expect(refreshed.processingState).toBe('received')
    expect(store.listBySourceId('x-bloggers')).toHaveLength(1)
    const read = store.readPayloadBody(refreshed)
    if (read.state !== 'inline' && read.state !== 'file') throw new Error('payload unreadable')
    expect(JSON.parse(read.body).media).toEqual([{
      kind: 'photo',
      previewUrl: 'https://pbs.twimg.com/media/chart.jpg?name=orig',
      width: 1200,
      height: 800
    }])
    expect(JSON.parse(read.body).metrics).toEqual({
      views: 19156, replies: 9, reposts: 0, likes: 10, bookmarks: 2, quotes: 0
    })

    events.length = 0
    const second = await run('run-2')
    expect(second.reasonCode).toBeUndefined()
    expect(second.emptyIsNormal).toBe(true)
    expect(second.counts).toMatchObject({ httpCalls: 1, parsed: 0, appended: 0, duplicates: 0 })
    expect(events[0]).toContain('success:appended=0')
    expect(store.listBySourceId('x-bloggers')).toHaveLength(1)
    expect(store.findBySourceDedupeKey('x-bloggers', 'x:post:1001')?.rawRecordId).toBe(seeded.rawRecordId)
  })
})

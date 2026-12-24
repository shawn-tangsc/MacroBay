import { describe, expect, it } from 'vitest'

import { createRawRecordStore } from '@capabilities/data-sources'
import type { AppendRawRecordInput, IntelligenceSourceDefinition } from '@capabilities/data-sources'

import { bloggerPostKeyOf, contentSigOfText } from '../contracts/bloggerValueVerdict'
import { createBloggerFeedReader } from './bloggerFeedRead'

const NOW = '2026-12-24T05:00:00.000Z'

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
    adapterConfig: { apiBaseUrl: 'https://api.fxtwitter.com/2', accounts: [{ restId: '1' }], maxAgeDays: 7 },
    readiness: 'live',
    sourceKind: 'social-sentiment',
    applicabilityMode: 'market-domain',
    focusMarkets: ['digital-assets']
  } as IntelligenceSourceDefinition
}

function rawRecord(id: string, payload: Record<string, unknown>): AppendRawRecordInput {
  const payloadBody = JSON.stringify(payload)
  return {
    sourceId: 'x-bloggers',
    runId: 'run-1',
    externalId: id,
    sourceUrl: `https://x.com/EmberCN/status/${id}`,
    publishedAtRaw: '2026-12-23T12:00:00.000Z',
    publishedAt: '2026-12-23T12:00:00.000Z',
    payloadFormat: 'json',
    payloadRefType: 'inline',
    payloadBody,
    payloadHash: 'hash-' + id,
    sourceDedupeKey: `x:post:${id}`,
    parserVersion: 'x-bloggers-v2',
    payloadMetaJson: JSON.stringify({ handle: 'EmberCN', mediaCount: 3 })
  }
}

function readerWith(records: readonly AppendRawRecordInput[]) {
  const store = createRawRecordStore()
  for (const record of records) expect(store.appendRawRecord(record)).toBeDefined()
  return createBloggerFeedReader({
    rawRecordStore: store,
    resolveDefinition: () => definition(),
    resolveProfile: async () => ({
      profileId: 'x-bloggers-profile',
      sourceId: 'x-bloggers',
      enabled: true,
      collectionPreset: 'balanced',
      scopePolicy: 'all',
      rawArchiveEnabled: true,
      retentionMode: 'balanced',
      autoReplayAfterParserUpgrade: true,
      updatedAt: NOW
    }),
    now: () => NOW,
    // 媒体展示用例的帖都按 keep 处理；价值门槛由专门用例覆盖。
    readValueVerdicts: () => records.flatMap((record) => {
      try {
        const payload = JSON.parse(record.payloadBody ?? '{}') as { id?: unknown; text?: unknown }
        if (typeof payload.id !== 'string' || typeof payload.text !== 'string') return []
        return [{
          postKey: bloggerPostKeyOf(payload.id),
          verdict: 'keep' as const,
          contentSig: contentSigOfText(payload.text)
        }]
      } catch {
        return []
      }
    })
  })
}

function payloadWithMedia(id: string, media: unknown): Record<string, unknown> {
  return {
    kind: 'x-blogger-post',
    id,
    handle: 'EmberCN',
    postedAt: '2026-12-23T12:00:00.000Z',
    url: `https://x.com/EmberCN/status/${id}`,
    text: 'A post with media',
    mediaCount: 3,
    media
  }
}

describe('bloggerFeedRead · media', () => {
  it('passes normalized photo/gif/video media from the raw payload through to the view', async () => {
    const media = [
      { kind: 'photo', previewUrl: 'https://pbs.twimg.com/media/a.jpg?name=orig', width: 1000, height: 600, altText: 'a chart' },
      { kind: 'gif', previewUrl: 'https://pbs.twimg.com/tweet_video_thumb/g.jpg', width: 320, height: 240 },
      { kind: 'video', previewUrl: 'https://pbs.twimg.com/amplify_video_thumb/v.jpg', width: 1080, height: 1920 }
    ]
    const view = await readerWith([rawRecord('501', payloadWithMedia('501', media))])({})
    if (view.state !== 'available') throw new Error('expected available')
    expect(view.items[0]?.media).toEqual(media)
    expect(view.items[0]?.textState).toBe('available')
  })

  it('drops bad media entries one by one (wrong kind / non-whitelist host / http / missing url) and keeps the post', async () => {
    const media = [
      { kind: 'audio', previewUrl: 'https://pbs.twimg.com/media/a.mp3' },
      { kind: 'photo', previewUrl: 'https://evil.example.com/x.jpg' },
      { kind: 'photo', previewUrl: 'http://pbs.twimg.com/media/insecure.jpg' },
      { kind: 'photo', previewUrl: 'https://pbs.twimg.com.evil.com/x.jpg' },
      { kind: 'photo' },
      { kind: 'photo', previewUrl: 'https://pbs.twimg.com/media/ok.jpg', width: 10, height: 20 }
    ]
    const view = await readerWith([rawRecord('502', payloadWithMedia('502', media))])({})
    if (view.state !== 'available') throw new Error('expected available')
    expect(view.items[0]?.media).toEqual([
      { kind: 'photo', previewUrl: 'https://pbs.twimg.com/media/ok.jpg', width: 10, height: 20 }
    ])
    expect(view.items[0]?.text).toBe('A post with media')
  })

  it('omits media when all entries are invalid or the payload has no media (v1 backward compatible)', async () => {
    const v1 = {
      kind: 'x-blogger-post',
      id: '503',
      handle: 'EmberCN',
      postedAt: '2026-12-23T12:00:00.000Z',
      url: 'https://x.com/EmberCN/status/503',
      text: 'legacy payload without media',
      mediaCount: 1
    }
    const allBad = payloadWithMedia('504', [{ kind: 'photo', previewUrl: 'https://video.twimg.com/x.jpg' }])
    const view = await readerWith([rawRecord('503', v1), rawRecord('504', allBad)])({})
    if (view.state !== 'available') throw new Error('expected available')
    expect(view.items.every((item) => item.media === undefined)).toBe(true)
    expect(view.items.every((item) => item.textState === 'available')).toBe(true)
  })

  it('keeps at most 4 valid media entries per post', async () => {
    const media = Array.from({ length: 6 }, (_, index) => ({
      kind: 'photo',
      previewUrl: `https://pbs.twimg.com/media/p${index}.jpg`
    }))
    const view = await readerWith([rawRecord('505', payloadWithMedia('505', media))])({})
    if (view.state !== 'available') throw new Error('expected available')
    expect(view.items[0]?.media).toHaveLength(4)
    expect(view.items[0]?.media?.map((item) => item.previewUrl)).toEqual([
      'https://pbs.twimg.com/media/p0.jpg',
      'https://pbs.twimg.com/media/p1.jpg',
      'https://pbs.twimg.com/media/p2.jpg',
      'https://pbs.twimg.com/media/p3.jpg'
    ])
  })
})

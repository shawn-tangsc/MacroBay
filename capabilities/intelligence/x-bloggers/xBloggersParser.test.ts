import { describe, expect, it } from 'vitest'

import { isAdmittedNewsItem } from '../news-sentiment/newsSentimentAdmission'
import { NEWS_SENTIMENT_SOURCE_IDS } from '../schema/newsSentiment'
import { classifyParsedIntelligence } from '../judgement/sourceClassifiers/classifyParsedIntelligence'
import {
  buildXBloggerStatusUrl,
  buildXBloggersMediaUrl,
  isXBloggerRawPayload,
  normalizeXBloggerItem,
  parseXBloggerRawPayload,
  parseXBloggerSingleStatusResponse,
  parseXBloggersMediaResponse,
  xBloggerDedupeKey,
  xBloggerRawPayloadOf,
  xBloggerRawRecordOf
} from './xBloggersParser'

const NOW = new Date('2026-12-24T05:00:00.000Z')

function mediaRow(input: {
  id: string
  text?: string
  handle?: string
  createdAt?: string
  repostedBy?: unknown
  replyingTo?: unknown
  media?: unknown
  displayName?: string
  metrics?: Readonly<Record<string, unknown>>
}): Record<string, unknown> {
  return {
    type: 'status',
    id: input.id,
    url: `https://x.com/${input.handle ?? 'Cobie'}/status/${input.id}`,
    text: input.text ?? 'A real opinion post with a chart',
    created_at: input.createdAt ?? 'Wed Dec 23 21:00:01 +0000 2026',
    created_timestamp: 1798059601,
    lang: 'en',
    author: { id: '1', screen_name: input.handle ?? 'Cobie', name: input.displayName ?? 'Cobie' },
    media: input.media ?? { all: [{ type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg', width: 1200, height: 800 }], photos: [{ type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg', width: 1200, height: 800 }] },
    replying_to: input.replyingTo ?? null,
    reposted_by: input.repostedBy ?? null,
    quote: null,
    ...(input.metrics ?? {})
  }
}

function mediaBody(rows: readonly unknown[]): string {
  return JSON.stringify({ code: 200, results: rows, cursor: { top: 't', bottom: 'b' } })
}

describe('xBloggersParser · /media 列表', () => {
  it('reads the real media status shape and keeps media+text original posts', () => {
    const posts = parseXBloggersMediaResponse(mediaBody([mediaRow({
      id: '2135842887430758596', handle: 'binance', displayName: 'Binance',
      metrics: { views: 19156, replies: 9, reposts: 0, likes: 10, bookmarks: 2, quotes: 0 }
    })]), NOW, 7)
    expect(posts).toEqual([{
      id: '2135842887430758596',
      handle: 'binance',
      displayName: 'Binance',
      postedAt: '2026-12-23T21:00:01.000Z',
      postedAtRaw: 'Wed Dec 23 21:00:01 +0000 2026',
      url: 'https://x.com/binance/status/2135842887430758596',
      text: 'A real opinion post with a chart',
      lang: 'en',
      mediaCount: 1,
      metrics: { views: 19156, replies: 9, reposts: 0, likes: 10, bookmarks: 2, quotes: 0 },
      media: [{ kind: 'photo', previewUrl: 'https://pbs.twimg.com/media/a.jpg', width: 1200, height: 800 }]
    }])
  })

  it('keeps real zero counts, drops missing/invalid counts without filling 0', () => {
    const posts = parseXBloggersMediaResponse(mediaBody([
      mediaRow({
        id: '201',
        metrics: { views: 0, likes: -1, reposts: '3', replies: 1.5, bookmarks: Number.NaN, quotes: 7 }
      }),
      mediaRow({ id: '202' }),
      mediaRow({ id: '203', metrics: { views: null, likes: undefined, reposts: Infinity } })
    ]), NOW, 7)
    expect(posts.find((post) => post.id === '201')?.metrics).toEqual({ views: 0, quotes: 7 })
    expect(posts.find((post) => post.id === '202')?.metrics).toBeUndefined()
    expect(posts.find((post) => post.id === '203')?.metrics).toBeUndefined()
  })

  it('skips pure retweets, replies, media-less rows, pure-media rows and out-of-window rows', () => {
    const posts = parseXBloggersMediaResponse(mediaBody([
      mediaRow({ id: '1' }),
      mediaRow({ id: '2', repostedBy: { screen_name: 'someone' } }),
      mediaRow({ id: '3', replyingTo: { screen_name: 'someone' } }),
      mediaRow({ id: '4', media: {} }),
      mediaRow({ id: '5', text: '' }),
      mediaRow({ id: '6', createdAt: 'Mon Dec 01 00:00:00 +0000 2026' }),
      mediaRow({ id: '7' })
    ]), NOW, 7)
    expect(posts.map((post) => post.id)).toEqual(['1', '7'])
  })

  it('dedupes by status id and returns [] for an empty page', () => {
    const posts = parseXBloggersMediaResponse(mediaBody([
      mediaRow({ id: '1' }),
      mediaRow({ id: '1', handle: 'other' })
    ]), NOW, 7)
    expect(posts).toHaveLength(1)
    expect(posts[0]?.handle).toBe('Cobie')
    expect(parseXBloggersMediaResponse(mediaBody([]), NOW, 7)).toEqual([])
  })

  it('throws on API error codes and unusable payloads, but not when valid rows are filtered out', () => {
    expect(() => parseXBloggersMediaResponse(JSON.stringify({ code: 500, results: [] }), NOW)).toThrow('code 500')
    expect(() => parseXBloggersMediaResponse(JSON.stringify({ code: 404, results: [] }), NOW)).toThrow('code 404')
    expect(() => parseXBloggersMediaResponse(JSON.stringify({ code: 503, message: 'unavailable' }), NOW)).toThrow('code 503')
    expect(() => parseXBloggersMediaResponse('<html>challenge</html>', NOW)).toThrow('not JSON')
    expect(() => parseXBloggersMediaResponse(JSON.stringify({ code: 200 }), NOW)).toThrow('no results array')
    expect(() => parseXBloggersMediaResponse(mediaBody([mediaRow({ id: '1', createdAt: 'not-a-date' })]), NOW)).toThrow('no usable rows')
    expect(parseXBloggersMediaResponse(mediaBody([mediaRow({ id: '1', repostedBy: { screen_name: 'x' } })]), NOW, 7)).toEqual([])
  })

  it('normalizes photo/gif/video media, accepts only whitelisted https preview hosts, and never stores mp4 URLs', () => {
    const row = mediaRow({
      id: '101',
      media: {
        all: [
          { type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg?name=orig', width: 1000, height: 600, altText: 'a chart' },
          { type: 'gif', url: 'https://video.twimg.com/tweet_video/g.mp4', thumbnail_url: 'https://pbs.twimg.com/tweet_video_thumb/g.jpg', width: 320, height: 240, duration: 0, format: 'video/mp4' },
          { type: 'video', url: 'https://video.twimg.com/amplify_video/v.mp4?tag=29', thumbnail_url: 'https://pbs.twimg.com/amplify_video_thumb/v.jpg', width: 1080, height: 1920, duration: 18.5, format: 'video/mp4' },
          { type: 'photo', url: 'https://evil.example.com/x.jpg' },
          { type: 'photo', url: 'http://pbs.twimg.com/media/insecure.jpg' },
          { type: 'photo', url: 'https://pbs.twimg.com:8443/media/port.jpg' }
        ]
      }
    })
    const post = parseXBloggersMediaResponse(mediaBody([row]), NOW, 7)[0]!
    expect(post.mediaCount).toBe(6)
    expect(post.media).toEqual([
      { kind: 'photo', previewUrl: 'https://pbs.twimg.com/media/a.jpg?name=orig', width: 1000, height: 600, altText: 'a chart' },
      { kind: 'gif', previewUrl: 'https://pbs.twimg.com/tweet_video_thumb/g.jpg', width: 320, height: 240 },
      { kind: 'video', previewUrl: 'https://pbs.twimg.com/amplify_video_thumb/v.jpg', width: 1080, height: 1920 }
    ])
    const payload = xBloggerRawPayloadOf(post)
    expect(payload.media).toEqual(post.media)
    const body = JSON.stringify(payload)
    expect(body).not.toContain('video.twimg.com')
    expect(body).not.toContain('evil.example.com')
    expect(body).not.toContain(':8443')
  })

  it('omits media when every URL/shape is unusable, keeping the text post; caps media at 4', () => {
    const bad = parseXBloggersMediaResponse(mediaBody([mediaRow({
      id: '102',
      media: {
        all: [
          { type: 'photo', url: 'javascript:alert(1)' },
          { type: 'video', thumbnail_url: 'https://video.twimg.com/tweet_video/thumb.jpg', width: 1, height: 1 },
          { type: 'photo', url: 'https://pbs.twimg.com/' },
          { type: 'unknown', url: 'https://pbs.twimg.com/media/u.jpg' }
        ]
      }
    })]), NOW, 7)[0]!
    expect(bad.media).toBeUndefined()
    expect(bad.mediaCount).toBe(4)
    expect(xBloggerRawPayloadOf(bad).media).toBeUndefined()

    const many = parseXBloggersMediaResponse(mediaBody([mediaRow({
      id: '103',
      media: {
        all: Array.from({ length: 6 }, (_, index) => ({
          type: 'photo',
          url: `https://pbs.twimg.com/media/p${index}.jpg`,
          width: 100,
          height: 100
        }))
      }
    })]), NOW, 7)[0]!
    expect(many.media).toHaveLength(4)
    expect(many.media?.map((item) => item.previewUrl)).toEqual([
      'https://pbs.twimg.com/media/p0.jpg',
      'https://pbs.twimg.com/media/p1.jpg',
      'https://pbs.twimg.com/media/p2.jpg',
      'https://pbs.twimg.com/media/p3.jpg'
    ])
  })

  it('parses a single /2/status response for old-record media backfill and rejects out-of-window rows', () => {
    const body = JSON.stringify({ code: 200, status: mediaRow({ id: '2134085059326120168', createdAt: 'Sat Dec 19 00:35:02 +0000 2026' }) })
    const post = parseXBloggerSingleStatusResponse(body, NOW, 7)
    expect(post?.id).toBe('2134085059326120168')
    expect(post?.media).toEqual([{ kind: 'photo', previewUrl: 'https://pbs.twimg.com/media/a.jpg', width: 1200, height: 800 }])
    expect(parseXBloggerSingleStatusResponse(JSON.stringify({ code: 404, message: 'not found' }), NOW, 7)).toBeUndefined()
    expect(parseXBloggerSingleStatusResponse(JSON.stringify({ code: 200, status: mediaRow({ id: '2', createdAt: 'Mon Dec 01 00:00:00 +0000 2026' }) }), NOW, 7)).toBeUndefined()
    expect(parseXBloggerSingleStatusResponse(JSON.stringify({ code: 200, status: mediaRow({ id: '3', replyingTo: { screen_name: 'x' } }) }), NOW, 7)).toBeUndefined()
    expect(parseXBloggerSingleStatusResponse(JSON.stringify({ code: 200 }), NOW, 7)).toBeUndefined()
    expect(buildXBloggerStatusUrl('2134085059326120168', 'https://api.fxtwitter.com/2/')).toBe('https://api.fxtwitter.com/2/status/2134085059326120168')
    expect(buildXBloggerStatusUrl('../evil', 'https://api.fxtwitter.com/2')).toBeUndefined()
  })

  it('builds media URLs from adapterConfig base without lang', () => {
    expect(buildXBloggersMediaUrl({ restId: '123' }, 'https://reader.example.test/x-api/2/'))
      .toBe('https://reader.example.test/x-api/2/profile/id:123/media')
  })
})

describe('xBloggersParser · raw payload 与排除链', () => {
  it('round-trips raw payload with x:post dedupe key and @handle title for normalization', () => {
    const post = parseXBloggersMediaResponse(mediaBody([mediaRow({ id: '99', handle: 'Cobie', text: 'First line\nSecond line' })]), NOW, 7)[0]!
    const payload = xBloggerRawPayloadOf(post)
    expect(payload.kind).toBe('x-blogger-post')
    expect(payload.mediaCount).toBe(1)
    expect(payload).not.toHaveProperty('metrics')
    const body = JSON.stringify(payload)
    expect(isXBloggerRawPayload(body)).toBe(true)
    const parsed = parseXBloggerRawPayload(payload)
    expect(parsed.externalId).toBe('99')
    expect(parsed.title).toBe('@Cobie · First line')
    expect(parsed.sourceUrl).toBe('https://x.com/Cobie/status/99')
    expect(parsed.publishedAt).toBe('2026-12-23T21:00:01.000Z')
    const record = xBloggerRawRecordOf({ config: { sourceId: 'x-bloggers' } as never, runId: 'run-1', post })
    expect(record.sourceDedupeKey).toBe('x:post:99')
    expect(record.parserVersion).toBe('x-bloggers-v3')
    expect(record.payloadMetaJson).toContain('"handle":"Cobie"')
    const normalized = normalizeXBloggerItem({
      config: { sourceId: 'x-bloggers' } as never,
      parsed,
      detectedAt: '2026-12-24T05:00:00.000Z'
    })
    expect(normalized.canonicalDedupeKey).toBe('x:post:99')
    expect(normalized.url).toBe(parsed.sourceUrl)
    // 旧 payload 没有 metrics 也能解析；带 metrics 的新 payload 原样保留计数、不逼 normalize 消费。
    const legacyPayload = { ...payload } as Record<string, unknown>
    delete legacyPayload.metrics
    expect(parseXBloggerRawPayload(legacyPayload).externalId).toBe('99')
    const withMetrics = parseXBloggersMediaResponse(mediaBody([mediaRow({
      id: '100', metrics: { views: 5, likes: 2 }
    })]), NOW, 7)[0]!
    expect(xBloggerRawPayloadOf(withMetrics).metrics).toEqual({ views: 5, likes: 2 })
    expect(parseXBloggerRawPayload(xBloggerRawPayloadOf(withMetrics)).externalId).toBe('100')
  })

  it('keeps x-bloggers out of admission and marks its normalized drafts ignored as opinion-only material', () => {
    expect(NEWS_SENTIMENT_SOURCE_IDS).not.toContain('x-bloggers')
    expect(isAdmittedNewsItem({ sourceId: 'x-bloggers', summary: 'anything' })).toBe(false)
    const post = parseXBloggersMediaResponse(mediaBody([mediaRow({ id: '99' })]), NOW, 7)[0]!
    const parsed = parseXBloggerRawPayload(xBloggerRawPayloadOf(post))
    const normalized = normalizeXBloggerItem({ config: { sourceId: 'x-bloggers' } as never, parsed, detectedAt: NOW.toISOString() })
    const classification = classifyParsedIntelligence({ sourceId: 'x-bloggers', draft: normalized, parsed })
    expect(classification.outcome).toBe('ignore')
    expect(classification.ignoredReasonCode).toBe('opinion-material-only')
    expect(classification.sentimentEligible).toBe(false)
  })

  it('rejects broken raw payloads', () => {
    expect(() => parseXBloggerRawPayload({ kind: 'x-blogger-post' })).toThrow('missing')
    expect(() => parseXBloggerRawPayload(null)).toThrow('not an object')
    expect(xBloggerDedupeKey('123')).toBe('x:post:123')
  })
})

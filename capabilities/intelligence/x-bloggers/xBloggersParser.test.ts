import { describe, expect, it } from 'vitest'

import { isAdmittedNewsItem } from '../news-sentiment/newsSentimentAdmission'
import { NEWS_SENTIMENT_SOURCE_IDS } from '../schema/newsSentiment'
import { classifyParsedIntelligence } from '../judgement/sourceClassifiers/classifyParsedIntelligence'
import {
  buildXBloggersMediaUrl,
  isXBloggerRawPayload,
  normalizeXBloggerItem,
  parseXBloggerRawPayload,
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
    quote: null
  }
}

function mediaBody(rows: readonly unknown[]): string {
  return JSON.stringify({ code: 200, results: rows, cursor: { top: 't', bottom: 'b' } })
}

describe('xBloggersParser · /media 列表', () => {
  it('reads the real media status shape and keeps media+text original posts', () => {
    const posts = parseXBloggersMediaResponse(mediaBody([mediaRow({ id: '2135842887430758596', handle: 'binance', displayName: 'Binance' })]), NOW, 7)
    expect(posts).toEqual([{
      id: '2135842887430758596',
      handle: 'binance',
      displayName: 'Binance',
      postedAt: '2026-12-23T21:00:01.000Z',
      postedAtRaw: 'Wed Dec 23 21:00:01 +0000 2026',
      url: 'https://x.com/binance/status/2135842887430758596',
      text: 'A real opinion post with a chart',
      lang: 'en',
      mediaCount: 1
    }])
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
    const body = JSON.stringify(payload)
    expect(isXBloggerRawPayload(body)).toBe(true)
    const parsed = parseXBloggerRawPayload(payload)
    expect(parsed.externalId).toBe('99')
    expect(parsed.title).toBe('@Cobie · First line')
    expect(parsed.sourceUrl).toBe('https://x.com/Cobie/status/99')
    expect(parsed.publishedAt).toBe('2026-12-23T21:00:01.000Z')
    const record = xBloggerRawRecordOf({ config: { sourceId: 'x-bloggers' } as never, runId: 'run-1', post })
    expect(record.sourceDedupeKey).toBe('x:post:99')
    expect(record.parserVersion).toBe('x-bloggers-v1')
    expect(record.payloadMetaJson).toContain('"handle":"Cobie"')
    const normalized = normalizeXBloggerItem({
      config: { sourceId: 'x-bloggers' } as never,
      parsed,
      detectedAt: '2026-12-24T05:00:00.000Z'
    })
    expect(normalized.canonicalDedupeKey).toBe('x:post:99')
    expect(normalized.url).toBe(parsed.sourceUrl)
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

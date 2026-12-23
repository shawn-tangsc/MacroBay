import { describe, expect, it } from 'vitest'

import {
  extractXArticleBody,
  normalizeXArticleItem,
  parseXArticleRawPayload,
  parseXArticleStatusResponse,
  parseXArticlesListResponse,
  xArticleDedupeKey,
  xArticleRawPayloadOf,
  xArticleRawRecordOf,
  xArticlesAccountsOf,
  xStatusIdFromUrl,
  buildXArticleStatusUrl,
  buildXArticlesListUrl,
  X_ARTICLES_PARSER_VERSION
} from './xArticlesParser'

const NOW = new Date('2026-12-23T12:00:00.000Z')
const LONG_PARAGRAPH = '这是一段足够长的正文。'.repeat(12)

function listRow(input: {
  statusId: string
  articleId: string
  title: string
  createdAt: string
  screenName?: string
  previewText?: string
}): Record<string, unknown> {
  return {
    type: 'status',
    id: input.statusId,
    url: `https://x.com/${input.screenName ?? 'dotey'}/status/${input.statusId}`,
    created_at: `raw-${input.createdAt}`,
    created_timestamp: 1797996109,
    lang: 'zh',
    text: `https://x.com/i/article/${input.articleId}`,
    author: { id: '3178231', screen_name: input.screenName ?? 'dotey', name: '宝玉' },
    article: {
      id: input.articleId,
      title: input.title,
      preview_text: input.previewText ?? '预览文字',
      created_at: input.createdAt,
      modified_at: input.createdAt,
      content: { blocks: [], entityMap: [] }
    }
  }
}

function listBody(rows: readonly unknown[]): string {
  return JSON.stringify({ code: 200, results: rows, cursor: { top: 't', bottom: 'b' } })
}

function detailStatus(input: {
  articleId?: string
  statusId?: string
  blocks?: readonly unknown[]
  entityMap?: readonly unknown[]
  previewText?: string
  createdAt?: string
} = {}): string {
  const articleId = input.articleId ?? '2135521027203481600'
  const statusId = input.statusId ?? '2135576585818230996'
  const createdAt = input.createdAt ?? '2026-12-23T03:21:49.000Z'
  return JSON.stringify({
    code: 200,
    status: {
      type: 'status',
      id: statusId,
      url: `https://x.com/dotey/status/${statusId}`,
      created_at: 'Wed Dec 23 03:21:49 +0000 2026',
      lang: 'zh',
      text: `https://x.com/i/article/${articleId}`,
      author: { id: '3178231', screen_name: 'dotey', name: '宝玉' },
      article: {
        id: articleId,
        title: 'Google DeepMind 加速复盘：从 28 天连发两代前沿模型，到个人智能体与多智能体集群',
        preview_text: input.previewText ?? '原视频：Gemini’s Post-Training VP and API Lead...',
        created_at: createdAt,
        modified_at: createdAt,
        cover_media: { media_info: { original_img_url: 'https://pbs.twimg.com/cover.jpg' } },
        media_entities: [
          { media_info: { original_img_url: 'https://pbs.twimg.com/media/a.jpg' } },
          { media_info: { preview_image_url: 'https://pbs.twimg.com/media/b.jpg' } }
        ],
        content: {
          blocks: input.blocks ?? [
            {
              key: 'b1',
              type: 'blockquote',
              text: '来源 See docs 结束',
              entityRanges: [{ key: 0, length: 8, offset: 3 }]
            },
            { key: 'b2', type: 'atomic', text: ' ', entityRanges: [{ key: 1, length: 1, offset: 0 }] },
            { key: 'b3', type: 'unstyled', text: 'Second now', entityRanges: [{ key: 2, length: 3, offset: 7 }] },
            { key: 'b4', type: 'header-two', text: 'Heading', entityRanges: [] },
            { key: 'b5', type: 'unordered-list-item', text: 'Item 1', entityRanges: [] },
            { key: 'b6', type: 'unstyled', text: LONG_PARAGRAPH, entityRanges: [] }
          ],
          entityMap: input.entityMap ?? [
            { key: '0', value: { type: 'LINK', mutability: 'Mutable', data: { url: 'https://example.com/a' } } },
            { key: '1', value: { type: 'MEDIA', mutability: 'Immutable', data: { mediaItems: [{ mediaId: '2135524019637997568' }] } } },
            { key: '2', value: { type: 'LINK', mutability: 'Mutable', data: { url: 'javascript:alert(1)' } } }
          ]
        }
      }
    }
  })
}

describe('xArticlesParser · 列表', () => {
  it('reads the real list shape, keeps in-window rows and dedupes by article id', () => {
    const body = listBody([
      listRow({ statusId: '111', articleId: '2135521027203481600', title: 'A', createdAt: '2026-12-23T03:21:49.000Z' }),
      listRow({ statusId: '222', articleId: '2135521027203481600', title: 'A duplicate', createdAt: '2026-12-23T03:21:49.000Z' }),
      listRow({ statusId: '333', articleId: '1999999999999999999', title: 'Old', createdAt: '2026-12-01T00:00:00.000Z' }),
      { id: '444', author: { screen_name: 'dotey' }, article: null }
    ])
    const rows = parseXArticlesListResponse(body, NOW, 2)
    expect(rows).toEqual([{
      articleId: '2135521027203481600',
      statusId: '111',
      title: 'A',
      previewText: '预览文字',
      authorScreenName: 'dotey',
      authorName: '宝玉',
      createdAt: '2026-12-23T03:21:49.000Z',
      createdTimestamp: Date.parse('2026-12-23T03:21:49.000Z'),
      lang: 'zh'
    }])
  })

  it('returns empty for a genuinely empty or all-out-of-window page, not an error', () => {
    expect(parseXArticlesListResponse(listBody([]), NOW, 2)).toEqual([])
    expect(parseXArticlesListResponse(listBody([
      listRow({ statusId: '333', articleId: '1999999999999999999', title: 'Old', createdAt: '2026-12-01T00:00:00.000Z' })
    ]), NOW, 2)).toEqual([])
  })

  it('falls back to the post created_at when article.created_at is the 1970 placeholder (real account shape)', () => {
    const row = listRow({ statusId: '111', articleId: '2135521027203481600', title: 'A', createdAt: '1970-01-01T00:00:00.000Z' })
    row.created_at = 'Fri Dec 11 12:28:40 +0000 2026'
    const rows = parseXArticlesListResponse(listBody([row]), NOW, 14)
    expect(rows[0]).toMatchObject({
      articleId: '2135521027203481600',
      createdAt: '2026-12-11T12:28:40.000Z',
      createdTimestamp: Date.parse('2026-12-11T12:28:40.000Z')
    })
  })

  it('still prefers a valid article.created_at over the outer post time', () => {
    const row = listRow({ statusId: '111', articleId: '2135521027203481600', title: 'A', createdAt: '2026-12-20T00:00:00.000Z' })
    row.created_at = 'Fri Dec 11 12:28:40 +0000 2026'
    const rows = parseXArticlesListResponse(listBody([row]), NOW, 14)
    expect(rows[0]?.createdAt).toBe('2026-12-20T00:00:00.000Z')
  })

  it('throws on API error codes, non-JSON and pages whose rows are all unusable', () => {
    expect(() => parseXArticlesListResponse(JSON.stringify({ code: 500, results: [], cursor: { top: null, bottom: null } }), NOW))
      .toThrow('code 500')
    expect(() => parseXArticlesListResponse(JSON.stringify({ code: 404, results: [], cursor: { top: null, bottom: null } }), NOW))
      .toThrow('code 404')
    expect(() => parseXArticlesListResponse(JSON.stringify({ code: 503, message: 'X/Twitter search is unavailable due to current API limitations.' }), NOW))
      .toThrow('code 503')
    expect(() => parseXArticlesListResponse('<html>challenge</html>', NOW)).toThrow('not JSON')
    expect(() => parseXArticlesListResponse(JSON.stringify({ code: 200, results: [{ id: '1' }] }), NOW)).toThrow('no usable rows')
    expect(() => parseXArticlesListResponse(JSON.stringify({ code: 200 }), NOW)).toThrow('no results array')
  })
})

describe('xArticlesParser · 详情与正文', () => {
  it('converts blocks to plain text, keeps http/https links as markdown, skips atomic media and keeps media links only in metadata', () => {
    const detail = parseXArticleStatusResponse(detailStatus())
    expect(detail.articleId).toBe('2135521027203481600')
    expect(detail.statusId).toBe('2135576585818230996')
    expect(detail.authorScreenName).toBe('dotey')
    expect(detail.bodyText).toBe([
      '来源 [See docs](https://example.com/a) 结束',
      'Second now',
      'Heading',
      'Item 1',
      LONG_PARAGRAPH
    ].join('\n\n'))
    expect(detail.bodyText).not.toContain('javascript:')
    expect(detail.bodyText).not.toContain('pbs.twimg.com')
    expect(detail.mediaLinks).toEqual([
      'https://pbs.twimg.com/cover.jpg',
      'https://pbs.twimg.com/media/a.jpg',
      'https://pbs.twimg.com/media/b.jpg'
    ])
    expect(detail.bodyChars).toBe(detail.bodyText.length)
    expect(detail.truncated).toBe(false)
  })

  it('truncates to the shared news body limit (8000) and never claims untruncated text', () => {
    const detail = parseXArticleStatusResponse(detailStatus({
      blocks: [{ key: 'b1', type: 'unstyled', text: 'a'.repeat(8500), entityRanges: [] }]
    }))
    expect(detail.bodyText).toHaveLength(8000)
    expect(detail.bodyChars).toBe(8000)
    expect(detail.truncated).toBe(true)
  })

  it('handles an empty body as too-short instead of inventing text', () => {
    const body = detailStatus({ blocks: [] })
    const detail = parseXArticleStatusResponse(body)
    expect(detail.bodyText).toBe('')
    expect(extractXArticleBody({ json: body })).toEqual({ text: '', chars: 0, state: 'too-short' })
  })

  it('falls back to the status created_at when detail article.created_at is the 1970 placeholder', () => {
    const detail = parseXArticleStatusResponse(detailStatus({ createdAt: '1970-01-01T00:00:00.000Z' }))
    expect(detail.createdAt).toBe('2026-12-23T03:21:49.000Z')
    expect(xArticleRawPayloadOf(detail).publishedAt).toBe('2026-12-23T03:21:49.000Z')
  })

  it('marks a long valid body available and throws on error codes / missing article', () => {
    expect(extractXArticleBody({ json: detailStatus() }).state).toBe('available')
    expect(() => parseXArticleStatusResponse(JSON.stringify({ code: 500, status: null }))).toThrow('code 500')
    expect(() => parseXArticleStatusResponse(JSON.stringify({ code: 404, status: null }))).toThrow('code 404')
    expect(() => parseXArticleStatusResponse(JSON.stringify({ code: 503, message: 'unavailable' }))).toThrow('code 503')
    expect(() => parseXArticleStatusResponse(JSON.stringify({ code: 200, status: { id: '1' } }))).toThrow('no article')
    const noBlocks = JSON.parse(detailStatus()) as { status: { article: { content: unknown } } }
    noBlocks.status.article.content = {}
    expect(() => parseXArticleStatusResponse(JSON.stringify(noBlocks))).toThrow('no content blocks')
  })

  it('drops entity links whose target is not http/https', () => {
    const detail = parseXArticleStatusResponse(detailStatus({
      blocks: [{ key: 'b1', type: 'unstyled', text: 'keep mail target', entityRanges: [{ key: 0, length: 10, offset: 5 }] }],
      entityMap: [{ key: '0', value: { type: 'LINK', data: { url: 'mailto:someone@example.com' } } }]
    }))
    expect(detail.bodyText).toBe('keep mail target')
  })
})

describe('xArticlesParser · 原始记录与归一化', () => {
  it('writes @handle · title and derives the x:article dedupe key and status URL', () => {
    const detail = parseXArticleStatusResponse(detailStatus())
    const payload = xArticleRawPayloadOf(detail)
    expect(payload.url).toBe('https://x.com/dotey/status/2135576585818230996')
    expect(payload.kind).toBe('x-article')
    const parsed = parseXArticleRawPayload(payload)
    expect(parsed.title).toBe('@dotey · Google DeepMind 加速复盘：从 28 天连发两代前沿模型，到个人智能体与多智能体集群')
    expect(parsed.summary).toBe('原视频：Gemini’s Post-Training VP and API Lead...')
    expect(parsed.sourceUrl).toBe('https://x.com/dotey/status/2135576585818230996')
    expect(parsed.publishedAt).toBe('2026-12-23T03:21:49.000Z')
    const normalized = normalizeXArticleItem({
      config: { sourceId: 'x-articles' } as never,
      parsed,
      detectedAt: '2026-12-23T12:00:00.000Z'
    })
    expect(normalized.canonicalDedupeKey).toBe('x:article:2135521027203481600')
    expect(normalized.title).toBe(parsed.title)
    expect(normalized.url).toBe(parsed.sourceUrl)
    expect(normalized.clusterType).toBe('news-event')
    expect(xArticleDedupeKey('2135521027203481600')).toBe('x:article:2135521027203481600')
  })

  it('builds raw records with the stable source dedupe key and parser version', () => {
    const detail = parseXArticleStatusResponse(detailStatus())
    const record = xArticleRawRecordOf({
      config: { sourceId: 'x-articles' } as never,
      runId: 'run-1',
      payload: xArticleRawPayloadOf(detail)
    })
    expect(record.sourceDedupeKey).toBe('x:article:2135521027203481600')
    expect(record.parserVersion).toBe(X_ARTICLES_PARSER_VERSION)
    expect(record.sourceUrl).toBe('https://x.com/dotey/status/2135576585818230996')
  })

  it('parses account whitelist entries strictly by numeric restId and rejects broken payloads', () => {
    expect(xArticlesAccountsOf({
      accounts: [
        { restId: '3178231', handle: '@dotey', label: '宝玉' },
        { restId: 3178231, handle: 'dup' },
        { restId: 'not-a-number', handle: 'bad' },
        'string-entry'
      ]
    })).toEqual([{ restId: '3178231', handle: 'dotey', label: '宝玉' }])
    expect(() => parseXArticleRawPayload({ kind: 'x-article' })).toThrow('missing')
  })

  it('extracts status id only from X/Twitter status URLs and builds API URLs without lang', () => {
    expect(xStatusIdFromUrl('https://x.com/dotey/status/2135576585818230996')).toBe('2135576585818230996')
    expect(xStatusIdFromUrl('https://twitter.com/dotey/status/2135576585818230996?s=20')).toBe('2135576585818230996')
    expect(xStatusIdFromUrl('https://example.com/dotey/status/123')).toBeUndefined()
    expect(xStatusIdFromUrl('not-a-url')).toBeUndefined()
    expect(buildXArticlesListUrl({ restId: '3178231', handle: 'dotey' }, 'https://api.fxtwitter.com/2'))
      .toBe('https://api.fxtwitter.com/2/profile/id:3178231/articles')
    expect(buildXArticleStatusUrl('2135576585818230996', 'https://api.fxtwitter.com/2'))
      .toBe('https://api.fxtwitter.com/2/status/2135576585818230996')
  })
})

import { describe, expect, it, vi } from 'vitest'

import { binanceSquareNewsAdapter } from './binanceSquareNews'
import {
  binanceSquareContentDetailUrl,
  binanceSquarePostIdFromUrl,
  buildBinanceSquareNewsListUrl,
  extractBinanceSquareNewsBody,
  parseBinanceSquareNewsPayload,
  parseBinanceSquareNewsResponse
} from './binanceSquareNewsParser'
import type { IntelligenceSourceConfig } from '../schema/intelligenceSource'

const CONFIG = {
  sourceId: 'binance-square-news',
  adapterType: 'rest-api-poller',
  adapterConfig: {
    listUrl: 'https://www.binance.com/bapi/composite/v4/friendly/pgc/feed/news/list',
    pageIndex: 1,
    pageSize: 20
  },
  category: 'mainstream-news'
} as unknown as IntelligenceSourceConfig

/** 2026-11-28T00:00:00Z，钉住「最近 3 天」的判据。 */
const NOW = new Date('2026-11-28T00:00:00.000Z')

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 392922547725578,
    title: 'Foreign Central Bank U.S. Treasury Holdings Fall by $47 Billion',
    subTitle: 'According to Bloomberg, foreign central banks cut their Treasury holdings.',
    webLink: 'https://www.binance.com/en/square/post/392922547725578',
    date: 1795819556,
    authorName: 'Binance News',
    ...overrides
  }
}

function response(rows: unknown[]): string {
  return JSON.stringify({ code: '000000', message: null, success: true, data: { vos: rows } })
}

describe('binance square news list parsing', () => {
  it('turns the news feed into one post per row, with the second-based date read as milliseconds', () => {
    const [post] = parseBinanceSquareNewsResponse(response([row()]), NOW)

    expect(post?.postId).toBe('392922547725578')
    expect(post?.title).toContain('Foreign Central Bank')
    expect(post?.summary).toContain('Bloomberg')
    expect(post?.url).toBe('https://www.binance.com/en/square/post/392922547725578')
    expect(post?.author).toBe('Binance News')
    // 列表口的 date 是秒；按秒当毫秒读会把 2026-11 读成 1970。
    expect(post?.publishedAt).toBe(new Date(1795819556 * 1000).toISOString())
  })

  it('drops rows that cannot be read back, and keeps the rest', () => {
    const posts = parseBinanceSquareNewsResponse(response([
      row(),
      row({ id: 1, webLink: 'not-a-url' }),
      row({ id: 2, title: '   ' }),
      row({ id: 3, date: undefined }),
      row({ id: 4, title: 'Middle East Tanker Attacks Keep Brent Choppy', date: 1795800000 })
    ]), NOW)

    expect(posts.map((post) => post.postId)).toEqual(['392922547725578', '4'])
  })

  it('refuses a feed older than the collection window instead of backfilling it', () => {
    // 超过 3 天不写：首轮接入不该把几周前的新闻灌进舆情。
    const stale = Math.floor(Date.parse('2026-11-20T00:00:00.000Z') / 1000)
    expect(parseBinanceSquareNewsResponse(response([row({ date: stale })]), NOW)).toEqual([])
  })

  it('throws when the response is no longer the feed, so health sees a shape change', () => {
    expect(() => parseBinanceSquareNewsResponse('not json', NOW)).toThrow('not JSON')
    expect(() => parseBinanceSquareNewsResponse(JSON.stringify({ code: '100001' }), NOW)).toThrow('code 100001')
    expect(() => parseBinanceSquareNewsResponse(JSON.stringify({ code: '000000', data: { vos: null } }), NOW))
      .toThrow('no vos array')
    expect(() => parseBinanceSquareNewsResponse(response([row({ id: 9, webLink: 'x' })]), NOW))
      .toThrow('no usable rows')
  })
})

describe('binance square news adapter', () => {
  it('builds the list url from the registry config and returns one raw record per post', async () => {
    const url = buildBinanceSquareNewsListUrl(CONFIG)
    expect(url).toContain('pageIndex=1')
    expect(url).toContain('pageSize=20')
    expect(url.startsWith('https://www.binance.com/bapi/composite/v4/friendly/pgc/feed/news/list')).toBe(true)

    // `collect` 走的是**真实时钟**（`parseBinanceSquareNewsResponse` 的默认 `now`），所以这里的
    // 行日期必须相对当下取，不能用固定的 `1795819556`：那条一旦滑出「最近 3 天」的采集窗口，
    // 解析就会按「超出窗口」整条丢掉，结果是 `[]`——2026-12-01 全量红就是这么来的。
    const freshSeconds = Math.floor(Date.now() / 1000) - 3600
    const fetchText = vi.fn(async () => response([
      row({ date: freshSeconds }),
      row({ id: 7, title: 'Second post', date: freshSeconds - 60 })
    ]))
    const records = await binanceSquareNewsAdapter.collect({ config: CONFIG, runId: 'run-1', fetchText })

    expect(fetchText).toHaveBeenCalledWith(url)
    expect(records).toHaveLength(2)
    expect(records[0]).toMatchObject({
      sourceId: 'binance-square-news',
      sourceDedupeKey: 'binance-square-news:392922547725578',
      parserVersion: 'binance-square-news-v1',
      publishedAt: new Date(freshSeconds * 1000).toISOString()
    })
    // 一条原始记录只带这一条帖子：解析时不需要再回头找列表。
    expect(parseBinanceSquareNewsPayload(JSON.parse(records[0]!.payloadBody!)).title).toContain('Foreign Central Bank')
  })
})

describe('binance square post urls and body', () => {
  it('reads the post id out of a square link and builds the body endpoint', () => {
    expect(binanceSquarePostIdFromUrl('https://www.binance.com/en/square/post/392922547725578')).toBe('392922547725578')
    expect(binanceSquarePostIdFromUrl('https://www.binance.com/en/square/post/392922547725578?x=1')).toBe('392922547725578')
    expect(binanceSquarePostIdFromUrl('https://www.binance.com/en/support/announcement/detail/abc')).toBeUndefined()
    expect(binanceSquareContentDetailUrl('392922547725578'))
      .toBe('https://www.binance.com/bapi/composite/v4/friendly/pgc/content/392922547725578')
  })

  it('takes bodyTextOnly as the body; the threshold is a fetch rule, not a quality rule', () => {
    // 判据在 `NEWS_BODY_MIN_CHARS`：2026-12-09 `cce7a95fc` 把它从 200 降到 80
    // （全库 too-short 里 985 条是 100–200 字的正常短简报，被判成「没有正文」）。
    // 所以 90 字的短简报现在算**有正文**；够不到 80 字的仍然 too-short。
    const long = 'The Federal Reserve said on Friday that foreign central banks cut their Treasury holdings. '.repeat(3)
    expect(extractBinanceSquareNewsBody({ json: JSON.stringify({ code: '000000', data: { bodyTextOnly: long } }) }))
      .toMatchObject({ state: 'available' })

    const brief = 'According to Bloomberg, a jailed Brazilian beach soccer star has become a bargaining chip.'
    const shortBrief = extractBinanceSquareNewsBody({ json: JSON.stringify({ data: { bodyTextOnly: brief } }) })
    expect(shortBrief.state).toBe('available')
    expect(shortBrief.chars).toBe(brief.length)

    const tooShort = 'Too short to read.'
    expect(extractBinanceSquareNewsBody({ json: JSON.stringify({ data: { bodyTextOnly: tooShort } }) }))
      .toMatchObject({ state: 'too-short', chars: tooShort.length })

    expect(extractBinanceSquareNewsBody({ json: 'nope' })).toMatchObject({ state: 'too-short', chars: 0 })
  })
})
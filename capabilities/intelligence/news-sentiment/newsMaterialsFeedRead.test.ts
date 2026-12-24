import { afterEach, describe, expect, it } from 'vitest'

import type { NewsMaterials } from '../store/newsMaterialStore'
import {
  NEWS_MATERIALS_FEED_DEFAULT_LIMIT,
  NEWS_MATERIALS_FEED_MAX_LIMIT,
  readNewsMaterialsBound,
  readNewsMaterialsFeed,
  setNewsMaterialsFeedReader,
  type NewsMaterialsFeedSource
} from './newsMaterialsFeedRead'

type Judged = Readonly<{ itemId: string; judgedAt: string }>
type SentimentStub = Readonly<{ title?: string; titleZh?: string; sourceId?: string; publishedAt?: string; storyKey?: string }>

function materials(text: Record<string, string>): NewsMaterials {
  return { text, lists: {}, numbers: {}, booleans: {}, failed: [] }
}

function sourceOf(input: {
  judged: readonly Judged[]
  materials?: Readonly<Record<string, NewsMaterials | undefined>>
  sentiments?: Readonly<Record<string, SentimentStub | undefined>>
  documents?: Readonly<Record<string, Readonly<{ url: string; sourceId?: string }> | undefined>>
  names?: Readonly<Record<string, string | undefined>>
} = { judged: [] }): NewsMaterialsFeedSource & { listCalls: unknown[] } {
  const listCalls: unknown[] = []
  const sorted = [...input.judged].sort(
    (left, right) => right.judgedAt.localeCompare(left.judgedAt) || right.itemId.localeCompare(left.itemId)
  )
  return {
    listCalls,
    listJudgedItems: ({ after, limit }) => {
      listCalls.push({ after, limit })
      return sorted.filter((row) => after === undefined
        ? true
        : row.judgedAt < after.judgedAt || (row.judgedAt === after.judgedAt && row.itemId < after.itemId)).slice(0, limit)
    },
    readMaterials: (itemId) => input.materials?.[itemId],
    newestSentiment: (itemId) => input.sentiments?.[itemId] as never,
    documentOf: (itemId) => input.documents?.[itemId] as never,
    sourceNameOf: (sourceId) => input.names?.[sourceId]
  }
}

describe('readNewsMaterialsFeed：新闻素材进候选池列表读口（§9.7 / PRD 2.10.3 / A65）', () => {
  it('没有已判读新闻（或都不在发布时间窗口内）→ empty / no-judged（不是 unavailable）', () => {
    expect(readNewsMaterialsFeed(sourceOf({ judged: [] }), { since: '2026-12-23T06:00:00.000Z' }))
      .toEqual({ state: 'empty', cause: 'no-judged' })
    const outside = sourceOf({
      judged: [{ itemId: 'old', judgedAt: '2026-12-24T05:00:00.000Z' }],
      materials: { old: materials({ title: '旧闻', fact_text: '事实' }) },
      sentiments: { old: { sourceId: 'sec-rss', publishedAt: '2026-12-20T00:00:00.000Z' } }
    })
    expect(readNewsMaterialsFeed(outside, { since: '2026-12-23T06:00:00.000Z' }))
      .toEqual({ state: 'empty', cause: 'no-judged' })
  })

  it('available：标题中文优先、text=fact_text 优先缺则 interpretation_fact、带出原值与来源', () => {
    const source = sourceOf({
      judged: [{ itemId: 'item-1', judgedAt: '2026-12-24T05:00:00.000Z' }],
      materials: {
        'item-1': materials({ title: 'BTC climbs', title_zh: 'BTC 上涨', fact_text: '事实句', interpretation_fact: '判读句', confirmation: 'official' })
      },
      sentiments: {
        'item-1': { sourceId: 'coindesk-rss', publishedAt: '2026-12-24T04:00:00.000Z', title: 'BTC climbs', titleZh: 'BTC 上涨' }
      },
      documents: { 'item-1': { url: 'https://example.com/a', sourceId: 'coindesk-rss' } },
      names: { 'coindesk-rss': 'CoinDesk' }
    })
    expect(readNewsMaterialsFeed(source, { since: '2026-12-23T06:00:00.000Z' })).toEqual({
      state: 'available',
      items: [{
        itemId: 'item-1',
        title: 'BTC 上涨',
        text: '事实句',
        url: 'https://example.com/a',
        sourceId: 'coindesk-rss',
        sourceName: 'CoinDesk',
        publishedAt: '2026-12-24T04:00:00.000Z',
        judgedAt: '2026-12-24T05:00:00.000Z',
        confirmation: 'official'
      }]
    })
  })

  it('title 无中文用原题、text 缺 fact_text 用 interpretation_fact；url/sourceName 缺就不出现', () => {
    const source = sourceOf({
      judged: [{ itemId: 'item-1', judgedAt: '2026-12-24T05:00:00.000Z' }],
      materials: {
        'item-1': materials({ title: 'BTC climbs', interpretation_fact: '判读句', confirmation: 'rumor' })
      },
      sentiments: { 'item-1': { sourceId: 'coindesk-rss', publishedAt: '2026-12-24T04:00:00.000Z' } }
    })
    const result = readNewsMaterialsFeed(source, {})
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.items).toEqual([{
      itemId: 'item-1',
      title: 'BTC climbs',
      text: '判读句',
      sourceId: 'coindesk-rss',
      publishedAt: '2026-12-24T04:00:00.000Z',
      judgedAt: '2026-12-24T05:00:00.000Z',
      confirmation: 'rumor'
    }])
    expect('url' in result.items[0]!).toBe(false)
    expect('sourceName' in result.items[0]!).toBe(false)
  })

  it('素材没有标题时回落最新判定的标题（中文优先）；没有来源 id 的不送', () => {
    const source = sourceOf({
      judged: [
        { itemId: 'item-title-fallback', judgedAt: '2026-12-24T05:00:00.000Z' },
        { itemId: 'item-no-source', judgedAt: '2026-12-24T04:00:00.000Z' }
      ],
      materials: {
        'item-title-fallback': materials({ fact_text: '事实句' }),
        'item-no-source': materials({ title: '标题', fact_text: '事实句' })
      },
      sentiments: {
        'item-title-fallback': { sourceId: 'sec-rss', publishedAt: '2026-12-24T03:00:00.000Z', title: 'Original title', titleZh: '中文标题' }
      }
    })
    const result = readNewsMaterialsFeed(source, {})
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.items.map(item => item.itemId)).toEqual(['item-title-fallback'])
    expect(result.items[0]?.title).toBe('中文标题')
  })

  it('storyKey / eventKey：storyKey 取最新判定、有则带出，eventKey 用同一格式 monkey:<storyKey>；缺就不出现（不猜）', () => {
    const source = sourceOf({
      judged: [
        { itemId: 'with-story', judgedAt: '2026-12-24T05:00:00.000Z' },
        { itemId: 'no-story', judgedAt: '2026-12-24T04:00:00.000Z' }
      ],
      materials: {
        'with-story': materials({ title: '有归并键', fact_text: '事实' }),
        'no-story': materials({ title: '没有归并键', fact_text: '事实' })
      },
      sentiments: {
        'with-story': { sourceId: 'sec-rss', publishedAt: '2026-12-24T03:00:00.000Z', storyKey: 'story:2026-12-24:btc-etf' },
        'no-story': { sourceId: 'sec-rss', publishedAt: '2026-12-24T03:00:00.000Z' }
      }
    })
    const result = readNewsMaterialsFeed(source, {})
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.items[0]).toMatchObject({
      itemId: 'with-story',
      storyKey: 'story:2026-12-24:btc-etf',
      eventKey: 'monkey:story:2026-12-24:btc-etf'
    })
    expect(result.items[1]?.itemId).toBe('no-story')
    expect('storyKey' in result.items[1]!).toBe(false)
    expect('eventKey' in result.items[1]!).toBe(false)
  })

  it('storyKey/eventKey 不影响窗口与分页：带与不带 storyKey 的条仍按 judgedAt desc, itemId desc 同一游标翻完', () => {
    const source = sourceOf({
      judged: [
        { itemId: 'item-a', judgedAt: '2026-12-24T05:00:00.000Z' },
        { itemId: 'item-b', judgedAt: '2026-12-24T04:00:00.000Z' }
      ],
      materials: {
        'item-a': materials({ title: 'A', fact_text: 'fact A' }),
        'item-b': materials({ title: 'B', fact_text: 'fact B' })
      },
      sentiments: {
        'item-a': { sourceId: 'sec-rss', publishedAt: '2026-12-24T03:00:00.000Z', storyKey: 'story:2026-12-24:a' },
        'item-b': { sourceId: 'sec-rss', publishedAt: '2026-12-24T03:00:00.000Z' }
      }
    })
    const first = readNewsMaterialsFeed(source, { limit: 1, since: '2026-12-23T06:00:00.000Z' })
    if (first.state !== 'available') throw new Error('expected available')
    expect(first.items.map(item => item.itemId)).toEqual(['item-a'])
    expect(first.nextCursor).toBeTypeOf('string')
    const second = readNewsMaterialsFeed(source, { limit: 1, cursor: first.nextCursor, since: '2026-12-23T06:00:00.000Z' })
    if (second.state !== 'available') throw new Error('expected available')
    expect(second.items.map(item => item.itemId)).toEqual(['item-b'])
    expect(second.nextCursor).toBeUndefined()
  })

  it('两者皆空不送：fact_text 与 interpretation_fact 都空、缺标题或缺 sourceId 的条目跳过（不拿标题冒充正文）', () => {
    const source = sourceOf({
      judged: [
        { itemId: 'good', judgedAt: '2026-12-24T05:00:00.000Z' },
        { itemId: 'no-text', judgedAt: '2026-12-24T04:00:00.000Z' },
        { itemId: 'blank-text', judgedAt: '2026-12-24T03:00:00.000Z' },
        { itemId: 'no-title', judgedAt: '2026-12-24T02:00:00.000Z' }
      ],
      materials: {
        good: materials({ title: '标题', fact_text: '事实句' }),
        'no-text': materials({ title: '只有标题' }),
        'blank-text': materials({ title: '只有标题', fact_text: '  ', interpretation_fact: '' }),
        'no-title': materials({ fact_text: '事实句' })
      },
      sentiments: {
        good: { sourceId: 'sec-rss', publishedAt: '2026-12-24T02:00:00.000Z' },
        'no-text': { sourceId: 'sec-rss', publishedAt: '2026-12-24T02:00:00.000Z' },
        'blank-text': { sourceId: 'sec-rss', publishedAt: '2026-12-24T02:00:00.000Z' },
        'no-title': { sourceId: 'sec-rss', publishedAt: '2026-12-24T02:00:00.000Z' }
      }
    })
    const result = readNewsMaterialsFeed(source, {})
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.items.map(item => item.itemId)).toEqual(['good'])
  })

  it('游标翻页按 judgedAt desc, itemId desc：nextCursor 只在还有下一页时给，翻完不重不漏', () => {
    const source = sourceOf({
      judged: [
        { itemId: 'item-a', judgedAt: '2026-12-24T05:00:00.000Z' },
        { itemId: 'item-b', judgedAt: '2026-12-24T05:00:00.000Z' },
        { itemId: 'item-c', judgedAt: '2026-12-24T04:00:00.000Z' }
      ],
      materials: {
        'item-a': materials({ title: 'A', fact_text: 'fact A' }),
        'item-b': materials({ title: 'B', fact_text: 'fact B' }),
        'item-c': materials({ title: 'C', fact_text: 'fact C' })
      },
      sentiments: {
        'item-a': { sourceId: 'sec-rss', publishedAt: '2026-12-24T00:00:00.000Z' },
        'item-b': { sourceId: 'sec-rss', publishedAt: '2026-12-24T00:00:00.000Z' },
        'item-c': { sourceId: 'sec-rss', publishedAt: '2026-12-24T00:00:00.000Z' }
      }
    })
    const seen: string[] = []
    let cursor: string | undefined
    for (let page = 0; page < 5; page += 1) {
      const result = readNewsMaterialsFeed(source, cursor === undefined ? { limit: 1 } : { limit: 1, cursor })
      if (result.state !== 'available') throw new Error('expected available')
      seen.push(...result.items.map(item => item.itemId))
      if (result.nextCursor === undefined) break
      cursor = result.nextCursor
    }
    expect(seen).toEqual(['item-b', 'item-a', 'item-c'])
    const onePage = readNewsMaterialsFeed(source, { limit: 3 })
    expect(onePage.state).toBe('available')
    if (onePage.state === 'available') expect(onePage.nextCursor).toBeUndefined()
  })

  it('窗口按发布时间（publishedAt），不是判读时刻：发布在窗口内但判读更早的照送，发布在窗口外的不送', () => {
    const source = sourceOf({
      judged: [
        { itemId: 'published-just-inside', judgedAt: '2026-12-22T23:40:00.000Z' },
        { itemId: 'published-just-outside', judgedAt: '2026-12-24T05:00:00.000Z' }
      ],
      materials: {
        'published-just-inside': materials({ title: '窗内', fact_text: '事实' }),
        'published-just-outside': materials({ title: '窗外', fact_text: '事实' })
      },
      sentiments: {
        // since = 2026-12-23T07:00:00+08:00 = 2026-12-22T23:00:00.000Z
        'published-just-inside': { sourceId: 'sec-rss', publishedAt: '2026-12-22T23:30:00.000Z' },
        'published-just-outside': { sourceId: 'sec-rss', publishedAt: '2026-12-22T22:30:00.000Z' }
      }
    })
    const result = readNewsMaterialsFeed(source, { since: '2026-12-23T07:00:00+08:00' })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.items.map(item => item.itemId)).toEqual(['published-just-inside'])
    // 同一时刻换成 UTC 写法结果一致。
    const wider = readNewsMaterialsFeed(source, { since: '2026-12-22T23:00:00.000Z' })
    if (wider.state !== 'available') throw new Error('expected available')
    expect(wider.items.map(item => item.itemId)).toEqual(['published-just-inside'])
  })

  it('since 缺 publishedAt 的条目在窗口查询下不送；不传 since 时照送', () => {
    const source = sourceOf({
      judged: [{ itemId: 'no-published', judgedAt: '2026-12-24T05:00:00.000Z' }],
      materials: { 'no-published': materials({ title: '无发布时刻', fact_text: '事实' }) },
      sentiments: { 'no-published': { sourceId: 'sec-rss' } }
    })
    expect(readNewsMaterialsFeed(source, { since: '2026-12-23T06:00:00.000Z' }))
      .toEqual({ state: 'empty', cause: 'no-judged' })
    const all = readNewsMaterialsFeed(source, {})
    if (all.state !== 'available') throw new Error('expected available')
    expect(all.items.map(item => item.itemId)).toEqual(['no-published'])
  })

  it('since / cursor 不合法 → unavailable（读不到不画成空）', () => {
    const source = sourceOf({ judged: [] })
    expect(readNewsMaterialsFeed(source, { since: 'not-a-date' })).toMatchObject({ state: 'unavailable', reason: 'invalid-since' })
    expect(readNewsMaterialsFeed(source, { cursor: 'not-a-cursor' })).toMatchObject({ state: 'unavailable', reason: 'invalid-cursor' })
  })

  it('limit 默认 50、上限 200，超限的页带 nextCursor', () => {
    const judged = Array.from({ length: 205 }, (_, index) => ({
      itemId: `item-${String(index).padStart(3, '0')}`,
      judgedAt: new Date(Date.UTC(2026, 11, 24, 5) - index * 60_000).toISOString()
    }))
    const mats: Record<string, NewsMaterials> = {}
    const sentiments: Record<string, SentimentStub> = {}
    for (const row of judged) {
      mats[row.itemId] = materials({ title: row.itemId, fact_text: '事实' })
      sentiments[row.itemId] = { sourceId: 'sec-rss', publishedAt: '2026-12-24T00:00:00.000Z' }
    }
    const source = sourceOf({ judged, materials: mats, sentiments })
    const defaultPage = readNewsMaterialsFeed(source, {})
    if (defaultPage.state !== 'available') throw new Error('expected available')
    expect(defaultPage.items).toHaveLength(NEWS_MATERIALS_FEED_DEFAULT_LIMIT)
    expect(defaultPage.nextCursor).toBeTypeOf('string')
    const maxPage = readNewsMaterialsFeed(source, { limit: 9999 })
    if (maxPage.state !== 'available') throw new Error('expected available')
    expect(maxPage.items).toHaveLength(NEWS_MATERIALS_FEED_MAX_LIMIT)
    expect(maxPage.nextCursor).toBeTypeOf('string')
  })
})

describe('晚绑定：readNewsMaterialsBound / setNewsMaterialsFeedReader', () => {
  afterEach(() => setNewsMaterialsFeedReader(undefined))

  it('未绑定 → unavailable 带原因（不是空）', () => {
    setNewsMaterialsFeedReader(undefined)
    expect(readNewsMaterialsBound({})).toEqual({ state: 'unavailable', reason: 'news-materials-reader-unwired' })
  })

  it('读失败（抛错）→ unavailable 带原因', () => {
    setNewsMaterialsFeedReader(() => { throw new Error('news-material-store-unavailable') })
    expect(readNewsMaterialsBound({})).toEqual({ state: 'unavailable', reason: 'news-material-store-unavailable' })
  })

  it('绑定后按注入的 since/cursor 现读', () => {
    const calls: unknown[] = []
    setNewsMaterialsFeedReader((input) => {
      calls.push(input)
      return { state: 'empty', cause: 'no-judged' }
    })
    expect(readNewsMaterialsBound({ since: '2026-12-23T06:00:00.000Z' })).toEqual({ state: 'empty', cause: 'no-judged' })
    expect(calls).toEqual([{ since: '2026-12-23T06:00:00.000Z' }])
  })
})

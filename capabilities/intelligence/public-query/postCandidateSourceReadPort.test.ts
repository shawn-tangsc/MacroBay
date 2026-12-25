import { describe, expect, it, vi } from 'vitest'

import type { BloggerFeedView } from '../contracts/bloggerPosts'
import { BLOGGER_FEED_MATERIAL_MAX_LIMIT } from '../contracts/bloggerPosts'
import type { WorthyTopicsResult } from './intelligenceReadPorts'
import type { NewsMaterialsFeed } from '../contracts/postCandidateSource'
import {
  createPostCandidateSourceReadPort,
  intelligenceReadPorts,
  postCandidateSourceReadPort
} from './intelligenceReadPorts'

const WORTHY: WorthyTopicsResult = {
  state: 'available',
  capturedAt: '2026-12-24T03:30:00.000Z',
  stale: false,
  items: [{
    slug: 'Alpha',
    topicTag: '#Alpha',
    topicUrl: 'https://www.binance.com/en/square/hashtag/Alpha',
    rank: 1,
    seenCount: 1,
    firstSeenAt: '2026-12-24T03:30:00.000Z',
    lastSeenAt: '2026-12-24T03:30:00.000Z',
    newlyListed: true,
    rising: true,
    interpretation: '三段解读',
    interpretedAt: '2026-12-24T03:45:00.000Z'
  }]
}

const FEED: BloggerFeedView = {
  state: 'available',
  asOf: '2026-12-24T04:00:00.000Z',
  generatedAt: '2026-12-24T04:00:00.000Z',
  items: [
    { id: '1', handle: 'Cobie', postedAt: '2026-12-24T03:50:00.000Z', url: 'https://x.com/Cobie/status/1', text: '一个观点', textState: 'available' },
    { id: '2', handle: 'hasufl', postedAt: '2026-12-24T03:40:00.000Z', url: 'https://x.com/hasufl/status/2', text: '', textState: 'unreadable' }
  ]
}

const EMPTY_WORTHY: WorthyTopicsResult = { state: 'empty', cause: 'no-worthy' }

const NEWS: NewsMaterialsFeed = {
  state: 'available',
  items: [{
    itemId: 'item-1',
    title: 'BTC 上涨',
    text: '事实句',
    sourceId: 'coindesk-rss',
    publishedAt: '2026-12-24T04:00:00.000Z',
    judgedAt: '2026-12-24T05:00:00.000Z',
    confirmation: 'official'
  }]
}

describe('postCandidateSourceReadPort：申猴三类素材给巳蛇候选池的读口（§9.6 / §9.7，2026-12-24）', () => {
  it('读口对象只暴露 worthy / 当前热点榜 / 新上榜热点 / 博主帖 / 新闻素材 / 博主帖价值状态 / 旧候选补证口（不含交接单 / lead 读口）', () => {
    expect(Object.keys(intelligenceReadPorts.postCandidateSourceReadPort).sort())
      .toEqual([
        'ensureHotTopicProof', 'readBloggerPostValueStates', 'readBloggerPosts', 'readHotTopicBoard',
        'readNewHotTopics', 'readNewsMaterials', 'readWorthyTopics'
      ])
    expect(intelligenceReadPorts.postCandidateSourceReadPort).toBe(postCandidateSourceReadPort)
  })

  it('worthy 三态原样透传（unavailable 带原因）', async () => {
    const available = createPostCandidateSourceReadPort({
      readWorthyTopics: () => WORTHY,
      readBloggerPosts: async () => ({ state: 'empty', asOf: 'x', generatedAt: 'x', cause: 'no-posts' })
    })
    await expect(available.readWorthyTopics()).resolves.toEqual(WORTHY)
    const empty = createPostCandidateSourceReadPort({
      readWorthyTopics: () => ({ state: 'empty', cause: 'not-captured' }),
      readBloggerPosts: async () => ({ state: 'empty', asOf: 'x', generatedAt: 'x', cause: 'no-posts' })
    })
    await expect(empty.readWorthyTopics()).resolves.toEqual({ state: 'empty', cause: 'not-captured' })
    const unavailable = createPostCandidateSourceReadPort({
      readWorthyTopics: () => ({ state: 'unavailable', reason: 'disk I/O error' }),
      readBloggerPosts: async () => ({ state: 'empty', asOf: 'x', generatedAt: 'x', cause: 'no-posts' })
    })
    await expect(unavailable.readWorthyTopics()).resolves.toEqual({ state: 'unavailable', reason: 'disk I/O error' })
  })

  it('博主帖三态原样透传，available 全量不过滤（不按价格影响 / lead 筛）', async () => {
    const read = vi.fn(async () => FEED)
    const port = createPostCandidateSourceReadPort({ readWorthyTopics: () => EMPTY_WORTHY, readBloggerPosts: read })
    await expect(port.readBloggerPosts({ window: '7d', limit: 30 })).resolves.toBe(FEED)
    expect(read).toHaveBeenCalledWith({ window: '7d', limit: 30 })
    const feed = await port.readBloggerPosts()
    if (feed.state !== 'available') throw new Error('expected available')
    // 两条都在：可读的观点帖与 textState=unreadable 的都原样返回，筛选留给读方。
    expect(feed.items.map(item => item.id)).toEqual(['1', '2'])
    await port.readBloggerPosts({ cursor: 'page-2' })
    expect(read).toHaveBeenCalledWith({ cursor: 'page-2', limit: BLOGGER_FEED_MATERIAL_MAX_LIMIT })

    for (const view of [
      { state: 'empty', asOf: 'x', generatedAt: 'x', cause: 'no-whitelist' },
      { state: 'unavailable', asOf: 'x', generatedAt: 'x', reason: 'disk I/O error' }
    ] as const) {
      const next = createPostCandidateSourceReadPort({
        readWorthyTopics: () => EMPTY_WORTHY,
        readBloggerPosts: async () => view
      })
      await expect(next.readBloggerPosts()).resolves.toEqual(view)
    }
  })

  it('博主帖读函数未注入 → unavailable 带原因（读不到不是空）', async () => {
    const port = createPostCandidateSourceReadPort({ readWorthyTopics: () => EMPTY_WORTHY })
    const feed = await port.readBloggerPosts()
    expect(feed).toMatchObject({ state: 'unavailable', reason: 'blogger-feed-reader-unwired' })
  })

  it('不传 limit 时要全量：让读函数按自己的硬上限裁，不压回页面用的 30 条默认', async () => {
    const all = Array.from({ length: 35 }, (_, index) => ({
      id: String(index),
      handle: 'EmberCN',
      postedAt: '2026-12-24T03:00:00.000Z',
      url: `https://x.com/EmberCN/status/${index}`,
      text: `opinion ${index}`,
      textState: 'available' as const
    }))
    const port = createPostCandidateSourceReadPort({
      readWorthyTopics: () => EMPTY_WORTHY,
      readBloggerPosts: async (query) => {
        const limit = Math.min(200, query?.limit ?? 30)
        return { state: 'available', asOf: 'x', generatedAt: 'x', items: all.slice(0, limit) }
      }
    })
    const feed = await port.readBloggerPosts()
    if (feed.state !== 'available') throw new Error('expected available')
    expect(feed.items).toHaveLength(35)
  })

  it('运行时未配置：单例读口两个方法都报 unavailable', async () => {
    await expect(postCandidateSourceReadPort.readWorthyTopics())
      .resolves.toEqual({ state: 'unavailable', reason: 'worthy-topics-reader-unwired' })
    await expect(postCandidateSourceReadPort.readBloggerPosts())
      .resolves.toMatchObject({ state: 'unavailable', reason: 'blogger-feed-reader-unwired' })
    await expect(postCandidateSourceReadPort.readNewsMaterials({ since: '2026-12-23T06:00:00.000Z' }))
      .resolves.toEqual({ state: 'unavailable', reason: 'news-materials-reader-unwired' })
    await expect(postCandidateSourceReadPort.readHotTopicBoard())
      .resolves.toEqual({ state: 'unavailable', reason: 'hot-topic-board-reader-unwired' })
  })

  it('新闻素材三态原样透传（available 带 nextCursor / empty no-judged / unavailable 带原因）', async () => {
    const read = vi.fn(async () => NEWS)
    const port = createPostCandidateSourceReadPort({ readWorthyTopics: () => EMPTY_WORTHY, readNewsMaterials: read })
    await expect(port.readNewsMaterials({ since: '2026-12-23T06:00:00.000Z' }))
      .resolves.toEqual(NEWS)
    expect(read).toHaveBeenCalledWith({ since: '2026-12-23T06:00:00.000Z' })
    for (const view of [
      { state: 'empty', cause: 'no-judged' },
      { state: 'unavailable', reason: 'news-material-store-unavailable' }
    ] as const) {
      const next = createPostCandidateSourceReadPort({
        readWorthyTopics: () => EMPTY_WORTHY,
        readNewsMaterials: () => view
      })
      await expect(next.readNewsMaterials()).resolves.toEqual(view)
    }
  })

  it('新闻素材读函数未注入 → unavailable 带原因（读不到不是空）', async () => {
    const port = createPostCandidateSourceReadPort({ readWorthyTopics: () => EMPTY_WORTHY })
    await expect(port.readNewsMaterials()).resolves.toEqual({ state: 'unavailable', reason: 'news-materials-reader-unwired' })
  })

  it('当前热点榜三态原样透传（available / empty not-captured / unavailable 带原因）', async () => {
    const available = {
      state: 'available' as const,
      capturedAt: '2026-12-24T03:30:00.000Z',
      stale: false,
      items: [{
        slug: 'Alpha',
        topicTag: '#Alpha',
        topicUrl: 'https://www.binance.com/en/square/hashtag/Alpha',
        rank: 1,
        seenCount: 1,
        newlyListed: true,
        rising: true
      }]
    }
    const port = createPostCandidateSourceReadPort({
      readWorthyTopics: () => EMPTY_WORTHY,
      readHotTopicBoard: () => available
    })
    await expect(port.readHotTopicBoard()).resolves.toEqual(available)
    for (const view of [
      { state: 'empty', cause: 'not-captured' },
      { state: 'unavailable', reason: 'hot-topic-board-reader-unwired' }
    ] as const) {
      const next = createPostCandidateSourceReadPort({
        readWorthyTopics: () => EMPTY_WORTHY,
        readHotTopicBoard: () => view
      })
      await expect(next.readHotTopicBoard()).resolves.toEqual(view)
    }
  })

  it('当前热点榜读函数未注入 → unavailable 带原因（读不到不是空）', async () => {
    const port = createPostCandidateSourceReadPort({ readWorthyTopics: () => EMPTY_WORTHY })
    await expect(port.readHotTopicBoard()).resolves.toEqual({ state: 'unavailable', reason: 'hot-topic-board-reader-unwired' })
  })
})

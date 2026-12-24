import { describe, expect, it } from 'vitest'

import type { DailyDigestBriefingReadResult } from '../contracts/newsDailyDigest'
import type { NewsMagnitude } from '../news-sentiment/newsSentimentMagnitude'
import type { WorthyTopicItem } from '../contracts/postCandidateSource'
import {
  selectDailyDigestBloggerViews,
  selectDailyDigestHotTopics,
  selectDailyDigestNews,
  type DailyDigestBloggerLeadCandidate,
  type DailyDigestNewsCandidate
} from './newsDailyDigestContent'

const HIGH: NewsMagnitude = { s1: 3, s2: 3, s3: 2, s4: 2, s5: 3, sensitivity: 'high' } // 35
const MEDIUM: NewsMagnitude = { s1: 2, s2: 2, s3: 1, s4: 1, s5: 3, sensitivity: 'medium' } // 25
const LOW: NewsMagnitude = { s1: 1, s2: 1, s3: 1, s4: 1, s5: 1, sensitivity: 'high' } // 13

const NONE: DailyDigestBriefingReadResult = { state: 'none', date: '2026-12-25', readAt: '2026-12-25T12:00:00.000Z' }
const available = (itemIds: readonly string[]): DailyDigestBriefingReadResult =>
  ({ state: 'available', date: '2026-12-25', editionCount: 1, itemIds, readAt: '2026-12-25T12:00:00.000Z' })
const unavailable: DailyDigestBriefingReadResult =
  ({ state: 'unavailable', date: '2026-12-25', reason: 'timeout', readAt: '2026-12-25T12:00:00.000Z' })

function news(overrides: Partial<DailyDigestNewsCandidate> = {}): DailyDigestNewsCandidate {
  return {
    itemId: 'n1',
    title: '标题',
    sourceName: '来源',
    publishedAt: '2026-12-25T10:00:00.000Z',
    judgedAt: '2026-12-25T10:05:00.000Z',
    magnitude: HIGH,
    ...overrides
  }
}

function worthy(overrides: Partial<WorthyTopicItem> = {}): WorthyTopicItem {
  return {
    slug: 'topic',
    topicTag: '#话题',
    topicUrl: 'https://www.binance.com/en/square/hashtag/topic',
    rank: 1,
    seenCount: 1,
    firstSeenAt: '2026-12-25T09:00:00.000Z',
    lastSeenAt: '2026-12-25T11:00:00.000Z',
    newlyListed: true,
    rising: false,
    interpretedAt: '2026-12-25T10:00:00.000Z',
    ...overrides
  }
}

function lead(overrides: Partial<DailyDigestBloggerLeadCandidate> = {}): DailyDigestBloggerLeadCandidate {
  return {
    statusId: 'p1',
    handle: 'hasufl',
    postedAt: '2026-12-25T09:00:00.000Z',
    judgedAt: '2026-12-25T10:00:00.000Z',
    ...overrides
  }
}

const WINDOW = { windowStart: '2026-12-24T12:00:00.000Z', windowEnd: '2026-12-25T12:00:00.000Z' }

describe('今日要闻选择', () => {
  it('达到现有推送门槛才入：量级够且敏感度中/高；不够的跳过', () => {
    const result = selectDailyDigestNews({
      candidates: [
        news({ itemId: 'low', magnitude: LOW }),
        news({ itemId: 'medium', magnitude: MEDIUM }),
        news({ itemId: 'high', magnitude: HIGH })
      ],
      interest: { enabled: false, threshold: 5 },
      briefing: NONE
    })
    expect(result.briefingDisabled).toBe(false)
    expect(result.items.map((item) => item.itemId)).toEqual(['high', 'medium'])
  })

  it('按量级总分/时间取前 2', () => {
    const result = selectDailyDigestNews({
      candidates: [
        news({ itemId: 'old-high', magnitude: HIGH, publishedAt: '2026-12-25T08:00:00.000Z' }),
        news({ itemId: 'new-high', magnitude: HIGH, publishedAt: '2026-12-25T11:00:00.000Z' }),
        news({ itemId: 'new-medium', magnitude: MEDIUM, publishedAt: '2026-12-25T11:30:00.000Z' })
      ],
      interest: { enabled: false, threshold: 5 },
      briefing: NONE
    })
    expect(result.items.map((item) => item.itemId)).toEqual(['new-high', 'old-high'])
  })

  it('关注画像开启：低相关排除；未判相关度不筛；无画像时不筛', () => {
    const candidates = [
      news({ itemId: 'low-rel', interestRelevance: 4 }),
      news({ itemId: 'at-threshold', interestRelevance: 5 }),
      news({ itemId: 'unjudged' })
    ]
    const enabled = selectDailyDigestNews({
      candidates,
      interest: { enabled: true, threshold: 5 },
      briefing: NONE
    })
    expect(enabled.items.map((item) => item.itemId)).toEqual(['at-threshold', 'unjudged'])
    const disabled = selectDailyDigestNews({
      candidates,
      interest: { enabled: false, threshold: 5 },
      briefing: NONE
    })
    expect(disabled.items.map((item) => item.itemId)).toEqual(['at-threshold', 'low-rel'])
  })

  it('卯兔三态：available 排除已列（itemId 与 storyKey）；none 不去重；unavailable 整组不启用', () => {
    const candidates = [
      news({ itemId: 'listed-id', storyKey: 'story-a' }),
      news({ itemId: 'same-story', storyKey: 'story-b' }),
      news({ itemId: 'fresh', storyKey: 'story-c' })
    ]
    const excluded = selectDailyDigestNews({
      candidates,
      interest: { enabled: false, threshold: 5 },
      briefing: available(['listed-id']),
      listedStoryKeys: ['story-b']
    })
    expect(excluded.items.map((item) => item.itemId)).toEqual(['fresh'])
    expect(excluded.briefingDisabled).toBe(false)

    const noDedupe = selectDailyDigestNews({
      candidates,
      interest: { enabled: false, threshold: 5 },
      briefing: NONE
    })
    expect(noDedupe.items.map((item) => item.itemId)).toEqual(['fresh', 'listed-id'])

    const disabled = selectDailyDigestNews({
      candidates,
      interest: { enabled: false, threshold: 5 },
      briefing: unavailable
    })
    expect(disabled).toEqual({ items: [], briefingDisabled: true })
  })

  it('同一 storyKey 只出一次（同一件事不两处重复）', () => {
    const result = selectDailyDigestNews({
      candidates: [
        news({ itemId: 'a', storyKey: 'same' }),
        news({ itemId: 'b', storyKey: 'same' })
      ],
      interest: { enabled: false, threshold: 5 },
      briefing: NONE
    })
    expect(result.items.map((item) => item.itemId)).toEqual(['a'])
  })
})

describe('今日热点选择', () => {
  it('只取窗口内判为 worthy 的解读时刻；按重要性/排名取前 2；带浏览数与理由', () => {
    const result = selectDailyDigestHotTopics({
      worthy: [
        worthy({ slug: 'old', topicTag: '#旧', interpretedAt: '2026-12-24T11:00:00.000Z' }),
        worthy({ slug: 'rank2', topicTag: '#二', rank: 2, importance: 4, discussingCount: 1200, postReason: '理由二' }),
        worthy({ slug: 'rank1', topicTag: '#一', rank: 1, importance: 4, discussingCount: 990412 }),
        worthy({ slug: 'top', topicTag: '#重', rank: 5, importance: 5 })
      ],
      ...WINDOW
    })
    expect(result).toEqual([
      { slug: 'top', tag: '#重', rank: 5 },
      { slug: 'rank1', tag: '#一', rank: 1, views: 990412 }
    ])
  })
})

describe('博主观点选择', () => {
  it('只取窗口内判为 lead 的；按原帖时间新→旧取前 2；reason 优先，缺则正文前 60 字加 …', () => {
    const longText = `原帖正文${'字'.repeat(70)}`
    const result = selectDailyDigestBloggerViews({
      leads: [
        lead({ statusId: 'old', postedAt: '2026-12-24T12:00:00.000Z' }),
        lead({ statusId: 'new', handle: '@ki_young_ju', postedAt: '2026-12-25T10:00:00.000Z', reason: 'ETF 流入值得继续跟踪' }),
        lead({ statusId: 'fallback', postedAt: '2026-12-25T09:00:00.000Z', postText: longText }),
        lead({ statusId: 'outside', postedAt: '2026-12-25T11:00:00.000Z', judgedAt: '2026-12-25T13:00:00.000Z' })
      ],
      ...WINDOW
    })
    expect(result).toEqual([
      { statusId: 'new', handle: 'ki_young_ju', summary: 'ETF 流入值得继续跟踪' },
      { statusId: 'fallback', handle: 'hasufl', summary: `${`原帖正文${'字'.repeat(70)}`.slice(0, 60)}…` }
    ])
  })
})
